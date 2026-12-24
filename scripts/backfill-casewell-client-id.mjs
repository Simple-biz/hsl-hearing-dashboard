/**
 * [HSLD-11-ST2] One-time backfill of hearings.casewell_client_id and
 * archived_hearings.casewell_client_id from the Casewell partner API.
 *
 * Run from the project root (Node 26+, which runs the imported .ts files directly):
 *   node --env-file=.env.local scripts/backfill-casewell-client-id.mjs            dry run, writes nothing
 *   node --env-file=.env.local scripts/backfill-casewell-client-id.mjs --write    fills NULL rows only
 *   node scripts/backfill-casewell-client-id.mjs --self-test                       matching rules check, no DB or API
 *
 * Why a local script and not a cron route like sync-poc: the sweep covers every
 * Casewell client (~415 pages at ~2s, ~14 min), past the 800s function limit,
 * and it runs once per environment.
 *
 * Only confident matches are written, everything else stays NULL for the
 * Phase 2 review:
 *   1. Chronicle id (end of chronicle_link) = Casewell legacy_client_id, unless
 *      name + SSN last 4 points to a different single Casewell client.
 *   2. Otherwise, name + SSN last 4 matches exactly one Casewell client.
 * archived_hearings has no chronicle_link, so only rule 2 applies there.
 *
 * PHI: Casewell rows are held in memory only. Output is counts only, never a
 * name, SSN digit, id or URL.
 */
import assert from "node:assert/strict";
// The sync's own name rule, which drops "(Rescheduled)" and other suffixes, so
// the backfill matches the same hearings the POC sync auto-links. [HSLD-13-ST52]
import { nameKey } from "../src/lib/casewell-check.ts";
export { nameKey };
const ssnKey = (s) => {
  const d = (s || "").trim();
  return /^\d{1,4}$/.test(d) && Number(d) > 0 ? d.padStart(4, "0") : null;
};

/**
 * clients: [{ id, legacyClientId, claimantName, ssnLast4 }] (every Casewell client)
 * rows:    [{ id, claimant, ssn_last_4, legacy }]   (legacy = Chronicle id or null)
 * Returns { links: [[rowId, casewellId]], tally }.
 */
export function planLinks(clients, rows) {
  const byLegacy = new Map();
  const byName = new Map();
  const add = (m, k, v) => (m.get(k) || m.set(k, new Set()).get(k)).add(v);
  for (const c of clients) {
    if (c.legacyClientId) add(byLegacy, c.legacyClientId, c.id);
    const n = nameKey(c.claimantName), s = ssnKey(c.ssnLast4);
    if (n && s) add(byName, `${n}|${s}`, c.id);
  }

  const links = [];
  const tally = { rows: rows.length, chronicle: 0, name_ssn4: 0, conflict: 0, ambiguous: 0, no_match: 0 };
  for (const r of rows) {
    const n = nameKey(r.claimant), s = ssnKey(r.ssn_last_4);
    const named = n && s ? byName.get(`${n}|${s}`) : undefined;
    const namedOne = named?.size === 1 ? [...named][0] : null;
    const legacy = r.legacy ? byLegacy.get(Number(r.legacy)) : undefined;

    if (legacy?.size === 1) {
      const id = [...legacy][0];
      if (namedOne !== null && namedOne !== id) { tally.conflict++; continue; }
      links.push([r.id, id]); tally.chronicle++; continue;
    }
    if (namedOne !== null) { links.push([r.id, namedOne]); tally.name_ssn4++; continue; }
    if ((named?.size ?? 0) > 1 || (legacy?.size ?? 0) > 1) tally.ambiguous++;
    else tally.no_match++;
  }
  return { links, tally };
}

