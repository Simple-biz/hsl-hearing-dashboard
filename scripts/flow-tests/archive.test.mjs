// Flow test for archive and unarchive: a hearing with every column set, plus a
// row in each table the archive moves, goes out and comes back unchanged (the
// data [HSLD-13-ST11] and [HSLD-13-ST32] protect). Every row made here is named
// "ZZ FLOW ..." and deleted in after(). [HSLD-13-ST78]
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { db, tempUser, waitForApp } from "./harness.mjs";

const NAME = `ZZ FLOW ${randomBytes(3).toString("hex")}`;
// The child tables the archive CTE snapshots into linked_records and unarchive puts back.
const CHILDREN = ["representative_docs", "rescheduled_history", "post_hrg_deadline_history", "hearing_reminders"];
let u, repId;

before(async () => {
  await waitForApp();
  u = await tempUser("system_admin");
  // `next dev` adds a page's actions to the manifest only once the page compiles.
  await (await u.get("/")).text();
});
after(async () => {
  try {
    await db.query("DELETE FROM activity_log WHERE hearing_id IN (SELECT id FROM hearings WHERE claimant LIKE 'ZZ FLOW%')");
    await db.query("DELETE FROM archived_hearings WHERE claimant LIKE 'ZZ FLOW%'");
    await db.query("DELETE FROM hearings WHERE claimant LIKE 'ZZ FLOW%'"); // child rows cascade
    await db.query("DELETE FROM post_hrg_development WHERE claimant LIKE 'ZZ FLOW%'");
    if (repId) await db.query("DELETE FROM representatives WHERE id = $1", [repId]);
  } finally {
    try { await u?.cleanup(); } finally { await db.end(); }
  }
});

async function insert(table, cols) {
  const keys = Object.keys(cols);
  const { rows } = await db.query(
    `INSERT INTO ${table}(${keys}) VALUES(${keys.map((_, i) => `$${i + 1}`)}) RETURNING id`,
    Object.values(cols),
  );
  return rows[0].id;
}

// The hearing as JSON. post_hrg_notes goes through jsonb in the archive, which
// rewrites its spacing and key order, so it is compared as JSON, not as text.
const hearing = async (id) =>
  (await db.query(
    "SELECT to_jsonb(h) || jsonb_build_object('post_hrg_notes', h.post_hrg_notes::jsonb) AS r FROM hearings h WHERE id = $1",
    [id],
  )).rows[0]?.r;
const children = async (table, col, id) =>
  (await db.query(`SELECT to_jsonb(c) AS r FROM ${table} c WHERE ${col} = $1 ORDER BY id`, [id])).rows.map((x) => x.r);
// Names only, never values: hearing rows are PHI in a real database.
const changed = (a, b) => Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k]));
const nulls = (row) => Object.keys(row).filter((k) => row[k] === null);

