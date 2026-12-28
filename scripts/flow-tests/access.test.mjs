// Smoke test for the harness: an admin reads a hearing's Post-HRG fields, a rep
// not assigned to it is refused. [HSLD-13-ST75]
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { db, tempUser, waitForApp } from "./harness.mjs";

let hearingId;
before(async () => {
  await waitForApp();
  // `next dev` adds a page's actions to the manifest only once the page compiles.
  const w = await tempUser("system_admin");
  try { await (await w.get("/")).text(); } finally { await w.cleanup(); }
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
