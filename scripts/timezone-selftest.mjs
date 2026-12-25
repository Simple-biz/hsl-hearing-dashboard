// [HSLD-13-ST8] Self-test for the converted_time_est conversion (src/lib/timezone.ts).
// Run from the project root: node scripts/timezone-selftest.mjs
import assert from "node:assert/strict";
const { convertToEST, todayInNewYork, ymdLocal, nyDateOf } = await import("../src/lib/timezone.ts");
const { daysUntilScheduleDeadline } = await import("../src/lib/schedule-deadline.ts");

const SUMMER = "2026-07-15";
const WINTER = "2026-01-15";

// Zones that follow DST like Eastern: same gap all year.
for (const d of [SUMMER, WINTER]) {
  assert.equal(convertToEST("10:00", "ET", d), "10:00:00");
  assert.equal(convertToEST("10:00", "CT", d), "11:00:00");
  assert.equal(convertToEST("10:00", "MT", d), "12:00:00");
  assert.equal(convertToEST("10:00", "PT", d), "13:00:00");
  assert.equal(convertToEST("09:00", "AKT", d), "13:00:00");
}
// The import-route bug: 10:00 PT must be 13:00 ET, not 07:00.
assert.equal(convertToEST("10:00", "PT", SUMMER), "13:00:00");

// No DST in Arizona or Hawaii: the gap changes with the season.
assert.equal(convertToEST("10:00", "MSTA", SUMMER), "13:00:00");
assert.equal(convertToEST("10:00", "MSTA", WINTER), "12:00:00");
assert.equal(convertToEST("09:00", "HA", SUMMER), "15:00:00");
assert.equal(convertToEST("09:00", "HA", WINTER), "14:00:00");

// Spellings, seconds, wrap past midnight, unknown zone.
assert.equal(convertToEST("09:30:00", " cst ", WINTER), "10:30:00");
assert.equal(convertToEST("22:00", "PT", SUMMER), "01:00:00");
assert.equal(convertToEST("08:15", "XYZ", SUMMER), "08:15:00");
assert.equal(convertToEST("08:15", "", SUMMER), "08:15:00");

// No date: still converts (uses today's season).
assert.match(convertToEST("10:00", "CT"), /^11:00:00$/);

// [HSLD-13-ST16] "Today" is New York's date, not UTC's.
assert.equal(todayInNewYork(new Date("2027-01-21T02:00:00Z")), "2027-01-20"); // 9 PM ET
assert.equal(todayInNewYork(new Date("2027-01-21T05:30:00Z")), "2027-01-21"); // 00:30 ET
assert.equal(todayInNewYork(new Date("2026-07-21T03:30:00Z")), "2026-07-20"); // 11:30 PM EDT
assert.equal(ymdLocal(new Date(2027, 0, 5, 12)), "2027-01-05");
// March 2027 schedule: deadline is 2027-01-20. Still open at 9 PM ET that day.
assert.equal(daysUntilScheduleDeadline("2027-03", todayInNewYork(new Date("2027-01-21T02:00:00Z"))), 0);
assert.equal(daysUntilScheduleDeadline("2027-03", todayInNewYork(new Date("2027-01-21T05:30:00Z"))), -1);
assert.equal(daysUntilScheduleDeadline("2027-03", todayInNewYork(new Date("2027-01-10T15:00:00Z"))), 10);

// [HSLD-13-ST69] the New York day: a date is itself, a timestamp takes its Eastern day
assert.equal(nyDateOf("2026-05-01"), "2026-05-01");
assert.equal(nyDateOf(new Date("2026-05-01T00:00:00Z")), "2026-05-01");        // a DATE column from the driver
assert.equal(nyDateOf("2025-10-14T00:00:00Z"), "2025-10-14");
assert.equal(nyDateOf(new Date("2026-05-02T01:30:00Z")), "2026-05-01");        // 9:30 PM ET on May 1
assert.equal(nyDateOf("2026-05-01T15:00:00Z"), "2026-05-01");
// Postgres timestamptz::text, which Safari will not parse as is [HSLD-03-PR24]
assert.equal(nyDateOf("2026-05-02 01:30:00.123456+00"), "2026-05-01");
assert.equal(nyDateOf("2026-05-01 15:00:00+00"), "2026-05-01");
assert.equal(nyDateOf("2026-05-02 01:30:00.5-05"), "2026-05-02");
assert.equal(nyDateOf(null), null);
assert.equal(nyDateOf("not a date"), null);

console.log("timezone self-test: all passed");
