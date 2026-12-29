// Self-test for src/lib/import-parse.ts ([HSLD-13-ST15]). Run: node scripts/import-parse-selftest.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
const lib = await import(pathToFileURL(path.resolve("src/lib/import-parse.ts")).href);
const { formatSSN, parseDate, parseTime, parseBool, assignmentStatusFor, planBatches, commentsForRows, commentBytesByRow, sendBatches, utf8Bytes } = lib;

// SSN: real digits; only a digits-only cell gets its lost leading zeros back
assert.equal(formatSSN("1234"), "1234");
assert.equal(formatSSN("123-45-6789"), "6789");
assert.equal(formatSSN("0042"), "0042");
assert.equal(formatSSN("42"), "0042");
assert.equal(formatSSN(42), "0042");
assert.equal(formatSSN("xxx-xx-123"), null);
assert.equal(formatSSN(""), null);

// Dates
assert.equal(parseDate("3/5/27"), "2027-03-05");
assert.equal(parseDate("03/05/2027"), "2027-03-05");
assert.equal(parseDate("2027-03-05"), "2027-03-05");
assert.equal(parseDate("46451"), "2027-03-05");
assert.equal(parseDate("not a date"), null);

// Times: seconds and AM/PM together
assert.equal(parseTime("2:00:00 PM"), "14:00");
assert.equal(parseTime("2:00 PM"), "14:00");
assert.equal(parseTime("12:15 AM"), "00:15");
assert.equal(parseTime("12:30 PM"), "12:30");
assert.equal(parseTime("9:05"), "09:05");
assert.equal(parseTime("14:00:00"), "14:00");
assert.equal(parseTime("0.5833333333"), "14:00");
assert.equal(parseTime(""), null);

// Yes/No
for (const v of ["1", "true", "TRUE", "yes", "Y", "y", "✓"]) assert.equal(parseBool(v), true, v);
for (const v of ["0", "no", "", "n", "false"]) assert.equal(parseBool(v), false, v);

// Withdrawals
for (const v of ["Withdrawal", "withdrawn", "WD", "WD - No Contact", "Withdrawal - SGA"]) assert.equal(assignmentStatusFor(v), "withdrawal", v);
for (const v of ["WD - Never Assigned", "never assigned", "wd_never_assigned"]) assert.equal(assignmentStatusFor(v), "wd_never_assigned", v);
for (const v of ["Jane Smith", "", "WDX"]) assert.equal(assignmentStatusFor(v), null, v);

// Batches ([HSLD-13-ST58]): each row's own size counts, so a wide stretch splits early
const sizes = [...Array(4000).fill(100), ...Array(4000).fill(1200)];
const plan = planBatches(sizes);
for (const [a, b] of plan) assert.ok(sizes.slice(a, b).reduce((x, y) => x + y, 0) <= 3_000_000 && b - a <= 6000);
assert.equal(plan[plan.length - 1][1], 8000);
assert.deepEqual(planBatches(Array(5613).fill(350)), [[0, 5613]]);      // a usual import: one request
assert.deepEqual(planBatches(Array(7000).fill(10)), [[0, 6000], [6000, 7000]]);
assert.deepEqual(planBatches([5_000_000, 10]), [[0, 1], [1, 2]]);       // an oversize row still goes alone
assert.deepEqual(planBatches([]), []);
assert.equal(utf8Bytes("é"), 4);                                         // bytes, not characters
// Comments: only the batch's rows (data row i is sheet row i + 2)
const cm = { B2: "a", C3: "b", B4: "c", AA9: "d" };
assert.deepEqual(commentsForRows(cm, 1, 3), { C3: "b", B4: "c" });
assert.deepEqual(commentsForRows(cm, 7, 8), { AA9: "d" });
assert.deepEqual(Object.keys(commentBytesByRow(cm)).map(Number).sort((x, y) => x - y), [0, 1, 2, 7]);
// Split on refusal: anything over 3 rows is "too big"
const sent = [];
await sendBatches([[0, 10]], async (a, b) => { if (b - a > 3) return false; sent.push([a, b]); return true; });
for (let k = 0; k < sent.length; k++) {                                  // each sent range fits, and they join end to start
  assert.ok(sent[k][1] - sent[k][0] <= 3);
  if (k > 0) assert.equal(sent[k][0], sent[k - 1][1]);
}
assert.equal(sent.reduce((n, [a, b]) => n + b - a, 0), 10);              // every row sent exactly once
assert.deepEqual(sent.map(([a]) => a), [...sent.map(([a]) => a)].sort((x, y) => x - y)); // in order
await assert.rejects(sendBatches([[0, 2]], async () => false), /Row 2 is too large/);
// A 504 timeout counts as "split and retry"; a JSON error does not
assert.equal(await lib.isTooBig(new Response("", { status: 504 })), true);
assert.equal(await lib.isTooBig(new Response("FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE", { status: 500 })), true);
assert.equal(await lib.isTooBig(new Response('{"success":false}', { status: 500 })), false);
assert.equal(await lib.isTooBig(new Response("{}", { status: 200 })), false);

