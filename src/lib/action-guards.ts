import { db } from "@/lib/db";
import { requireAuth } from "@/lib/session";
import { canUserAccessPage } from "@/lib/page-access";
import type { UserRole } from "@/lib/roles";

// [HSLD-13-ST7] Caller checks for "use server" actions. Every export in a
// "use server" file is callable directly, so each action checks its caller
// with the same rule its page uses (role default plus per-user overrides).

/** Caller may open at least one of these pages. */
export async function requireAnyPage(...pageKeys: string[]) {
  const session = await requireAuth();
  const role = session.user.role as UserRole;
  for (const key of pageKeys)
    if (await canUserAccessPage(Number(session.user.id), role, key)) return session;
  throw new Error("You do not have permission to do that.");
}

/**
 * Logged in; a rep only for hearings assigned to them. For panels that open
 * from any hearing row (the dashboard is open to every role, reps included).
 */
export async function requireHearingAccess(hearingId: number | null) {
  const session = await requireAuth();
  if (session.user.role !== "rep") return session;
  const { rows } = await db.query(
    `SELECT 1 FROM hearings h JOIN representatives r ON r.id = h.assigned_rep_id
      WHERE h.id = $1 AND r.email = $2 AND r.is_active = true`,
    [hearingId, session.user.email],
  );
  if (rows.length === 0)
    throw new Error("You do not have permission to view this hearing.");
  return session;
}

/** Same as requireHearingAccess, for a post_hrg_development row. */
export async function requirePostHrgRecordAccess(recordId: number) {
  const session = await requireAuth();
  if (session.user.role !== "rep") return session;
  const { rows } = await db.query(
    "SELECT hearing_id FROM post_hrg_development WHERE id = $1",
    [recordId],
  );
  return requireHearingAccess(rows[0]?.hearing_id ?? null);
}
