// [HSLD-13-ST8] Self-test for the converted_time_est conversion (src/lib/timezone.ts).
// Run from the project root: node scripts/timezone-selftest.mjs
import assert from "node:assert/strict";
const { convertToEST, nyDateOf } = await import("../src/lib/timezone.ts");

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
