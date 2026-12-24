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
assert.deepEqual(sent.flat().filter((_, k) => k % 2 === 0).length, sent.length);
assert.equal(sent.reduce((n, [a, b]) => n + b - a, 0), 10);              // every row sent exactly once
assert.deepEqual(sent.map(([a]) => a), [...sent.map(([a]) => a)].sort((x, y) => x - y)); // in order
await assert.rejects(sendBatches([[0, 2]], async () => false), /Row 2 is too large/);

console.log("import-parse self-test passed");