// Repeats across batches: first kept, later ones skipped with the first row named
const recs = [
  { row: 2, claimant: "Ann Lee", ssn: "0042", hearing_date: "2027-03-05" },
  { row: 3, claimant: "Bo Cruz", ssn: null, hearing_date: "2027-03-05" },
  { row: 4002, claimant: "ANN LEE", ssn: "0042", hearing_date: "2027-03-05" },
  { row: 4003, claimant: "Ann Lee", ssn: "0042", hearing_date: "2027-03-06" },
];
const { kept, repeats } = lib.splitRepeats(recs);
assert.deepEqual(kept.map((r) => r.row), [2, 3, 4003]);
assert.deepEqual(repeats.map((r) => [r.row, r.reason]), [[4002, "Repeats row 2 of this file"]]);

// Comment lines ([HSLD-13-ST62]): author and date kept; a hyphenated name stays whole
assert.deepEqual(lib.parseCommentLine("[Jane Doe - 12/20/2026] Requested MER"), { user: "Jane Doe", date: "12/20/2026", note: "Requested MER" });
assert.deepEqual(lib.parseCommentLine("[Ann Lee - Mar 5, 2026] Needs MR"), { user: "Ann Lee", date: "Mar 5, 2026", note: "Needs MR" });
assert.deepEqual(lib.parseCommentLine("[Mary-Jo Smith - Mar 5, 2026] x"), { user: "Mary-Jo Smith", date: "Mar 5, 2026", note: "x" });
assert.deepEqual(lib.parseCommentLine("[Cy] Plain"), { user: "Cy", date: null, note: "Plain" });
assert.deepEqual(lib.parseCommentLine("  no prefix  "), { user: null, date: null, note: "no prefix" });
assert.equal(lib.parseCommentLine("[Only Author]").note, "");
assert.deepEqual(lib.parseCommentLine("[Mar 5, 2026] Requested MER"), { user: null, date: "Mar 5, 2026", note: "Requested MER" }); // no author
assert.deepEqual(lib.parseCommentLine("[Jane Doe - Paralegal - Mar 5, 2026] x"), { user: "Jane Doe - Paralegal", date: "Mar 5, 2026", note: "x" });
assert.deepEqual(lib.parseCommentLine("[URGENT] call"), { user: "URGENT", date: null, note: "call" });

// Comment dates ([HSLD-13-ST64]): noon New York, winter and summer; others kept
assert.equal(lib.commentDateIso("Mar 5, 2026"), "2026-03-05T17:00:00.000Z");
assert.equal(lib.commentDateIso("Jul 4, 2026"), "2026-07-04T16:00:00.000Z");
assert.equal(lib.commentDateIso("12/20/2026"), "2026-12-20T17:00:00.000Z");
assert.equal(lib.commentDateIso("2026-12-20"), "2026-12-20T17:00:00.000Z");
assert.equal(lib.commentDateIso("someday"), "someday");
assert.equal(lib.commentDateIso("13/40/2026"), "13/40/2026");

// [HSLD-03-PR21] days that do not exist are kept; 2-digit years; a " - " tail must be a date
assert.equal(lib.commentDateIso("2/30/2026"), "2/30/2026");
assert.equal(lib.commentDateIso("Apr 31, 2026"), "Apr 31, 2026");
assert.equal(lib.commentDateIso("12/20/26"), "2026-12-20T17:00:00.000Z");
assert.deepEqual(lib.parseCommentLine("[Jane Doe - Paralegal] call back"), { user: "Jane Doe - Paralegal", date: null, note: "call back" });
// A note already stored, whole or split over consecutive notes; no substring matches
assert.equal(lib.noteAlreadyStored(["requested mer", "follow up friday"], "requested mer follow up friday"), true);
assert.equal(lib.noteAlreadyStored(["x", "requested mer", "follow up friday", "y"], "requested mer follow up friday"), true);
assert.equal(lib.noteAlreadyStored(["call client now"], "call"), false);
assert.equal(lib.noteAlreadyStored(["follow up friday", "requested mer"], "requested mer follow up friday"), false);
assert.equal(lib.noteAlreadyStored([], "a"), false);

// Real dates only ([HSLD-13-ST71]): Postgres would reject these and stop an import
assert.equal(lib.badDate({ a: "2026-02-28", b: "", c: null }), null);
assert.equal(lib.badDate({ a: "2024-02-29" }), null);
assert.match(lib.badDate({ entry_date: "2026-02-30" }), /entry_date "2026-02-30"/);
assert.match(lib.badDate({ a: "03/05/2026" }), /not a real date/);

// [HSLD-13-ST86] one key for the Import Raw check and import; a blank SSN stays blank
const { rawHearingKey } = lib;
assert.equal(rawHearingKey("Doe, John (Jr)", "123-45-6789", "2027-01-05"), "doe, john|6789|2027-01-05");
assert.equal(rawHearingKey(" DOE, JOHN ", "42", "2027-01-05"), "doe, john|0042|2027-01-05");
assert.equal(rawHearingKey("Doe, John", "", "2027-01-05"), "doe, john||2027-01-05");
assert.equal(rawHearingKey("Doe, John", null, "2027-01-05"), rawHearingKey("Doe, John", "", "2027-01-05"));

// [HSLD-03-PR32] lenient dates: what Postgres read before Import Raw checked dates itself
const { parseDateLenient } = lib;
for (const v of ["1/5/2026", "1/5/2026 0:00", "2026-01-05", "2026-01-05 00:00:00", "2026-01-05T00:00:00", "2026/01/05", "Jan 5 2026"])
  assert.equal(parseDateLenient(v), "2026-01-05", v);
for (const v of ["TBD", "", "1", "N/A", "pending"]) assert.equal(parseDateLenient(v), null, v);

console.log("import-parse self-test passed");
