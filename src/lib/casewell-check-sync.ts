/**
 * [HSLD-12-ST2] Writes Casewell Check items from one complete Casewell sweep.
 *
 * Called by the POC sync cron after its POC update, with the clients it has
 * already fetched, so the check costs no extra Casewell API calls. The rules
 * live in casewell-check.ts (planCheckItems); this file only reads the dash
 * side and upserts/resolves rows in casewell_check_items.
 *
 * Each statement is safe to repeat: an upsert that finds the same value
 * changes nothing, so a run that stops halfway is completed by the next one.
 * A dismissed item stays dismissed until Casewell's value for it changes.
 * An open or dismissed item whose difference has gone away is marked resolved.
 */
import { db } from "@/lib/db";
import { planAutoLinks, planCheckItems, type CasewellClientForPlan, type DashHearingForPlan } from "@/lib/casewell-check";

/**
 * [HSLD-11-ST5] Link unlinked hearings with exactly one Casewell match on full
 * name and SSN last 4 (planAutoLinks), so new imports get their POC without a
 * manual link. Runs before the POC update, with a complete sweep only. A
 * hearing whose Unlinked item a reviewer dismissed is left alone. Each link is
 * logged like a manual one, as a system entry. Returns how many were linked.
 */
export async function autoLinkHearings(clients: CasewellClientForPlan[]): Promise<number> {
  const { rows } = await db.query(
    `SELECT h.id, h.claimant, h.ssn_last_4,
            substring(h.chronicle_link from '/clients/([0-9]+)')::bigint AS legacy_id
       FROM hearings h
      WHERE h.casewell_client_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM casewell_check_items i
                         WHERE i.kind = 'unlinked' AND i.hearing_id = h.id AND i.status = 'dismissed')`,
  );
  const links = planAutoLinks(clients, rows);
  if (!links.length) return 0;
  const { rows: linked } = await db.query(
    `WITH linked AS (
       UPDATE hearings h SET casewell_client_id = v.client_id
         FROM unnest($1::int[], $2::bigint[]) AS v(hearing_id, client_id)
        WHERE h.id = v.hearing_id AND h.casewell_client_id IS NULL
        RETURNING h.id, h.claimant, v.client_id)
     INSERT INTO activity_log (user_id, action, description, hearing_id)
     SELECT NULL, 'casewell_link_auto',
            'Linked ' || COALESCE(claimant, '') || ' to Casewell client #' || client_id
              || ' (one match on name and SSN last 4)', id
       FROM linked
     RETURNING hearing_id`,
    [links.map((l) => l[0]), links.map((l) => l[1])],
  );
  return linked.length;
}

export interface CheckSyncSummary {
  differs: number;
  unlinked: number;
  unlinkedNoCandidate: number;
  casewellOnly: number;
  upserted: number;
  resolved: number;
}

// On conflict with the active (open/dismissed) item: update only when the
// value changed, and reopen a dismissed item only then.
const ON_VALUE_CHANGE = `
  DO UPDATE SET casewell_value = EXCLUDED.casewell_value,
                casewell_client_id = EXCLUDED.casewell_client_id,
                status = 'open',
                detected_at = NOW(),
                resolved_at = NULL,
                resolved_by = NULL
          WHERE casewell_check_items.casewell_value IS DISTINCT FROM EXCLUDED.casewell_value`;

