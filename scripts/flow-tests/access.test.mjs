// Smoke test for the harness: an admin reads a hearing's Post-HRG fields, a rep
// not assigned to it is refused. [HSLD-13-ST75]
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { BASE, client, db, tempUser, waitForApp } from "./harness.mjs";

let hearingId;
before(async () => {
  await waitForApp();
  // `next dev` adds a page's actions to the manifest only once the page compiles.
  const w = await tempUser("system_admin");
  try {
    for (const p of ["/", "/admin", "/medical-records", "/representative-docs"]) await (await w.get(p)).text();
    await (await fetch(BASE + "/schedule/zz-flow")).text();
  } finally { await w.cleanup(); }
  hearingId = (await db.query("SELECT id FROM hearings ORDER BY id LIMIT 1")).rows[0]?.id;
  assert.ok(hearingId, "the database has no hearings");
});
after(() => db.end());

test("an admin can read a hearing's Post-HRG fields", async () => {
  const u = await tempUser("system_admin");
  try {
    const r = await u.call("fetchPostHrgNotes", [hearingId]);
    assert.equal(r.error, undefined, "the admin was refused");
    assert.ok("post_hrg_deadline" in r);
  } finally {
    await u.cleanup();
  }
});

test("a rep cannot read a hearing not assigned to them", async () => {
  const u = await tempUser("rep");
  try {
    const r = await u.call("fetchPostHrgNotes", [hearingId]);
    // a production build hides the error text, so check only that it was refused
    assert.ok(r.error, "the rep was not refused");
    assert.doesNotMatch(r.error, /^Unreadable reply/, "the action never ran");
    assert.ok(!("post_hrg_deadline" in r));
  } finally {
    await u.cleanup();
  }
});

// ── [HSLD-13-ST77] Admin actions, field overrides, the public schedule link, paging ──

const NAME = `ZZ FLOW ${randomBytes(3).toString("hex")}`;
const refused = (r, what) => {
  if (r.redirect) return; // requireRole's refusal
  assert.ok(r.error, `${what} was not refused`);
  assert.doesNotMatch(r.error, /^Unreadable reply/, `${what} never ran`);
};
const seedHearing = async (claimant, repId = null) =>
  (await db.query(
    "INSERT INTO hearings(claimant, ssn_last_4, hearing_date, hearing_time, time_zone, assigned_rep_id) VALUES($1,'9876','2027-03-15','10:00','ET',$2) RETURNING id",
    [claimant, repId],
  )).rows[0].id;

test("a rep cannot call admin actions", async () => {
  const rep = await tempUser("rep");
  const target = await tempUser("staff");
  try {
    refused(await rep.call("toggleUserActive", [target.id, false]), "toggleUserActive");
    refused(await rep.call("setUserFieldAccess", [target.id, "medical_records", "medical_record_status", true]), "setUserFieldAccess");
    const { rows } = await db.query(
      "SELECT is_active, (SELECT count(*)::int FROM user_field_access WHERE user_id = $1) AS overrides FROM users WHERE id = $1",
      [target.id],
    );
    assert.deepEqual(rows, [{ is_active: true, overrides: 0 }]);
  } finally {
    await db.query("DELETE FROM user_field_access WHERE user_id = $1", [target.id]);
    await target.cleanup();
    await rep.cleanup();
  }
});

test("a per-user field override lets a user write a field their role cannot", async () => {
  // hearings_admin is not in the MR pivot's medical_record_status list
  const u = await tempUser("hearings_admin");
  const id = await seedHearing(`${NAME} Field`);
  const status = async () => (await db.query("SELECT medical_record_status FROM hearings WHERE id = $1", [id])).rows[0].medical_record_status;
  try {
    refused(await u.call("updateMrStatus", [id, "ZZ FLOW status"]), "the write without an override");
    assert.equal(await status(), null);
    await db.query(
      "INSERT INTO user_field_access(user_id, page_key, field_key, can_edit) VALUES($1,'medical_records','medical_record_status',true)",
      [u.id],
    );
    assert.deepEqual(await u.call("updateMrStatus", [id, "ZZ FLOW status"]), { success: true });
    assert.equal(await status(), "ZZ FLOW status");
  } finally {
    await db.query("DELETE FROM activity_log WHERE hearing_id = $1", [id]);
    await db.query("DELETE FROM hearings WHERE id = $1", [id]);
    await db.query("DELETE FROM user_field_access WHERE user_id = $1", [u.id]);
    await u.cleanup();
  }
});

test("the public schedule link shows only its own rep's hearings", async () => {
  const token = `zz-flow-${randomBytes(16).toString("hex")}`;
  const password = `Flow-${randomBytes(4).toString("hex")}`;
  const reps = [];
  try {
    // inactive, so no auto-assign run picks these reps meanwhile
    for (const who of ["A", "B"])
      reps.push((await db.query(
        "INSERT INTO representatives(name, email, is_active) VALUES($1,$2,false) RETURNING id",
        [`${NAME} Rep ${who}`, `flow-rep-${who.toLowerCase()}-${randomBytes(3).toString("hex")}@example.test`],
      )).rows[0].id);
    await db.query(
      "INSERT INTO rep_schedule_tokens(rep_id, token, password_hash, is_active) VALUES($1,$2,$3,true)",
      [reps[0], token, await bcrypt.hash(password, 10)],
    );
    await seedHearing(`${NAME} Mine`, reps[0]);
    await seedHearing(`${NAME} Other`, reps[1]);

    refused(await client().call("getPublicHearingsRange", [token, "2027-03", "2027-03"]), "a caller without the password");
    const c = client();
    assert.equal((await c.call("authenticateToken", [token, password])).success, true);
    const rows = await c.call("getPublicHearingsRange", [token, "2027-03", "2027-03"]);
    assert.deepEqual(rows.map((r) => r.claimant), [`${NAME} Mine`]);
  } finally {
    await db.query("DELETE FROM hearings WHERE claimant LIKE $1", [`${NAME}%`]);
    await db.query("DELETE FROM rep_schedule_tokens WHERE token = $1", [token]);
    await db.query("DELETE FROM representatives WHERE id = ANY($1)", [reps]);
  }
});

test("Rep Docs paging does not run SQL sent as the page size", async () => {
  const u = await tempUser("system_admin");
  try {
    const normal = await u.call("fetchRepDocsPage", [{ page: 1 }]);
    assert.ok(normal.records?.length > 2, "too few Rep Docs rows to tell");
    // Before [HSLD-13-ST70] this reached SQL as `LIMIT (SELECT 2) -- OFFSET NaN` and returned 2 rows.
    const r = await u.call("fetchRepDocsPage", [{ page: 1, pageSize: "(SELECT 2) --" }]);
    assert.equal(r.error, undefined, "the action failed");
    assert.equal(r.records.length, normal.records.length);
  } finally {
    await u.cleanup();
  }
});
