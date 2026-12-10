// [HSLD-12-ST1] Self-test for the Casewell Check comparison rules (src/lib/casewell-check.ts).
// Run from the project root: node scripts/casewell-check-selftest.mjs
import assert from "node:assert/strict";
const { splitOffice, mapClaimType, nameKey, parseCasewellTime, compareHearing, latestHearingIds } =
  await import("../src/lib/casewell-check.ts");

// Office: the three shapes, plus the "don't guess" fallback.
assert.deepEqual(splitOffice("Dallas, TX (North)"), { city: "Dallas", state: "TX" });
assert.deepEqual(splitOffice("San Antonio, TX"), { city: "San Antonio", state: "TX" });
assert.deepEqual(splitOffice("LAS VEGAS NV"), { city: "LAS VEGAS", state: "NV" });
assert.deepEqual(splitOffice("Portland"), { city: "Portland", state: "" });

// Claim type.
assert.equal(mapClaimType("T2, T16"), "Concurrent");
assert.equal(mapClaimType("T2"), "Title II");
assert.equal(mapClaimType("T16"), "Title XVI");
assert.equal(mapClaimType(""), "");

// Names: case, order, punctuation and a dash suffix are not differences.
assert.equal(nameKey("SMITH, John A."), nameKey("john a smith"));
assert.equal(nameKey("John Smith (Rescheduled)"), nameKey("John Smith"));
assert.notEqual(nameKey("John Smith"), nameKey("Jon Smith"));

// Time text.
assert.deepEqual(parseCasewellTime("9:30 AM ET"), { time: "09:30", zone: "ET" });
assert.deepEqual(parseCasewellTime("12:15 PM CT"), { time: "12:15", zone: "CT" });
assert.deepEqual(parseCasewellTime("12:05 AM PT"), { time: "00:05", zone: "PT" });
assert.equal(parseCasewellTime(""), null);

const dash = {
  id: 1, claimant: "John Smith (Rescheduled)", ssn_last_4: "42", claim_type: "Concurrent",
  hearing_date: "2026-12-01", hearing_time: "10:30:00", time_zone: "ET", city: "Dallas", state: "TX",
};
const cw = {
  claimantName: "SMITH, JOHN", ssnLast4: "0042", claimType: "T2, T16", hearingScheduleDate: "2026-12-01",
  hearingTime: "10:30 AM ET", hearingTimezone: "ET", office: "Dallas, TX (North)",
};
const fields = (list) => list.map((p) => p.field);

// Everything equal: nothing proposed.
assert.deepEqual(compareHearing(dash, cw, true), []);

// Differences proposed, name keeps the dash's suffix.
const changed = compareHearing(dash, { ...cw, claimantName: "Jonathan Smith", hearingScheduleDate: "2027-01-05", hearingTime: "1:00 PM CT", hearingTimezone: "CT" }, true);
assert.deepEqual(changed, [
  { field: "claimant", casewellValue: "Jonathan Smith (Rescheduled)" },
  { field: "hearing_date", casewellValue: "2027-01-05" },
  { field: "hearing_time", casewellValue: "13:00" },
  { field: "time_zone", casewellValue: "CT" },
]);

// Blanks to fill: the 00:00 placeholder and an empty office.
assert.deepEqual(
  fields(compareHearing({ ...dash, hearing_time: "00:00:00", city: null, state: null }, cw, true)),
  ["hearing_time", "city", "state"],
);

// Casewell empty never proposes a blank.
assert.deepEqual(compareHearing(dash, { ...cw, hearingTime: "", office: "", claimType: "", hearingScheduleDate: null, ssnLast4: "" }, true), []);

// Not the client's latest hearing: date, time and office are not compared.
assert.deepEqual(fields(compareHearing(dash, { ...cw, hearingScheduleDate: "2027-01-05", office: "Omaha, NE" }, false)), []);

// Time zones the two systems don't share are not compared.
assert.deepEqual(fields(compareHearing({ ...dash, time_zone: "MSTA" }, { ...cw, hearingTimezone: "MT", hearingTime: "10:30 AM MT" }, true)), []);
assert.deepEqual(fields(compareHearing(dash, { ...cw, hearingTimezone: "AKT", hearingTime: "10:30 AM AKT" }, true)), []);

// Latest hearing per client: latest date wins, ties by highest id, undated never beats dated, unlinked ignored.
assert.deepEqual(
  [...latestHearingIds([
    { id: 1, casewell_client_id: 7, hearing_date: "2026-01-01" },
    { id: 2, casewell_client_id: 7, hearing_date: "2026-06-01" },
    { id: 3, casewell_client_id: 7, hearing_date: null },
    { id: 4, casewell_client_id: "9", hearing_date: "2026-03-01" },
    { id: 5, casewell_client_id: "9", hearing_date: "2026-03-01" },
    { id: 6, casewell_client_id: null, hearing_date: "2027-01-01" },
  ])].sort(),
  [2, 5],
);

console.log("casewell-check self-test passed");
