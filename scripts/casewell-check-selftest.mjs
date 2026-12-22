// [HSLD-12-ST1] Self-test for the Casewell Check comparison rules (src/lib/casewell-check.ts).
// Run from the project root: node scripts/casewell-check-selftest.mjs
import assert from "node:assert/strict";
const { splitOffice, mapClaimType, nameKey, parseCasewellTime, compareHearing, latestHearingIds, planCheckItems, applyDecision, candidateIds, casewellOnlyToHearing, planAutoLinks } =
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

// Same moment written in ET by the dash and in local time by Casewell: no difference.
assert.deepEqual(compareHearing({ ...dash, hearing_time: "10:30:00", time_zone: "ET" }, { ...cw, hearingTime: "9:30 AM CT", hearingTimezone: "CT" }, true), []);
assert.deepEqual(compareHearing({ ...dash, hearing_time: "13:00:00", time_zone: "ET" }, { ...cw, hearingTime: "10:00 AM PT", hearingTimezone: "PT" }, true), []);
// A different moment proposes both, in Casewell's local form.
assert.deepEqual(fields(compareHearing({ ...dash, hearing_time: "11:30:00", time_zone: "ET" }, { ...cw, hearingTime: "9:30 AM CT", hearingTimezone: "CT" }, true)), ["hearing_time", "time_zone"]);

// Time zones the two systems don't share are not compared.
assert.deepEqual(fields(compareHearing({ ...dash, time_zone: "MSTA" }, { ...cw, hearingTimezone: "MT", hearingTime: "10:30 AM MT" }, true)), []);
assert.deepEqual(fields(compareHearing(dash, { ...cw, hearingTimezone: "AKT", hearingTime: "10:30 AM AKT" }, true)), []);
// [HSLD-12-ST5] Different times but a zone outside the shared set: no time item either.
assert.deepEqual(fields(compareHearing({ ...dash, hearing_time: "14:30:00" }, { ...cw, hearingTimezone: "AKT", hearingTime: "10:30 AM AKT" }, true)), []);
assert.deepEqual(fields(compareHearing({ ...dash, hearing_time: "14:30:00" }, { ...cw, hearingTimezone: "HT", hearingTime: "9:30 AM HT" }, true)), []);
assert.deepEqual(fields(compareHearing({ ...dash, hearing_time: "12:30:00", time_zone: "MSTA" }, { ...cw, hearingTimezone: "MT", hearingTime: "10:30 AM MT" }, true)), []);
assert.deepEqual(fields(compareHearing({ ...dash, hearing_time: "07:30:00", time_zone: "HA" }, { ...cw, hearingTimezone: "PT", hearingTime: "10:30 AM PT" }, true)), []);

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

// [HSLD-12-ST2] planCheckItems.
const client = (id, extra = {}) => ({ id, legacyClientId: null, lastName: "Smith", ...cw, ...extra });
const hearing = (id, extra = {}) => ({ ...dash, id, casewell_client_id: null, legacy_id: null, ...extra });
const plan = planCheckItems(
  [
    client(10),                                                   // linked, equal
    client(11, { claimType: "T2" }),                              // linked, differs
    client(12, { legacyClientId: 555, claimantName: "Ann Lee", lastName: "Lee", ssnLast4: "0001" }), // chronicle candidate
    client(13, { claimantName: "Bo Diaz", lastName: "Diaz", ssnLast4: "0002" }),                     // name+last4 candidate
    client(14, { claimantName: "Cy Nguyen", lastName: "Nguyen", ssnLast4: "0003" }),                 // only in Casewell
    client(15, { claimantName: "Di Park", lastName: "Park", ssnLast4: "0004" }),                     // archived
    client(16, { claimantName: "Ed Fox", lastName: "Fox", ssnLast4: "0005", hearingScheduleDate: null }), // no date
  ],
  [
    hearing(1, { casewell_client_id: "10" }),
    hearing(2, { casewell_client_id: "11" }),
    hearing(3, { casewell_client_id: "99" }),                     // client not swept
    hearing(4, { claimant: "Lee, Ann", ssn_last_4: "1", legacy_id: "555" }),
    hearing(5, { claimant: "Bo Diaz", ssn_last_4: "2" }),
    hearing(6, { claimant: "Nobody Here", ssn_last_4: "9" }),
  ],
  new Set([15]),
);
assert.deepEqual(plan.comparedHearingIds, [1, 2]);
assert.deepEqual(plan.differs.map((x) => [x.hearingId, x.field, x.casewellValue]), [[2, "claim_type", "Title II"]]);
assert.deepEqual(plan.unlinked.map((x) => [x.hearingId, JSON.parse(x.casewellValue).map((c) => [c.id, c.via])]), [
  [4, [[12, "chronicle"]]], // same client found twice is listed once
  [5, [[13, "name_last4"]]],
]);
assert.equal(plan.unlinkedNoCandidate, 1);
assert.deepEqual(plan.casewellOnly.map((x) => x.casewellClientId), [14]);

