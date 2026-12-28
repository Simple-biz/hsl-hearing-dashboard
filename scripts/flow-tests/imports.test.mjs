// Flow tests for the imports: the hearing Import page's API routes, and the
// Patient Portal and RFC import actions. Every row made here is named
// "ZZ FLOW ..." and deleted in after(). [HSLD-13-ST76]
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { db, tempUser, waitForApp } from "./harness.mjs";

const NAME = `ZZ FLOW ${randomBytes(3).toString("hex")}`;
const SSN = "9876";
const MAPPING = { claimant: 0, hearing_date: 1, ssn_last_4: 2 };
let u;

before(async () => {
  await waitForApp();
  u = await tempUser("system_admin", { import_rfc: true });
  // `next dev` adds a page's actions to the manifest only once the page compiles.
  for (const page of ["/import-portal", "/import-rfc"]) await (await u.get(page)).text();
});
after(async () => {
  try {
    await db.query("DELETE FROM hearings WHERE claimant LIKE 'ZZ FLOW%'"); // history rows cascade
    await db.query("DELETE FROM mr_rfc WHERE client_name LIKE 'ZZ FLOW%'");
    await db.query("DELETE FROM mr_patient_portal WHERE client_name LIKE 'ZZ FLOW%'");
  } finally {
    try { await u?.cleanup(); } finally { await db.end(); } // [HSLD-03-PR27] the temp admin goes even if a DELETE fails
  }
});

async function seedHearing(claimant, extra = {}) {
  const cols = { claimant, ssn_last_4: SSN, hearing_date: "2027-03-15", hearing_time: "10:00", time_zone: "ET", ...extra };
  const keys = Object.keys(cols);
  const { rows } = await db.query(
    `INSERT INTO hearings(${keys}) VALUES(${keys.map((_, i) => `$${i + 1}`)}) RETURNING id`,
    Object.values(cols),
  );
  return rows[0].id;
}
const hearing = async (id) =>
  (await db.query("SELECT claimant, hearing_date::text AS d, alj, city, post_hrg_notes FROM hearings WHERE id = $1", [id])).rows[0];
const notes = (h) => JSON.parse(h.post_hrg_notes || "[]").map((n) => n.note);
const json = async (r) => {
  assert.equal(r.status, 200, `HTTP ${r.status}`);
  return r.json();
};

// ── Hearing import (API routes) ──

test("duplicate check finds the existing hearing", async () => {
  const name = `${NAME} Dup`;
  const id = await seedHearing(name);
  const r = await json(await u.post("/api/import/check-duplicates", { mapping: MAPPING, rows: [[name, "03/15/2027", SSN]] }));
  assert.equal(r.duplicate_records.length, 1);
  assert.equal(r.duplicate_records[0].existing_id, id);
  assert.equal(r.new_count, 0);
});

test("insert creates the hearing", async () => {
  const name = `${NAME} New`;
  const r = await json(await u.post("/api/import/insert", {
    mapping: { ...MAPPING, hearing_time: 3, time_zone: 4 },
    records: [{ row: 2, rowIndex: 0, data: [name, "03/15/2027", SSN, "10:00 AM", "ET"] }],
  }));
  assert.equal(r.imported, 1, JSON.stringify(r.errors));
  const { rows } = await db.query("SELECT hearing_date::text AS d, ssn_last_4 FROM hearings WHERE claimant = $1", [name]);
  assert.deepEqual(rows, [{ d: "2027-03-15", ssn_last_4: SSN }]);
});

const noteUpdate = (id, name, comment) => u.post("/api/import/update-duplicates", {
  mapping: MAPPING,
  records: [{
    row: 2, rowIndex: 0, existing_id: id, data: [name, "03/15/2027", SSN],
    changed_fields: ["post_hrg_notes"], field_diffs: { post_hrg_notes: { old: "", new: comment } },
  }],
});

test("Update adds the sheet note once across two batches", async () => {
  const name = `${NAME} Note`;
  const id = await seedHearing(name);
  const comment = "[Flow - 12/01/2026] ZZ FLOW sheet note";
  assert.equal((await json(await noteUpdate(id, name, comment))).updated, 1);
  await json(await noteUpdate(id, name, comment));
  assert.deepEqual(notes(await hearing(id)), ["ZZ FLOW sheet note"]);
});

test("Update does not re-add a reply stored split over two notes", async () => {
  const name = `${NAME} Split`;
  const stored = [
    { user: "Flow", date: "2026-12-01T17:00:00.000Z", note: "ZZ FLOW part one" },
    { user: "Flow", date: "2026-12-01T17:00:00.000Z", note: "ZZ FLOW part two" },
  ];
  const id = await seedHearing(name, { post_hrg_notes: JSON.stringify(stored) });
  await json(await noteUpdate(id, name, "[Flow - 12/01/2026] ZZ FLOW part one ZZ FLOW part two"));
  assert.deepEqual(notes(await hearing(id)), ["ZZ FLOW part one", "ZZ FLOW part two"]);
});

test("Update keeps a stored value when the sheet cell is blank", async () => {
  const name = `${NAME} Blank`;
  const id = await seedHearing(name, { alj: "ZZ FLOW Judge", city: "ZZ FLOW Town" });
  const r = await json(await u.post("/api/import/update-duplicates", {
    mapping: { ...MAPPING, alj: 3, city: 4 },
    records: [{ row: 2, rowIndex: 0, existing_id: id, data: [name, "03/15/2027", SSN, "", "ZZ FLOW City"], changed_fields: ["city"] }],
  }));
  assert.equal(r.updated, 1, JSON.stringify(r.errors));
  const h = await hearing(id);
  assert.equal(h.alj, "ZZ FLOW Judge");
  assert.equal(h.city, "ZZ FLOW City");
});