export async function syncCasewellCheckItems(clients: CasewellClientForPlan[]): Promise<CheckSyncSummary> {
  const { rows: hearings } = await db.query(
    `SELECT id, casewell_client_id, claimant, ssn_last_4, claim_type,
            to_char(hearing_date, 'YYYY-MM-DD') AS hearing_date,
            to_char(hearing_time, 'HH24:MI') AS hearing_time,
            time_zone, city, state,
            substring(chronicle_link from '/clients/([0-9]+)')::bigint AS legacy_id
       FROM hearings`,
  );
  const { rows: archived } = await db.query(
    `SELECT DISTINCT casewell_client_id FROM archived_hearings WHERE casewell_client_id IS NOT NULL`,
  );
  const plan = planCheckItems(
    clients,
    hearings as DashHearingForPlan[],
    new Set(archived.map((r) => Number(r.casewell_client_id))),
  );

  let upserted = 0;
  let resolved = 0;

  // differs
  const d = await db.query(
    `INSERT INTO casewell_check_items (kind, hearing_id, casewell_client_id, field, casewell_value)
     SELECT 'differs', v.hearing_id, v.client_id, v.field, v.value
       FROM unnest($1::int[], $2::bigint[], $3::text[], $4::text[]) AS v(hearing_id, client_id, field, value)
     ON CONFLICT (hearing_id, field) WHERE kind = 'differs' AND status IN ('open', 'dismissed')
     ${ON_VALUE_CHANGE}`,
    [
      plan.differs.map((x) => x.hearingId),
      plan.differs.map((x) => x.casewellClientId),
      plan.differs.map((x) => x.field),
      plan.differs.map((x) => x.casewellValue),
    ],
  );
  upserted += d.rowCount ?? 0;
  // Only for hearings that were compared this run: a client that left the
  // Hearing level wasn't swept, so its items are neither confirmed nor resolved.
  const dr = await db.query(
    `UPDATE casewell_check_items i
        SET status = 'resolved', resolved_at = NOW()
      WHERE i.kind = 'differs' AND i.status IN ('open', 'dismissed')
        AND i.hearing_id = ANY($1::int[])
        AND NOT EXISTS (
          SELECT 1 FROM unnest($2::int[], $3::text[]) AS v(hearing_id, field)
           WHERE v.hearing_id = i.hearing_id AND v.field = i.field)`,
    [plan.comparedHearingIds, plan.differs.map((x) => x.hearingId), plan.differs.map((x) => x.field)],
  );
  resolved += dr.rowCount ?? 0;

  // unlinked
  const u = await db.query(
    `INSERT INTO casewell_check_items (kind, hearing_id, casewell_value)
     SELECT 'unlinked', v.hearing_id, v.value
       FROM unnest($1::int[], $2::text[]) AS v(hearing_id, value)
     ON CONFLICT (hearing_id) WHERE kind = 'unlinked' AND status IN ('open', 'dismissed')
     ${ON_VALUE_CHANGE}`,
    [plan.unlinked.map((x) => x.hearingId), plan.unlinked.map((x) => x.casewellValue)],
  );
  upserted += u.rowCount ?? 0;
  const ur = await db.query(
    `UPDATE casewell_check_items
        SET status = 'resolved', resolved_at = NOW()
      WHERE kind = 'unlinked' AND status IN ('open', 'dismissed')
        AND NOT (hearing_id = ANY($1::int[]))`,
    [plan.unlinked.map((x) => x.hearingId)],
  );
  resolved += ur.rowCount ?? 0;

  // casewell_only
  const c = await db.query(
    `INSERT INTO casewell_check_items (kind, casewell_client_id, casewell_value)
     SELECT 'casewell_only', v.client_id, v.value
       FROM unnest($1::bigint[], $2::text[]) AS v(client_id, value)
     ON CONFLICT (casewell_client_id) WHERE kind = 'casewell_only' AND status IN ('open', 'dismissed')
     ${ON_VALUE_CHANGE}`,
    [plan.casewellOnly.map((x) => x.casewellClientId), plan.casewellOnly.map((x) => x.casewellValue)],
  );
  upserted += c.rowCount ?? 0;
  const cr = await db.query(
    `UPDATE casewell_check_items
        SET status = 'resolved', resolved_at = NOW()
      WHERE kind = 'casewell_only' AND status IN ('open', 'dismissed')
        AND NOT (casewell_client_id = ANY($1::bigint[]))`,
    [plan.casewellOnly.map((x) => x.casewellClientId)],
  );
  resolved += cr.rowCount ?? 0;

  // Run history; the Casewell Check modal reads the latest row for "as of".
  await db.query(
    `INSERT INTO casewell_check_runs (differs, unlinked, casewell_only, upserted, resolved)
     VALUES ($1, $2, $3, $4, $5)`,
    [plan.differs.length, plan.unlinked.length, plan.casewellOnly.length, upserted, resolved],
  );

  return {
    differs: plan.differs.length,
    unlinked: plan.unlinked.length,
    unlinkedNoCandidate: plan.unlinkedNoCandidate,
    casewellOnly: plan.casewellOnly.length,
    upserted,
    resolved,
  };
}
