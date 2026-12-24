// Self-test for src/lib/import-parse.ts ([HSLD-13-ST15]). Run: node scripts/import-parse-selftest.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
const lib = await import(pathToFileURL(path.resolve("src/lib/import-parse.ts")).href);
const { formatSSN, parseDate, parseTime, parseBool, assignmentStatusFor, checkBatchSize } = lib;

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

// Check batch size ([HSLD-13-ST50]): fits the byte budget, never 0, capped at 8,000
const wide = Array.from({ length: 6000 }, () => Array(25).fill("x".repeat(30)));
const n = checkBatchSize(wide);
assert.ok(JSON.stringify(wide.slice(0, n)).length <= 3_000_000 && n < 6000, String(n));
assert.equal(checkBatchSize([["a", "b"]]), 8000);
assert.equal(checkBatchSize([]), 1);
assert.equal(checkBatchSize(wide, -5), 1);

console.log("import-parse self-test passed");