test("reschedule moves the hearing to the new date", async () => {
  const name = `${NAME} Resched`;
  const id = await seedHearing(name);
  const newName = `${name} (Rescheduled)`;
  const r = await json(await u.post("/api/import/process-rescheduled", {
    mapping: MAPPING,
    records: [{ row: 2, original_id: id, claimant: newName, data: [newName, "04/20/2027", SSN] }],
  }));
  assert.equal(r.updated, 1, JSON.stringify(r.errors));
  const h = await hearing(id);
  assert.equal(h.d, "2027-04-20");
  assert.equal(h.claimant, newName);
  const { rows } = await db.query("SELECT original_hearing_date::text AS d FROM rescheduled_history WHERE hearing_id = $1", [id]);
  assert.deepEqual(rows, [{ d: "2027-03-15" }]);
});

// ── Patient Portal import ──

const portalRow = (client_name, over = {}) => ({
  entry_date: null, mr_specialist: null, hearing_date: "2027-03-15", client_name, provider: "ZZ FLOW Provider",
  mycase_link: null, portal_link: null, portal_username: null, portal_password: null, got_mr: false,
  approved_by_tl: false, username_notes: null, password_notes: null, got_mr_notes: null, approved_notes: null, ...over,
});

test("Portal import reports a bad date and skips only that row", async () => {
  const bad = `${NAME} Portal Bad`, good = `${NAME} Portal Good`;
  const r = await u.call("importPortalRecords", [[portalRow(bad, { hearing_date: "2027-02-30" }), portalRow(good)], "skip"]);
  assert.equal(r.error, undefined, "the import stopped");
  assert.equal(r.imported, 1);
  assert.ok(r.errors.some((e) => e.startsWith(bad)), "the bad row was not reported");
  const { rows } = await db.query("SELECT client_name FROM mr_patient_portal WHERE client_name = ANY($1)", [[bad, good]]);
  assert.deepEqual(rows, [{ client_name: good }]);
});

test("Portal Update keeps stored values on blank cells", async () => {
  const name = `${NAME} Portal Keep`;
  await db.query(
    "INSERT INTO mr_patient_portal(client_name, hearing_date, provider, mycase_link, portal_username) VALUES($1,'2027-03-15','ZZ FLOW Provider','https://example.test/zz','zz-user')",
    [name],
  );
  const r = await u.call("importPortalRecords", [[portalRow(name)], "update"]);
  assert.equal(r.updated, 1, JSON.stringify(r));
  const { rows } = await db.query("SELECT mycase_link, portal_username FROM mr_patient_portal WHERE client_name = $1", [name]);
  assert.deepEqual(rows, [{ mycase_link: "https://example.test/zz", portal_username: "zz-user" }]);
});

// ── RFC import ──

const rfcRow = (client_name, over = {}) => ({
  entry_date: null, mr_team_name: null, hearing_date: "2027-03-15", client_name, document_type: "RFC",
  provider_name: "ZZ FLOW Provider", date_signed: null, mycase_link: null, method_received: null,
  date_received: null, filed_to_oho: false, approved_by_tl: false, comments: null, ...over,
});
const seedRfc = (name) => db.query(
  `INSERT INTO mr_rfc(client_name, hearing_date, provider_name, document_type, mycase_link, comments)
   VALUES($1,'2027-03-15','ZZ FLOW Provider','RFC','https://example.test/zz','[{"author":"Flow","date":null,"content":"ZZ FLOW old comment"}]')`,
  [name],
);
const rfc = async (name) =>
  (await db.query("SELECT mycase_link, date_signed::text AS signed, comments FROM mr_rfc WHERE client_name = $1", [name])).rows[0];

test("RFC import reports a bad date on Update and still imports the other rows", async () => {
  const bad = `${NAME} RFC Bad`, good = `${NAME} RFC Good`;
  await seedRfc(bad);
  const r = await u.call("importRfcData", [[rfcRow(bad, { date_signed: "2027-02-30" }), rfcRow(good)], "update"]);
  assert.equal(r.error, undefined, "the import stopped");
  assert.equal(r.imported, 1);
  assert.ok(r.errors.some((e) => e.includes(bad)), "the bad row was not reported");
  assert.equal((await rfc(bad)).signed, null);
});

const comments = async (name) => JSON.parse((await rfc(name)).comments).map((c) => c.content);

test("RFC Update keeps blank cells and adds the sheet comment to the thread", async () => {
  const name = `${NAME} RFC Keep`;
  await seedRfc(name);
  const r = await u.call("importRfcData", [[rfcRow(name, { comments: "ZZ FLOW sheet comment" })], "update"]);
  assert.equal(r.updated, 1, JSON.stringify(r));
  assert.equal((await rfc(name)).mycase_link, "https://example.test/zz");
  assert.deepEqual(await comments(name), ["ZZ FLOW sheet comment", "ZZ FLOW old comment"]);
});

test("RFC re-import does not add the same sheet comment again", async () => {
  const name = `${NAME} RFC Again`;
  await seedRfc(name);
  const row = rfcRow(name, { comments: "ZZ FLOW sheet comment" });
  for (let i = 0; i < 2; i++) assert.equal((await u.call("importRfcData", [[row], "update"])).updated, 1);
  assert.deepEqual(await comments(name), ["ZZ FLOW sheet comment", "ZZ FLOW old comment"]);
});