// [HSLD-12-ST3] apply helpers.
assert.equal(applyDecision("Austin", "Austin", "Dallas"), "apply");
assert.equal(applyDecision(null, "", "Dallas"), "apply");
assert.equal(applyDecision("Dallas", "Austin", "Dallas"), "already_matches");
assert.equal(applyDecision("Houston", "Austin", "Dallas"), "changed_since_review");
assert.deepEqual(candidateIds('[{"id":12},{"id":"13"},{"id":0}]'), [12, 13]);
assert.deepEqual(candidateIds("not json"), []);

// [HSLD-12-ST4] Casewell-only item to a hearings row.
const only = (o) => JSON.stringify({ claimantName: "Ann Lee", ssnLast4: "42", claimType: "T2, T16", hearingDate: "2027-02-01",
  hearingTime: "9:30 AM CT", hearingTimezone: "CT", office: "Dallas, TX (North)", ...o });
assert.deepEqual(casewellOnlyToHearing(only({})), {
  fields: { claimant: "Ann Lee", ssn_last_4: "0042", claim_type: "Concurrent", hearing_date: "2027-02-01",
    hearing_time: "09:30", time_zone: "CT", city: "Dallas", state: "TX" },
  placeholderTime: false,
});
const noTime = casewellOnlyToHearing(only({ hearingTime: "", office: "" }));
assert.deepEqual([noTime.fields.hearing_time, noTime.fields.time_zone, noTime.fields.city, noTime.placeholderTime], ["00:00", "ET", null, true]);
assert.equal(casewellOnlyToHearing(only({ hearingTime: "9:30 AM AKT", hearingTimezone: "AKT" })).placeholderTime, true);
assert.equal(casewellOnlyToHearing(only({ hearingDate: null })), null);
assert.equal(casewellOnlyToHearing(only({ claimantName: "" })), null);
assert.equal(casewellOnlyToHearing("not json"), null);

// [HSLD-11-ST5] planAutoLinks: exactly one name + last 4 match, no Chronicle conflict.
const auto = planAutoLinks(
  [
    client(20, { claimantName: "Gail Ross", ssnLast4: "0007", legacyClientId: 700 }),
    client(21, { claimantName: "Hal Ito", ssnLast4: "0008" }),
    client(22, { claimantName: "Hal Ito", ssnLast4: "0008" }),   // same name + last 4 twice: ambiguous
    client(23, { claimantName: "Ivy Chen", ssnLast4: "0009" }),
  ],
  [
    { id: 1, claimant: "ROSS, GAIL", ssn_last_4: "7", legacy_id: null },     // single match, order and padding ignored
    { id: 2, claimant: "Hal Ito", ssn_last_4: "0008", legacy_id: null },     // ambiguous: left alone
    { id: 3, claimant: "Ivy Chen", ssn_last_4: "", legacy_id: null },        // no last 4: left alone
    { id: 4, claimant: "Ivy Chen", ssn_last_4: "0009", legacy_id: 700 },     // Chronicle says client 20: conflict
    { id: 5, claimant: "Gail Ross", ssn_last_4: "0007", legacy_id: 700 },    // Chronicle agrees: linked
    { id: 6, claimant: "Nobody Here", ssn_last_4: "0010", legacy_id: null }, // no match
  ],
);
assert.deepEqual(auto, [[1, 20], [5, 20]]);

console.log("casewell-check self-test passed");