test("archive then unarchive brings back every hearing column and linked record", async () => {
  repId = await insert("representatives", { name: `${NAME} Rep`, email: `flow-rep-${randomBytes(3).toString("hex")}@example.test`, is_active: false });
  const teamId = (await db.query("SELECT id FROM mr_teams ORDER BY id LIMIT 1")).rows[0]?.id;
  assert.ok(teamId, "the database has no MR teams");
  const at = "2026-11-02T15:04:05.123456Z";
  // Every column but id set, booleans away from their defaults so a fallback shows.
  const id = await insert("hearings", {
    claimant: NAME, ssn_last_4: "9876", claim_type: "T2", hearing_date: "2027-03-15", hearing_time: "10:30",
    time_zone: "CT", converted_time_est: "11:30", claimant_location: "ZZ CL", representative_location: "ZZ RL",
    city: "ZZ City", state: "ZZ", alj: "ZZ ALJ", medical_expert: "ZZ ME", vocational_expert: "ZZ VE",
    status_date: "2026-10-01", entered_hearing_level_date: "2026-09-01", download_type: "ZZ DL",
    manner_of_appearance: "Video", hearing_decision_status: "Favorable", assigned_rep_id: repId,
    medical_records_team: "ZZ Team", mr_team_id: teamId, mr_team_assigned_at: at, brief_assigned_to: "ZZ Brief",
    date_added: at, created_at: at, updated_at: at, task_assigned: true, rep_docs_complete: true,
    rep_docs_assigned_to: "ZZ RD", fee_agreement_complete: true, five_day_notice: true, rfc_status: "ZZ RFC",
    phi_sheet_complete: true, medical_record_status: "ZZ MRS", mr_hearing_status: "ZZ MHS",
    medical_record_link: "https://example.test/mr", claimant_link: "https://example.test/cl",
    assignment_status: "ZZ AS", post_hrg_deadline: "2027-04-01",
    post_hrg_notes: JSON.stringify([{ note: "ZZ FLOW note", by: "Flow", date: "12/01/2026" }]),
    moa: true, five_day: true, post_hrg_review: true, assignment_timestamp: at, credited: true,
    post_hrg_dev_status: "ZZ PDS", post_hrg_requirements: "ZZ PR", post_hrg_deadline_prev: "2027-03-25",
    post_hrg_deadline_changed_by: "ZZ By", chronicle_link: "https://example.test/ch", ovh_link: "https://example.test/ovh",
    task_assigned_at: at, rep_docs_complete_at: at, fee_agreement_complete_at: at, five_day_notice_at: at,
    phi_sheet_complete_at: at, post_hrg_report: true, post_hrg_report_at: at, client_engagement: "green",
    poc: "ZZ POC", poc_synced_at: at, casewell_client_id: 990000000078,
  });
  const repDocFlags = Object.fromEntries(
    ["uploaded_noh", "sent_repdocs_to_cl", "repdocs_signed", "contact_ltr", "repdocs_split", "repdocs_uploaded_chronicle", "oho_confirmation", "oho_ltr"]
      .flatMap((f) => [[f, true], [`${f}_at`, at]]),
  );
  await insert("representative_docs", {
    hearing_id: id, assigned_to: "ZZ A", overall_status: "ZZ S", ...repDocFlags, oho_assigned_to: "ZZ O",
    checker_calendar: true, checker_chronicle_claim: true, checker_noh: true, checker_contact_ltr: true,
    checker_status: "ZZ C", created_at: at, updated_at: at, created_by: u.id, updated_by: u.id,
    notes: JSON.stringify([{ note: "ZZ FLOW" }]), rep_docs_acknowledged_at: at, rep_docs_acknowledged_by: u.id,
  });
  await insert("rescheduled_history", {
    hearing_id: id, original_claimant: NAME, original_hearing_date: "2027-02-01", new_claimant: NAME,
    new_hearing_date: "2027-03-15", previous_rep_id: repId, previous_rep_name: "ZZ Rep", previous_decision: "ZZ D",
    previous_mr_team: "ZZ T", previous_mr_team_id: teamId, previous_brief: "ZZ B", previous_mr_status: "ZZ M",
    previous_alj: "ZZ J", previous_assignment_status: "ZZ AS", rescheduled_at: at, rescheduled_by: "ZZ By",
  });
  await insert("post_hrg_deadline_history", { hearing_id: id, deadline: "2027-04-01", set_at: at, set_by: "ZZ By" });
  for (const type of ["15_days", "1_day"])
    await insert("hearing_reminders", { hearing_id: id, reminder_type: type, sent_at: at, sent_to_email: "flow@example.test" });
  const phdId = await insert("post_hrg_development", { hearing_id: id, claimant: NAME, hearing_date: "2027-03-15", status: "ZZ Open", created_at: at, updated_at: at });

  const start = await hearing(id);
  assert.deepEqual(nulls(start), [], "seed left hearing columns null");
  const kids = {};
  for (const t of CHILDREN) kids[t] = await children(t, "hearing_id", id);
  for (const t of CHILDREN) assert.ok(kids[t].length > 0, `no ${t} row seeded`);
  const phd = await children("post_hrg_development", "id", phdId);

  assert.deepEqual(await u.call("archiveHearings", [[id], "ZZ FLOW"]), { archived: 1, failed: 0 });
  assert.equal(await hearing(id), undefined, "the hearing is still live");
  for (const t of CHILDREN) assert.equal((await children(t, "hearing_id", id)).length, 0, `${t} rows not moved`);
  assert.equal((await children("post_hrg_development", "id", phdId))[0].hearing_id, null, "Post-HRG Dev record not detached");
  const { rows: arch } = await db.query("SELECT id FROM archived_hearings WHERE hearing_id = $1", [id]);
  assert.equal(arch.length, 1, "no archive row");

  assert.deepEqual(await u.call("unarchiveHearing", [arch[0].id]), { success: true });
  // Nothing is excluded: the restore INSERT copies every column back (updated_at
  // included, as trg_hearings_updated fires on UPDATE only).
  assert.deepEqual(changed(start, await hearing(id)), [], "hearing columns changed in the round trip");
  for (const t of CHILDREN) {
    const back = await children(t, "hearing_id", id);
    assert.equal(back.length, kids[t].length, `${t} row count changed`);
    back.forEach((r, i) => assert.deepEqual(changed(kids[t][i], r), [], `${t} columns changed`));
  }
  assert.deepEqual(changed(phd[0], (await children("post_hrg_development", "id", phdId))[0]), [], "post_hrg_development columns changed");
  assert.equal((await db.query("SELECT 1 FROM archived_hearings WHERE id = $1", [arch[0].id])).rowCount, 0, "archive row left behind");
});
