import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  CasewellApiError,
  fetchClientAssigneePage,
  isCasewellConfigured,
} from "@/lib/casewell";
import type { CasewellClientForPlan } from "@/lib/casewell-check";
import { autoLinkHearings, syncCasewellCheckItems, type CheckSyncSummary } from "@/lib/casewell-check-sync";

// ~120 pages at ~2s each is ~4 minutes. Fluid compute is on for this
// project, which allows up to 800s on Pro.
export const maxDuration = 800;

/** Casewell case level swept on every run. */
const LEVEL = "Hearing";
/** Stop paging with headroom left, so the DB write always runs. */
const TIME_BUDGET_MS = 700_000;

/**
 * Casewell POC Sync Cron
 *
 * Copies each claimant's Casewell assignee (ClientListItem.assigned_user_name)
 * into hearings.poc, shown as the read-only POC column on the dashboard.
 *
 * Sweeps every Casewell client at the Hearing level (~12k, ~120 pages) and
 * matches them to hearings on hearings.casewell_client_id (Casewell's own
 * client id, [HSLD-11]; the Chronicle id in chronicle_link is not used, since
 * Chronicle is being retired). Only rows whose POC actually changed are
 * written; poc_synced_at marks when that happened. Hearings with no
 * casewell_client_id, or whose client has moved past the Hearing level, keep
 * their last value.
 *
 * Casewell Check ([HSLD-12-ST2]): after the POC update, the same sweep's
 * clients are compared with the dash and written to casewell_check_items
 * (see casewell-check-sync.ts). Only after a complete sweep: on a partial
 * list a client would look missing. A failure there is logged by message only
 * and never affects the POC update, which has already run.
 *
 * Why a full sweep and not incremental: Casewell's last_change_date is the
 * SSA status date, not a record-edit date, and its updated_at is shared by
 * hundreds of rows per batch update, which makes cursor paging on it unstable.
 *
 * Schedule: Every 30 minutes (:10 and :40) via Vercel Cron, skipping the
 * 08:00 UTC hour when PHMR Rebuild's own Casewell sweep uses the same
 * rate-limited API key.
 * GET /api/cron/sync-poc?cron_key=SECRET
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const cronSecret =
    searchParams.get("cron_key") ||
    request.headers.get("authorization")?.replace("Bearer ", "");

  if (!process.env.CRON_SECRET) {
    return NextResponse.json(
      { error: "CRON_SECRET not configured" },
      { status: 500 },
    );
  }
  if (cronSecret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isCasewellConfigured()) {
    return NextResponse.json(
      { error: "Casewell API not configured" },
      { status: 500 },
    );
  }

  const started = Date.now();

  // Casewell client id -> assignee name (null = unassigned in Casewell)
  const assignees = new Map<number, string | null>();
  // Same sweep, the fields the Casewell Check compares. PHI: memory only.
  const checkClients = new Map<number, CasewellClientForPlan>();
  let cursor: string | null = null;
  let pages = 0;
  let skipped = 0;
  let complete = false;

  try {
    while (true) {
      const page = await fetchClientAssigneePage({
        level: LEVEL,
        cursor,
        throttle: pages > 0,
      });
      pages++;
      skipped += page.skipped;
      for (const c of page.items) {
        assignees.set(c.casewellClientId, c.assignedUserName);
        checkClients.set(c.casewellClientId, { id: c.casewellClientId, ...c.check });
      }
      cursor = page.nextCursor;
      if (!cursor) {
        complete = true;
        break;
      }
      if (Date.now() - started > TIME_BUDGET_MS) break;
    }
  } catch (error) {
    // Write whatever was collected before the failure; the next run covers
    // the rest. Message only: never the URL or any response content.
    console.error(
      "[sync-poc] Casewell fetch stopped:",
      error instanceof CasewellApiError ? error.message : "unexpected error",
    );
    if (assignees.size === 0) {
      return NextResponse.json(
        { error: "Casewell fetch failed", pages },
        { status: 502 },
      );
    }
  }

  // [HSLD-11-ST5] Link single-match unlinked hearings first, so this run's
  // POC update already reaches them. Needs the complete sweep for "single".
  let autoLinked = 0;
  if (complete) {
    try {
      autoLinked = await autoLinkHearings([...checkClients.values()]);
    } catch (error) {
      console.error(
        "[sync-poc] Casewell auto-link skipped:",
        error instanceof Error ? error.message : "unexpected error",
      );
    }
  }

  const ids = [...assignees.keys()];
  const names = ids.map((id) => assignees.get(id) ?? null);

  // Single statement: match on casewell_client_id and write only where the
  // value differs.
  const { rowCount } = await db.query(
    `UPDATE hearings h
        SET poc = v.name,
            poc_synced_at = NOW()
       FROM unnest($1::bigint[], $2::text[]) AS v(casewell_id, name)
      WHERE h.casewell_client_id = v.casewell_id
        AND h.poc IS DISTINCT FROM v.name`,
    [ids, names],
  );

  let check: CheckSyncSummary | { error: string } | null = null;
  if (complete) {
    try {
      check = await syncCasewellCheckItems([...checkClients.values()]);
    } catch (error) {
      console.error(
        "[sync-poc] Casewell Check items not written:",
        error instanceof Error ? error.message : "unexpected error",
      );
      check = { error: "Casewell Check items not written" };
    }
  }

  return NextResponse.json({
    complete,
    pages,
    casewellClients: assignees.size,
    skipped,
    updated: rowCount ?? 0,
    autoLinked,
    check,
    seconds: Math.round((Date.now() - started) / 1000),
  });
}