function selfTest() {
  const clients = [
    { id: 1, legacyClientId: 100, claimantName: "John Smith", ssnLast4: "1234" },
    { id: 2, legacyClientId: 200, claimantName: "John Smith", ssnLast4: "5678" },
    { id: 3, legacyClientId: null, claimantName: "Ana Cruz", ssnLast4: "0042" },
    { id: 4, legacyClientId: null, claimantName: "Bo Lee", ssnLast4: "1111" },
    { id: 5, legacyClientId: null, claimantName: "Lee Bo", ssnLast4: "1111" },
  ];
  const rows = [
    { id: 10, claimant: "SMITH, JOHN", ssn_last_4: "1234", legacy: 100 }, // chronicle
    { id: 11, claimant: "John Smith", ssn_last_4: "5678", legacy: null }, // same name, other person: name+ssn4
    { id: 12, claimant: "Ana Cruz", ssn_last_4: "42", legacy: null },     // ssn4 padded
    { id: 13, claimant: "John Smith", ssn_last_4: "5678", legacy: 100 },  // chronicle says 1, name says 2: conflict
    { id: 14, claimant: "Bo Lee", ssn_last_4: "1111", legacy: null },     // two Casewell clients: ambiguous
    { id: 15, claimant: "Nobody", ssn_last_4: "9999", legacy: 999 },      // no match
    { id: 16, claimant: "Ana Cruz", ssn_last_4: "", legacy: null },       // no ssn4: no match
    { id: 17, claimant: "Renamed Person", ssn_last_4: "1234", legacy: 100 }, // chronicle, name finds nothing: linked
    { id: 18, claimant: "Ana Cruz (Rescheduled)", ssn_last_4: "0042", legacy: null }, // suffix ignored, as the sync does [HSLD-13-ST52]
  ];
  const { links, tally } = planLinks(clients, rows);
  assert.deepEqual(links, [[10, 1], [11, 2], [12, 3], [17, 1], [18, 3]]);
  assert.deepEqual(tally, { rows: 9, chronicle: 2, name_ssn4: 3, conflict: 1, ambiguous: 1, no_match: 2 });
  console.log("self-test passed");
}

async function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  const write = process.argv.includes("--write");

  const { fetchClientMatchPage, isCasewellConfigured } = await import("../src/lib/casewell.ts");
  const { db } = await import("../src/lib/db/index.ts");
  if (!isCasewellConfigured() || !process.env.DATABASE_URL) {
    throw new Error("CASEWELL_API_BASE_URL, CASEWELL_API_KEY and DATABASE_URL must be set");
  }
  // Which database, so the operator can confirm dev vs production. Host only, no credentials.
  console.log(`database: ${new URL(process.env.DATABASE_URL).hostname.split(".")[0]}  mode: ${write ? "WRITE" : "dry run"}`);

  // Full sweep first. Matching on a partial list could call a name unique only
  // because its twin was not fetched yet, so any API failure aborts with no writes.
  const clients = [];
  let cursor = null, pages = 0, skipped = 0;
  do {
    if (pages > 0) await new Promise((r) => setTimeout(r, 900)); // + the client's 1.1s = ~2s a page, the key is shared
    const page = await fetchClientMatchPage({ cursor, throttle: pages > 0 });
    clients.push(...page.items);
    skipped += page.skipped;
    cursor = page.nextCursor;
    if (++pages % 50 === 0) console.log(`pages: ${pages}`);
  } while (cursor);
  console.log(`casewell clients: ${clients.length} (${pages} pages, ${skipped} without an id)`);

  const tables = [
    { table: "hearings", sql: "SELECT id, claimant, ssn_last_4, substring(chronicle_link from '/clients/([0-9]+)')::bigint AS legacy FROM hearings WHERE casewell_client_id IS NULL" },
    { table: "archived_hearings", sql: "SELECT id, claimant, ssn_last_4, NULL::bigint AS legacy FROM archived_hearings WHERE casewell_client_id IS NULL" },
  ];
  for (const { table, sql } of tables) {
    const { rows } = await db.query(sql);
    const { links, tally } = planLinks(clients, rows);
    let written = 0;
    if (write && links.length) {
      const res = await db.query(
        `UPDATE ${table} t SET casewell_client_id = v.cw
           FROM unnest($1::int[], $2::bigint[]) AS v(id, cw)
          WHERE t.id = v.id AND t.casewell_client_id IS NULL`,
        [links.map((l) => l[0]), links.map((l) => l[1])],
      );
      written = res.rowCount ?? 0;
    }
    console.log(table, JSON.stringify({ unlinked_before: tally.rows, ...tally, rows: undefined, to_link: links.length, written }));
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    // Message only: CasewellApiError text never carries a URL or field value.
    console.error("backfill stopped, nothing further written:", err instanceof Error ? err.message : "unexpected error");
    process.exit(1);
  },
);
