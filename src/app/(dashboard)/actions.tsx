"use server";

import { parseStoredNotes, sameNote } from "@/lib/post-hrg-notes";
import { db } from "@/lib/db";
import { pageInt } from "@/lib/utils";
import { HEARING_CHECKBOX_FIELDS, isHearingCheckboxField } from "@/lib/hearing-checkboxes";
import { requireHearingAccess } from "@/lib/action-guards";
import { excludeWithdrawnSql } from "@/lib/hearing-filters";
import { convertToEST, SQL_TODAY_NY, sqlStartNY, sqlDateNY, ymdLocal } from "@/lib/timezone";

export interface HearingRow {
  id: number;
  claimant: string | null;
  ssn_last_4: string | null;
  claim_type: string | null;
  hearing_date: string;
  hearing_time: string;
  time_zone: string;
  converted_time_est: string | null;
  city: string | null;
  state: string | null;
  alj: string | null;
  manner_of_appearance: string | null;
  hearing_decision_status: string | null;
  assigned_rep_id: number | null;
  mr_team_id: number | null;
  brief_assigned_to: string | null;
  medical_record_status: string | null;
  medical_record_link: string | null;
  claimant_link: string | null;
  chronicle_link: string | null;
  /** Casewell assignee, filled by the sync-poc cron. Read-only here. */
  poc: string | null;
  ovh_link: string | null;
  assignment_status: string | null;
  task_assigned: boolean;
  task_assigned_at: string | null;
  rep_docs_complete: boolean;
  rep_docs_complete_at: string | null;
  rep_docs_assigned_to: string | null;
  fee_agreement_complete: boolean;
  fee_agreement_complete_at: string | null;
  five_day_notice: boolean;
  five_day_notice_at: string | null;
  rfc_status: string | null;
  phi_sheet_complete: boolean;
  phi_sheet_complete_at: string | null;
  post_hrg_report: boolean;
  post_hrg_report_at: string | null;
  post_hrg_review: boolean;
  post_hrg_notes: string | null;
  post_hrg_deadline: string | null;
  post_hrg_dev_status: string | null;
  post_hrg_requirements: string | null;
  post_hrg_deadline_prev: string | null;
  post_hrg_deadline_changed_by: string | null;
  rep_name: string | null;
  rep_type: string | null;
  mr_team_name: string | null;
  mr_team_color: string | null;
  // Edit modal fields
  claimant_location: string | null;
  representative_location: string | null;
  medical_expert: string | null;
  vocational_expert: string | null;
  status_date: string | null;
  entered_hearing_level_date: string | null;
  download_type: string | null;
  client_engagement: string;
}

export interface RepRow {
  id: number;
  name: string;
  email: string | null;
  rep_type: string;
  is_active: boolean;
}

export interface MrTeamRow {
  id: number;
  team_name: string;
  team_color: string | null;
  is_active: boolean;
}

export interface ConfigOptionRow {
  id: number;
  option_type: string;
  option_value: string;
  option_color: string | null;
}

export interface RepDocsAssigneeRow {
  id: number;
  name: string;
  is_active: boolean;
  bg_color: string | null;
}

export interface NextUnassignedRow {
  id: number;
  claimant: string;
  hearing_date: string;
  converted_time_est: string | null;
}

export interface RepWithCount extends RepRow {
  hearing_count: number;
}

export interface DashboardStats {
  total: number;
  assigned: number;
  unassigned: number;
  wdStatus: number;
  next7Days: number;
  thisMonth: number;
}

// [HSLD-13-ST3] A rep is always scoped to their own hearings from the session,
// whatever the browser sends. Other roles keep the role/email they pass, which
// the dashboard's "preview as rep" uses to narrow to one rep (never widens).
async function sessionRepScope(userRole?: string, userEmail?: string) {
  const { requireAuth } = await import("@/lib/session");
  const session = await requireAuth();
  if (session.user.role === "rep") {
    // The rep filter needs the email; without one, refuse rather than show all.
    if (!session.user.email) throw new Error("Your account has no email address. Please contact an administrator.");
    return { role: "rep", userRole: "rep", userEmail: session.user.email };
  }
  return { role: session.user.role, userRole, userEmail };
}

// [HSLD-13-ST6] Each export checks its caller with the same roles.ts rule the
// dashboard uses to show the button or modal that calls it.
type DashboardRule =
  | "canSeeAdminButtons"
  | "canSeeRepStats"
  | "canSeeCsvCompare"
  | "canSeeActivityLog";
async function requireDashboardRule(rule: DashboardRule, what: string) {
  const { requireAuth } = await import("@/lib/session");
  const roles = await import("@/lib/roles");
  const session = await requireAuth();
  const role = session.user.role as import("@/lib/roles").UserRole;
  const ok =
    rule === "canSeeCsvCompare"
      ? roles.canSeeCsvCompare(role, Number(session.user.id))
      : roles[rule](role);
  if (!ok) throw new Error(`You do not have permission to ${what}.`);
  return session;
}

// The activity log modal also opens from the MR, Patient Portal, Rep Docs and
// RFC pages, so anyone who can open one of those may read it too, but only that
// page's actions ([HSLD-13-ST14]). Returns null for full access, otherwise the
// actions the caller may see; the browser's own filter cannot widen it.
async function requireActivityLogAccess(): Promise<string[] | null> {
  const { requireAuth } = await import("@/lib/session");
  const { canSeeActivityLog } = await import("@/lib/roles");
  const { getUserPageAccessMap } = await import("@/lib/page-access");
  const { PAGE_ACTION_SCOPES } = await import("@/lib/activity-avatar");
  const session = await requireAuth();
  const role = session.user.role as import("@/lib/roles").UserRole;
  if (canSeeActivityLog(role)) return null;
  const access = await getUserPageAccessMap(Number(session.user.id), role);
  const allowed = ["medical_records", "patient_portal", "representative_docs", "rfc"]
    .filter((page) => access[page])
    .flatMap((page) => [...PAGE_ACTION_SCOPES[page]]);
  if (!allowed.length) throw new Error("You do not have permission to view the activity log.");
  return allowed;
}


// [HSLD-13-ST44] The rep filter, once: a rep sees only their own hearings,
// withdrawn ones hidden. undefined = not a rep (no filter); null = a rep with
// no active representatives row (sees nothing); else the rep's id.
async function repIdForScope(
  userRole?: string,
  userEmail?: string,
): Promise<number | null | undefined> {
  if (userRole !== "rep" || !userEmail) return undefined;
  const { rows } = await db.query(
    "SELECT id FROM representatives WHERE email = $1 AND is_active = true LIMIT 1",
    [userEmail],
  );
  return rows.length > 0 ? Number(rows[0].id) : null;
}
function repWhereSql(repId: number | undefined): string {
  return repId === undefined
    ? ""
    : ` WHERE h.assigned_rep_id = ${repId} AND ${excludeWithdrawnSql("h")}`;
}

export async function fetchDashboardStats(
  userRole?: string,
  userEmail?: string,
): Promise<DashboardStats> {
  ({ userRole, userEmail } = await sessionRepScope(userRole, userEmail));
  const repId = await repIdForScope(userRole, userEmail);
  const repFilter = repWhereSql(repId ?? undefined);
  if (repId === null) {
    return {
      total: 0,
      assigned: 0,
      unassigned: 0,
      wdStatus: 0,
      next7Days: 0,
      thisMonth: 0,
    };
  }
  const { rows } = await db.query(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE assigned_rep_id IS NOT NULL)::int AS assigned,
      COUNT(*) FILTER (WHERE assigned_rep_id IS NULL AND (assignment_status IS NULL OR assignment_status = ''))::int AS unassigned,
      COUNT(*) FILTER (WHERE assignment_status IS NOT NULL AND assignment_status != '')::int AS wd_status,
      COUNT(*) FILTER (WHERE hearing_date >= ${SQL_TODAY_NY} AND hearing_date <= ${SQL_TODAY_NY} + 7)::int AS next_7_days,
      COUNT(*) FILTER (WHERE to_char(hearing_date, 'YYYY-MM') = to_char(${SQL_TODAY_NY}, 'YYYY-MM'))::int AS this_month
    FROM hearings h ${repFilter}
  `);
  const s = rows[0];
  return {
    total: s.total,
    assigned: s.assigned,
    unassigned: s.unassigned,
    wdStatus: s.wd_status,
    next7Days: s.next_7_days,
    thisMonth: s.this_month,
  };
}

export async function fetchDashboardData(
  userRole?: string,
  userEmail?: string,
) {
  ({ userRole, userEmail } = await sessionRepScope(userRole, userEmail));
  const repId = await repIdForScope(userRole, userEmail);
  const repFilter = repWhereSql(repId ?? undefined);
  if (repId === null) {
    return {
      totalCount: 0,
      stats: {
        total: 0,
        assigned: 0,
        unassigned: 0,
        wdStatus: 0,
        next7Days: 0,
        thisMonth: 0,
      } as DashboardStats,
      representatives: [] as RepRow[],
      mrTeams: [] as MrTeamRow[],
      configOptions: [] as ConfigOptionRow[],
      repDocsAssignees: [] as RepDocsAssigneeRow[],
      nextUnassigned: null as NextUnassignedRow | null,
      repCounts: [] as RepWithCount[],
    };
  }

  const [
    repsRes,
    teamsRes,
    configRes,
    assigneesRes,
    nextUnassignedRes,
    repCountsRes,
    statsRes,
  ] = await Promise.all([
    db.query(
      "SELECT id, name, email, rep_type, is_active FROM representatives ORDER BY name",
    ),
    db.query(
      "SELECT id, team_name, team_color, is_active FROM mr_teams ORDER BY display_order",
    ),
    db.query(
      "SELECT id, option_type, option_value, option_color FROM config_options WHERE is_active = true ORDER BY option_type, display_order",
    ),
    db.query(
      "SELECT id, name, is_active, bg_color FROM rep_docs_assignees WHERE is_active = true ORDER BY display_order",
    ),
    db.query(`SELECT id, claimant, hearing_date::text, converted_time_est::text FROM hearings
      WHERE assigned_rep_id IS NULL AND (assignment_status IS NULL OR assignment_status = '') AND hearing_date >= ${SQL_TODAY_NY}
      ORDER BY hearing_date ASC, converted_time_est ASC LIMIT 1`),
    db.query(`SELECT r.id, r.name, COUNT(h.id)::int AS hearing_count FROM representatives r
      LEFT JOIN hearings h ON h.assigned_rep_id = r.id WHERE r.is_active = true GROUP BY r.id, r.name ORDER BY r.name`),
    db.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE assigned_rep_id IS NOT NULL)::int AS assigned,
        COUNT(*) FILTER (WHERE assigned_rep_id IS NULL AND (assignment_status IS NULL OR assignment_status = ''))::int AS unassigned,
        COUNT(*) FILTER (WHERE assignment_status IS NOT NULL AND assignment_status != '')::int AS wd_status,
        COUNT(*) FILTER (WHERE hearing_date >= ${SQL_TODAY_NY} AND hearing_date <= ${SQL_TODAY_NY} + 7)::int AS next_7_days,
        COUNT(*) FILTER (WHERE to_char(hearing_date, 'YYYY-MM') = to_char(${SQL_TODAY_NY}, 'YYYY-MM'))::int AS this_month
      FROM hearings h ${repFilter}
    `),
  ]);

  const s = statsRes.rows[0];
  return {
    totalCount: s.total as number,
    stats: {
      total: s.total,
      assigned: s.assigned,
      unassigned: s.unassigned,
      wdStatus: s.wd_status,
      next7Days: s.next_7_days,
      thisMonth: s.this_month,
    } as DashboardStats,
    representatives: repsRes.rows as RepRow[],
    mrTeams: teamsRes.rows as MrTeamRow[],
    configOptions: configRes.rows as ConfigOptionRow[],
    repDocsAssignees: assigneesRes.rows as RepDocsAssigneeRow[],
    nextUnassigned:
      (nextUnassignedRes.rows[0] as NextUnassignedRow | undefined) ?? null,
    repCounts: repCountsRes.rows as RepWithCount[],
  };
}

// ── Server-side paginated hearings fetch ──
export interface FetchPageParams {
  page: number;
  pageSize: number;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  month?: string;
  year?: string;
  repId?: string;
  decisionStatus?: string;
  mrTeamId?: string;
  medicalRecordStatus?: string;
  assignmentStatus?: string;
  datePreset?: string;
  /** When true, narrow to hearings where chronicle_link is NULL or empty. */
  noChronicleLink?: boolean;
  /** When true, narrow to hearings where claimant_link is NULL or empty.
   * (DB column is claimant_link; surfaced as "MyCase" in the UI.) */
  noMyCaseLink?: boolean;
  sortKey?: string;
  sortDir?: "asc" | "desc";
  userRole?: string;
  userEmail?: string;
}

export async function fetchHearingsPage(
  params: FetchPageParams,
): Promise<{ hearings: HearingRow[]; totalFiltered: number }> {
  const scope = await sessionRepScope(params.userRole, params.userEmail);
  params = { ...params, userRole: scope.userRole, userEmail: scope.userEmail };
  const conditions: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  // Rep filter [HSLD-13-ST44]
  const scopedRepId = await repIdForScope(params.userRole, params.userEmail);
  if (scopedRepId === null) return { hearings: [], totalFiltered: 0 };
  if (scopedRepId !== undefined) {
    conditions.push(`h.assigned_rep_id = $${idx}`);
    values.push(scopedRepId);
    idx++;
    conditions.push(excludeWithdrawnSql("h"));
  }

  // Search
  if (params.search) {
    conditions.push(
      `(h.claimant ILIKE $${idx} OR h.ssn_last_4 ILIKE $${idx} OR h.alj ILIKE $${idx} OR h.city ILIKE $${idx} OR r.name ILIKE $${idx})`,
    );
    values.push(`%${params.search}%`);
    idx++;
  }

  // Date presets
  if (params.datePreset && params.datePreset !== "custom") {
    const { todayInNewYork, ymdLocal } = await import("@/lib/timezone");
    const today = todayInNewYork();
    const addDays = (d: Date, n: number) => {
      const r = new Date(d);
      r.setDate(r.getDate() + n);
      return ymdLocal(r);
    };
    const d = new Date(`${today}T12:00:00`);
    switch (params.datePreset) {
      case "today":
        conditions.push(`h.hearing_date = $${idx}::date`);
        values.push(today);
        idx++;
        break;
      case "tomorrow":
        conditions.push(`h.hearing_date = $${idx}::date`);
        values.push(addDays(d, 1));
        idx++;
        break;
      case "this-week": {
        const dow = d.getDay();
        conditions.push(
          `h.hearing_date >= $${idx}::date AND h.hearing_date <= $${idx + 1}::date`,
        );
        values.push(addDays(d, -dow), addDays(d, 6 - dow));
        idx += 2;
        break;
      }
      case "next-week": {
        const dow = d.getDay();
        const s = addDays(d, 7 - dow);
        conditions.push(
          `h.hearing_date >= $${idx}::date AND h.hearing_date <= $${idx + 1}::date`,
        );
        values.push(s, addDays(new Date(s + "T12:00:00"), 6));
        idx += 2;
        break;
      }
      case "this-month": {
        const first = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
        const last = ymdLocal(new Date(d.getFullYear(), d.getMonth() + 1, 0));
        conditions.push(
          `h.hearing_date >= $${idx}::date AND h.hearing_date <= $${idx + 1}::date`,
        );
        values.push(first, last);
        idx += 2;
        break;
      }
      case "next-30":
        conditions.push(
          `h.hearing_date >= $${idx}::date AND h.hearing_date <= $${idx + 1}::date`,
        );
        values.push(today, addDays(d, 30));
        idx += 2;
        break;
    }
  }
  if (params.dateFrom) {
    conditions.push(`h.hearing_date >= $${idx}::date`);
    values.push(params.dateFrom);
    idx++;
  }
  if (params.dateTo) {
    conditions.push(`h.hearing_date <= $${idx}::date`);
    values.push(params.dateTo);
    idx++;
  }

  // Month/Year
  if (params.month) {
    conditions.push(`EXTRACT(MONTH FROM h.hearing_date) = $${idx}`);
    values.push(parseInt(params.month));
    idx++;
  }
  if (params.year) {
    conditions.push(`EXTRACT(YEAR FROM h.hearing_date) = $${idx}`);
    values.push(parseInt(params.year));
    idx++;
  }

  // Rep
  if (params.repId) {
    if (params.repId === "unassigned")
      conditions.push(
        "h.assigned_rep_id IS NULL AND (h.assignment_status IS NULL OR h.assignment_status = '')",
      );
    else if (params.repId === "wd_never_assigned")
      conditions.push("h.assignment_status = 'wd_never_assigned'");
    else if (params.repId === "withdrawal")
      conditions.push("h.assignment_status = 'withdrawal'");
    else {
      conditions.push(`h.assigned_rep_id = $${idx}`);
      values.push(parseInt(params.repId));
      idx++;
    }
  }

  // Status
  if (params.decisionStatus) {
    conditions.push(`h.hearing_decision_status = $${idx}`);
    values.push(params.decisionStatus);
    idx++;
  }
  if (params.mrTeamId) {
    conditions.push(`h.mr_team_id = $${idx}`);
    values.push(parseInt(params.mrTeamId));
    idx++;
  }
  if (params.medicalRecordStatus) {
    conditions.push(`h.medical_record_status = $${idx}`);
    values.push(params.medicalRecordStatus);
    idx++;
  }
  if (params.assignmentStatus) {
    if (params.assignmentStatus === "assigned")
      conditions.push("h.assigned_rep_id IS NOT NULL");
    else if (params.assignmentStatus === "unassigned")
      conditions.push("h.assigned_rep_id IS NULL");
    else {
      conditions.push(`h.assignment_status = $${idx}`);
      values.push(params.assignmentStatus);
      idx++;
    }
  }

  // Missing-link filters — narrow to hearings where the URL column is NULL
  // or blank. Combine with every other condition via AND (the join below).
  if (params.noChronicleLink) {
    conditions.push("(h.chronicle_link IS NULL OR h.chronicle_link = '')");
  }
  if (params.noMyCaseLink) {
    conditions.push("(h.claimant_link IS NULL OR h.claimant_link = '')");
  }

  const where =
    conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";

  // Sort
  let orderBy: string;
  // [HSLD-13-ST19] Only these columns can be sorted (the dashboard's sortable
  // columns). sortKey comes from the browser, so an unknown key gets the
  // default order and is never pasted into the SQL.
  const SORT_COLUMNS: Record<string, string> = {
    assigned_rep_id: "r.name",
    location: "h.city",
    hearing_date: "h.hearing_date",
    claimant: "h.claimant",
    alj: "h.alj",
    hearing_decision_status: "h.hearing_decision_status",
  };
  const sortCol = params.sortKey ? SORT_COLUMNS[params.sortKey] : undefined;
  if (sortCol) {
    const dir = params.sortDir === "desc" ? "DESC" : "ASC";
    orderBy = `ORDER BY ${sortCol} ${dir} NULLS LAST`;
  } else {
    orderBy = `ORDER BY
      CASE WHEN h.claimant_link IS NULL OR h.claimant_link = '' THEN 0 ELSE 1 END ASC,
      CASE WHEN h.claimant_link IS NULL OR h.claimant_link = '' THEN h.id ELSE NULL END DESC,
      CASE WHEN h.claimant_link IS NOT NULL AND h.claimant_link != '' THEN h.hearing_date ELSE NULL END ASC,
      CASE WHEN h.claimant_link IS NOT NULL AND h.claimant_link != '' THEN h.converted_time_est ELSE NULL END ASC`;
  }

  const [countRes, dataRes] = await Promise.all([
    db.query(
      `SELECT COUNT(*)::int AS count FROM hearings h LEFT JOIN representatives r ON r.id = h.assigned_rep_id ${where}`,
      values,
    ),
    db.query(
      `
      SELECT h.id, h.claimant, h.ssn_last_4, h.claim_type,
        h.hearing_date::text, h.hearing_time::text, h.time_zone, h.converted_time_est::text,
        h.city, h.state, h.alj, h.manner_of_appearance, h.hearing_decision_status,
        h.assigned_rep_id, h.mr_team_id, h.brief_assigned_to, h.medical_record_status,
        h.medical_record_link, h.claimant_link, h.chronicle_link, h.ovh_link,
        h.poc,
        NULLIF(h.assignment_status::text, '') AS assignment_status,
        h.task_assigned, h.task_assigned_at::text,
        h.rep_docs_complete, h.rep_docs_complete_at::text, h.rep_docs_assigned_to,
        h.fee_agreement_complete, h.fee_agreement_complete_at::text,
        h.five_day_notice, h.five_day_notice_at::text,
        h.rfc_status, h.phi_sheet_complete, h.phi_sheet_complete_at::text,
        h.post_hrg_report, h.post_hrg_report_at::text,
        h.post_hrg_review, h.post_hrg_notes, h.post_hrg_deadline::text,
        h.post_hrg_dev_status, h.post_hrg_requirements,
        h.post_hrg_deadline_prev::text, h.post_hrg_deadline_changed_by,
        h.claimant_location, h.representative_location,
        h.medical_expert, h.vocational_expert,
        h.status_date::text, h.entered_hearing_level_date::text, h.download_type,
        h.client_engagement,
        r.name AS rep_name, r.rep_type AS rep_type,
        t.team_name AS mr_team_name, t.team_color AS mr_team_color
      FROM hearings h
      LEFT JOIN representatives r ON r.id = h.assigned_rep_id
      LEFT JOIN mr_teams t ON t.id = h.mr_team_id
      ${where} ${orderBy}
      LIMIT $${idx} OFFSET $${idx + 1}
    `,
      [...values, params.pageSize, (params.page - 1) * params.pageSize],
    ),
  ]);

  return {
    hearings: dataRes.rows as HearingRow[],
    totalFiltered: countRes.rows[0].count as number,
  };
}

export async function fetchPostHrgNotes(hearingId: number): Promise<{
  post_hrg_notes: string | null;
  post_hrg_deadline: string | null;
  post_hrg_review: boolean;
  post_hrg_dev_status: string | null;
  post_hrg_requirements: string | null;
  post_hrg_deadline_prev: string | null;
  post_hrg_deadline_changed_by: string | null;
}> {
  await requireHearingAccess(hearingId);
  const { rows } = await db.query(
    "SELECT post_hrg_notes, post_hrg_deadline::text, post_hrg_review, post_hrg_dev_status, post_hrg_requirements, post_hrg_deadline_prev::text, post_hrg_deadline_changed_by FROM hearings WHERE id = $1",
    [hearingId],
  );
  return (
    rows[0] || {
      post_hrg_notes: null,
      post_hrg_deadline: null,
      post_hrg_review: false,
      post_hrg_dev_status: null,
      post_hrg_requirements: null,
      post_hrg_deadline_prev: null,
      post_hrg_deadline_changed_by: null,
    }
  );
}

export interface PostHrgDeadlineHistoryEntry {
  deadline: string;
  set_at: string;
  set_by: string | null;
}

export async function fetchPostHrgDeadlineHistory(
  hearingId: number,
): Promise<PostHrgDeadlineHistoryEntry[]> {
  await requireHearingAccess(hearingId);
  const { rows } = await db.query(
    `SELECT deadline::text AS deadline,
            set_at::text  AS set_at,
            set_by
       FROM post_hrg_deadline_history
      WHERE hearing_id = $1
      ORDER BY set_at DESC, id DESC`,
    [hearingId],
  );
  return rows as PostHrgDeadlineHistoryEntry[];
}

export type UpdateHearingResult =
  | { ok: true }
  | { ok: false; conflict: { field: string; currentValue: string } };

export async function updateHearing(
  hearingId: number,
  field: string,
  value: string | number | boolean | null,
  options?: { expectedCurrent?: string | null; override?: boolean },
): Promise<UpdateHearingResult> {
  const { logAction } = await import("@/lib/activity-log");
  const ALLOWED_FIELDS = [
    "assigned_rep_id",
    "mr_team_id",
    "hearing_decision_status",
    "medical_record_status",
    "brief_assigned_to",
    "rep_docs_assigned_to",
    "rfc_status",
    "manner_of_appearance",
    "assignment_status",
    "task_assigned",
    "rep_docs_complete",
    "fee_agreement_complete",
    "five_day_notice",
    "phi_sheet_complete",
    "post_hrg_review",
    "post_hrg_notes",
    "post_hrg_deadline",
    "post_hrg_dev_status",
    "post_hrg_requirements",
    "post_hrg_report",
    "client_engagement",
    // Edit modal fields
    "claimant",
    "ssn_last_4",
    "claim_type",
    "hearing_date",
    "hearing_time",
    "time_zone",
    "converted_time_est",
    "alj",
    "city",
    "state",
    "claimant_location",
    "representative_location",
    "medical_expert",
    "vocational_expert",
    "status_date",
    "entered_hearing_level_date",
    "download_type",
    // Link fields
    "claimant_link",
    "chronicle_link",
    "medical_record_link",
    "ovh_link",
  ];

  if (!ALLOWED_FIELDS.includes(field)) {
    throw new Error(`Field "${field}" is not allowed for inline update`);
  }

  // Boolean workflow checkboxes that carry a companion `<field>_at` timestamp
  // column — toggling them stamps/clears that column (see the update below).
  const CHECKBOX_STAMP_FIELDS = new Set<string>(HEARING_CHECKBOX_FIELDS);

  // ── Per-user field-access gate ────────────────────────────────────────
  // Falls through to role default when no override row exists; bypasses
  // entirely for `rep` users. See src/lib/field-access.ts.
  {
    const { requireAuth } = await import("@/lib/session");
    const { canUserEditField } = await import("@/lib/field-access");
    const { canManage } = await import("@/lib/roles");
    const session = await requireAuth();

    // Edit modal fields are structural hearing fields not normally
    // editable inline — gate them by canManage role only, not per-field access.
    // ⚠️ Keep in sync with textFields in handleEditSave() in dashboard-client.tsx
    const EDIT_MODAL_ONLY_FIELDS = [
      "claimant",
      "ssn_last_4",
      "claim_type",
      "hearing_date",
      "hearing_time",
      "time_zone",
      "converted_time_est",
      "alj",
      "city",
      "state",
      "claimant_location",
      "representative_location",
      "medical_expert",
      "vocational_expert",
      "status_date",
      "entered_hearing_level_date",
      "download_type",
    ];

    if (EDIT_MODAL_ONLY_FIELDS.includes(field)) {
      // Only admins/managers can edit these fields
      if (!canManage(session.user.role as import("@/lib/roles").UserRole)) {
        throw new Error(
          `You do not have permission to edit "${field}" on the dashboard.`,
        );
      }
    } else {
      // All other fields go through the normal per-field access gate
      const allowed = await canUserEditField(
        Number(session.user.id),
        session.user.role as import("@/lib/roles").UserRole,
        "dashboard",
        field,
      );
      if (!allowed) {
        throw new Error(
          `You do not have permission to edit "${field}" on the dashboard.`,
        );
      }
    }
  }

  // Human-readable field labels matching PHP dashboard
  const FIELD_LABELS: Record<string, string> = {
    assigned_rep_id: "Representative",
    mr_team_id: "Medical Team",
    hearing_decision_status: "Decision",
    medical_record_status: "MR Status",
    brief_assigned_to: "Brief",
    rep_docs_assigned_to: "Docs Assigned",
    rfc_status: "RFC",
    manner_of_appearance: "MOA",
    assignment_status: "Assignment Status",
    task_assigned: "Task Assigned",
    rep_docs_complete: "Rep Docs",
    fee_agreement_complete: "Fee Agreement",
    five_day_notice: "5-Day Notice",
    phi_sheet_complete: "PHI Sheet",
    post_hrg_report: "Post HRG Report",
    post_hrg_review: "Post HRG Review",
    post_hrg_notes: "Post HRG Notes",
    post_hrg_deadline: "Post HRG Deadline",
    post_hrg_dev_status: "Post HRG Dev Status",
    post_hrg_requirements: "Post HRG Requirements",
    claimant: "Claimant",
    ssn_last_4: "SSN",
    claim_type: "Claim Type",
    hearing_date: "Hearing Date",
    hearing_time: "Hearing Time",
    time_zone: "Time Zone",
    converted_time_est: "Converted Time EST",
    alj: "ALJ",
    city: "City",
    state: "State",
    claimant_location: "Claimant Location",
    representative_location: "Rep Location",
    medical_expert: "Medical Expert",
    vocational_expert: "Vocational Expert",
    status_date: "Status Date",
    entered_hearing_level_date: "Entered Hearing Level",
    download_type: "Download Type",
    medical_record_link: "MR Worksheet",
  };

  // Get old value before updating
  const { rows: oldRows } = await db.query(
    `SELECT ${field}, claimant FROM hearings WHERE id = $1`,
    [hearingId],
  );
  const oldValue = oldRows[0]?.[field];
  const claimant = oldRows[0]?.claimant || `Hearing #${hearingId}`;

  // Concurrency guard for brief_assigned_to: if the DB has a value that the
  // client didn't know about, refuse the write and surface the actual current
  // assignee so the user can choose to override. The client retries with
  // options.override=true after confirming. Returned as data (not thrown) so
  // the message survives Next.js's production error sanitization.
  if (field === "brief_assigned_to" && !options?.override) {
    const currentStr = oldValue ? String(oldValue).trim() : "";
    const expected = options?.expectedCurrent;
    const expectedStr = expected ? String(expected).trim() : "";
    const incomingStr = value ? String(value).trim() : "";
    if (
      currentStr &&
      currentStr !== expectedStr &&
      currentStr !== incomingStr
    ) {
      return {
        ok: false,
        conflict: { field, currentValue: currentStr },
      };
    }
  }

  // When deadline changes, track the previous date and who changed it.
  // Also append a row to post_hrg_deadline_history for the full audit trail
  // (the `_prev` / `_changed_by` columns above only retain the immediately
  // previous value).
  // The driver returns a DATE as a Date object, which never equals the
  // incoming "YYYY-MM-DD", so compare the date text. [HSLD-13-ST51]
  const oldDeadline =
    oldValue instanceof Date ? ymdLocal(oldValue) : String(oldValue ?? "").slice(0, 10);
  // Nothing changed: no write and no "changed" log line. [HSLD-13-ST56]
  if (field === "post_hrg_deadline" && oldDeadline === String(value ?? "")) {
    return { ok: true };
  }
  if (field === "post_hrg_deadline") {
    let changedBy = "Unknown";
    try {
      const { requireAuth } = await import("@/lib/session");
      const session = await requireAuth();
      changedBy = session.user.name || session.user.email || "Unknown";
    } catch {
      /* fallback to Unknown */
    }
    // One locked statement, as cascadePhdField does, so two saves at the same
    // moment add one history row: the second waits and sees no change. [HSLD-13-ST56]
    const { rows: dl } = await db.query(
      `WITH old AS (
         SELECT post_hrg_deadline AS d FROM hearings WHERE id = $2 FOR UPDATE
       ),
       upd AS (
         UPDATE hearings h
            SET post_hrg_deadline = NULLIF($1, '')::date,
                post_hrg_deadline_prev = CASE
                  WHEN o.d IS DISTINCT FROM NULLIF($1, '')::date THEN o.d
                  ELSE h.post_hrg_deadline_prev END,
                post_hrg_deadline_changed_by = CASE
                  WHEN o.d IS DISTINCT FROM NULLIF($1, '')::date THEN $3
                  ELSE h.post_hrg_deadline_changed_by END
           FROM old o
          WHERE h.id = $2
         RETURNING h.id
       ),
       hist AS (
         INSERT INTO post_hrg_deadline_history (hearing_id, deadline, set_by)
         SELECT $2, NULLIF($1, '')::date, $3
          WHERE NULLIF($1, '') IS NOT NULL
            AND (SELECT d FROM old) IS DISTINCT FROM NULLIF($1, '')::date
            AND EXISTS (SELECT 1 FROM upd)
       )
       SELECT EXISTS (SELECT 1 FROM upd)
              AND (SELECT d FROM old) IS DISTINCT FROM NULLIF($1, '')::date AS changed`,
      [value ?? null, hearingId, changedBy],
    );
    if (!dl[0]?.changed) return { ok: true };
  } else if (CHECKBOX_STAMP_FIELDS.has(field)) {
    // Workflow checkbox — also stamp/clear the matching `_at` column so the
    // dashboard can show the completion date under the checkbox (mirrors
    // representative_docs). Ticked → NOW(); unticked → NULL.
    await db.query(
      `UPDATE hearings
          SET ${field} = $1,
              ${field}_at = CASE WHEN $1 THEN NOW() ELSE NULL END
        WHERE id = $2`,
      [value, hearingId],
    );
  } else if (field === "assigned_rep_id" && !value) {
    // Clear the assignment time too, as both bulk unassign paths do. [HSLD-13-ST57]
    await db.query(
      `UPDATE hearings SET assigned_rep_id = NULL, assignment_timestamp = NULL WHERE id = $1`,
      [hearingId],
    );
  } else if (field === "assigned_rep_id") {
    // A hand assign stamps the time as auto-assign does, so it counts in
    // "Assigned Today" and Rep Stats; re-saving the same rep keeps it. [HSLD-13-ST59]
    await db.query(
      `UPDATE hearings
          SET assignment_timestamp = CASE WHEN assigned_rep_id IS DISTINCT FROM $1::int
                                          THEN NOW() ELSE assignment_timestamp END,
              assigned_rep_id = $1::int
        WHERE id = $2`,
      [value, hearingId],
    );
  } else {
    // Perform the standard update
    await db.query(`UPDATE hearings SET ${field} = $1 WHERE id = $2`, [
      value,
      hearingId,
    ]);
  }

  // Sync decision status → representative_docs overall_status. Logic lives
  // in src/lib/rep-docs-decision-sync.ts so import paths share the same rules.
  if (field === "hearing_decision_status" && value !== oldValue) {
    const { syncRepDocsStatusForHearing } =
      await import("@/lib/rep-docs-decision-sync");
    await syncRepDocsStatusForHearing(
      hearingId,
      value === null || value === undefined ? null : String(value),
    );

    // Sync decision → every linked Post HRG Development row's PH Status.
    // The PHD cell is read-only in the UI — this is the only way the
    // post-hearing team sees the latest decision on their rows. Runs even
    // when the incoming value is NULL so clearing the decision on the
    // dashboard also clears PH Status on PHD (matches the user's pick).
    const syncRes = await db.query(
      `UPDATE post_hrg_development
          SET post_hearing_status = $1,
              updated_at = NOW()
        WHERE hearing_id = $2
        RETURNING id`,
      [value ?? null, hearingId],
    );
    if ((syncRes.rowCount ?? 0) > 0) {
      await logAction(
        "post_hrg_dev_phstatus_synced",
        `Synced PH Status on ${syncRes.rowCount} Post HRG record(s) for ${claimant}: '${oldValue ?? "(empty)"}' → '${value ?? "(empty)"}'`,
        hearingId,
      );
    }

    // Auto-close the PHD workflow when a terminal decision is reached.
    // Favorable / Unfavorable means the hearing's outcome is decided and
    // the post-HRG documentation phase is done — flip linked PHD rows'
    // status to 'Records Closed' so they drop out of the active grid and
    // into the Records Closed modal. Partially Favorable is intentionally
    // NOT included per the post-HRG team — those stay open for review.
    const TERMINAL_DECISIONS = new Set(["favorable", "unfavorable"]);
    const newVal = value ? String(value).toLowerCase().trim() : "";
    const oldVal = oldValue ? String(oldValue).toLowerCase().trim() : "";
    const isNewTerminal = TERMINAL_DECISIONS.has(newVal);
    const wasTerminal = TERMINAL_DECISIONS.has(oldVal);

    // Only act on the transition INTO a terminal decision. Skip rows that
    // are already at Completed / Records Closed so we don't undo a manual
    // status the team has already settled on.
    if (isNewTerminal && !wasTerminal) {
      const closeRes = await db.query(
        `UPDATE post_hrg_development
            SET status = 'Records Closed',
                updated_at = NOW()
          WHERE hearing_id = $1
            AND (status IS NULL
                 OR LOWER(status) NOT IN ('completed', 'records closed', 'cl is unable to provide', 'case moved - inc'))
          RETURNING id, record_type`,
        [hearingId],
      );
      if ((closeRes.rowCount ?? 0) > 0) {
        // Mirror back to hearings.post_hrg_dev_status so the dashboard's
        // "Post Hrg Dev" column reflects the auto-close. This matches the
        // mirror in updatePostHrgDevField (PHD status → hearings col,
        // scoped to MR record_type). Only fires if an MR PHD row was
        // among the closed ones.
        const closedMrRows = closeRes.rows.filter(
          (r: { record_type: string }) =>
            String(r.record_type ?? "") === "MR",
        );
        if (closedMrRows.length > 0) {
          try {
            await db.query(
              `UPDATE hearings SET post_hrg_dev_status = 'Records Closed' WHERE id = $1`,
              [hearingId],
            );
          } catch (e) {
            console.error(
              "Auto-close → hearings.post_hrg_dev_status mirror failed",
              e,
            );
          }
        }

        await logAction(
          "post_hrg_dev_status_synced",
          `Auto-closed ${closeRes.rowCount} Post HRG record(s) for ${claimant} after decision set to '${value}'`,
          hearingId,
        );
      }
    }
  }

  // Keep rep-docs "Assigned To" in sync with the dashboard "Docs Assigned"
  // column (both draw from the same rep_docs_assignees list) so admins don't
  // have to update both pages. Ensures the rep_docs row exists first (same
  // >= 2026-03-01 cutoff as ensureRowsForHearings) and clears any prior
  // acknowledgement so the new assignee must re-ack — matching how rep-docs'
  // own assigned_to edit behaves.
  if (field === "rep_docs_assigned_to" && value !== oldValue) {
    await db.query(
      `INSERT INTO representative_docs (hearing_id)
       SELECT id FROM hearings
       WHERE id = $1 AND hearing_date IS NOT NULL
         AND hearing_date >= DATE '2026-03-01'
       ON CONFLICT (hearing_id) DO NOTHING`,
      [hearingId],
    );
    await db.query(
      `UPDATE representative_docs
          SET assigned_to = $1,
              rep_docs_acknowledged_at = NULL,
              rep_docs_acknowledged_by = NULL,
              updated_at = NOW()
        WHERE hearing_id = $2`,
      [value ?? null, hearingId],
    );
  }

  // Keep the linked MR Post HRG Development row's STATUS in sync with the
  // dashboard "Post Hrg Dev" column (bidirectional — the PHD side mirrors
  // back in updatePostHrgDevField). Scoped to record_type = 'MR', the
  // canonical hearing-linked PHD row (same link as the Details →
  // Requirements mirror). Best-effort: the hearings UPDATE already
  // committed, so a sync failure must not roll back the dashboard edit.
  if (field === "post_hrg_dev_status" && value !== oldValue) {
    try {
      const syncRes = await db.query(
        `UPDATE post_hrg_development
            SET status = $1,
                updated_at = NOW()
          WHERE hearing_id = $2 AND record_type = 'MR'
          RETURNING id`,
        [value ?? null, hearingId],
      );
      if ((syncRes.rowCount ?? 0) > 0) {
        await logAction(
          "post_hrg_dev_status_synced",
          `Synced Post Hrg Dev status on ${syncRes.rowCount} MR record(s) for ${claimant}: '${oldValue ?? "(empty)"}' → '${value ?? "(empty)"}'`,
          hearingId,
        );
      }
    } catch (e) {
      console.error("post_hrg_dev_status → PHD status sync failed", e);
    }
  }

  // ── Computed fields — skip activity log (they're side effects of other fields) ──
  const SILENT_FIELDS = ["converted_time_est"];
  if (SILENT_FIELDS.includes(field)) return { ok: true };

  // Resolve display values for ID fields
  const fieldLabel =
    FIELD_LABELS[field] ||
    field.replace(/_/g, " ").replace(/\b\w/g, (l) => l.toUpperCase());

  const resolveValue = async (f: string, v: unknown): Promise<string> => {
    if (v === null || v === undefined || v === "") return "(empty)";
    if (f === "assigned_rep_id") {
      const { rows } = await db.query(
        "SELECT name FROM representatives WHERE id = $1",
        [v],
      );
      return rows[0]?.name || String(v);
    }
    if (f === "mr_team_id") {
      const { rows } = await db.query(
        "SELECT team_name FROM mr_teams WHERE id = $1",
        [v],
      );
      return rows[0]?.team_name || String(v);
    }
    if (f === "rep_docs_assigned_to") {
      return String(v);
    }
    // Post HRG notes — show count instead of raw JSON
    if (f === "post_hrg_notes") {
      try {
        const parsed = JSON.parse(String(v));
        return Array.isArray(parsed)
          ? `${parsed.length} note${parsed.length !== 1 ? "s" : ""}`
          : String(v);
      } catch {
        return String(v);
      }
    }
    // Boolean fields
    if (isHearingCheckboxField(f)) {
      return v ? "checked" : "unchecked";
    }
    return String(v);
  };

  // Log with specific action name and detailed description
  if (field === "assigned_rep_id" && value) {
    const newName = await resolveValue(field, value);
    const oldName = oldValue ? await resolveValue(field, oldValue) : "(empty)";
    await logAction(
      "rep_assigned",
      `Assigned ${newName} to: ${claimant}${oldValue ? ` (was: ${oldName})` : ""}`,
      hearingId,
    );
  } else if (field === "assigned_rep_id" && !value) {
    const oldName = oldValue ? await resolveValue(field, oldValue) : "unknown";
    await logAction(
      "rep_unassigned",
      `Unassigned ${oldName} from: ${claimant}`,
      hearingId,
    );
  } else if (field === "assignment_status") {
    await logAction(
      "status_assigned",
      `Set ${fieldLabel} to '${value || "cleared"}' for: ${claimant}`,
      hearingId,
    );
  } else {
    const oldDisplay = await resolveValue(field, oldValue);
    const newDisplay = await resolveValue(field, value);
    await logAction(
      "field_updated",
      `${fieldLabel}: '${oldDisplay}' → '${newDisplay}' for: ${claimant}`,
      hearingId,
    );
  }

  return { ok: true };
}

// ── Add a post HRG note (server-side read-modify-write to avoid race conditions) ──
export async function addDashboardPostHrgNote(
  hearingId: number,
  noteText: string,
  userName: string,
) {
  userName = (await requireHearingAccess(hearingId)).user.name || "Unknown";
  const { requireFieldAccess } = await import("@/lib/field-access");
  await requireFieldAccess("dashboard", "post_hrg_notes");
  const { rows } = await db.query(
    "SELECT post_hrg_notes, claimant FROM hearings WHERE id = $1",
    [hearingId],
  );
  if (!rows[0]) return { success: false, error: "Hearing not found" };

  const notes = parseStoredNotes(rows[0].post_hrg_notes);

  const newNote = {
    user: userName,
    date: new Date().toISOString(),
    note: noteText,
  };
  notes.unshift(newNote);

  await db.query("UPDATE hearings SET post_hrg_notes = $1 WHERE id = $2", [
    JSON.stringify(notes),
    hearingId,
  ]);

  const { logAction } = await import("@/lib/activity-log");
  await logAction(
    "post_hrg_note_added",
    `Added Post HRG note for: ${rows[0].claimant}`,
    hearingId,
  );

  return { success: true };
}

// ── Edit a post HRG note by index (server-side read-modify-write).
// Only the original author can edit. Previous text is preserved in an
// `edits` array on the note so the audit trail stays intact.
export async function editDashboardPostHrgNote(
  hearingId: number,
  noteIndex: number,
  newText: string,
  userName: string,
) {
  userName = (await requireHearingAccess(hearingId)).user.name || "Unknown";
  const { requireFieldAccess } = await import("@/lib/field-access");
  await requireFieldAccess("dashboard", "post_hrg_notes");
  const trimmed = newText.trim();
  if (!trimmed) {
    return {
      success: false,
      error: "Note cannot be empty",
      updatedNotes: null,
    };
  }

  const { rows } = await db.query(
    "SELECT post_hrg_notes, claimant FROM hearings WHERE id = $1",
    [hearingId],
  );
  if (!rows[0])
    return { success: false, error: "Hearing not found", updatedNotes: null };

  type EditEntry = { at: string; prev: string };
  type Note = {
    user: string;
    date: string;
    note: string;
    edits?: EditEntry[];
  };

  const notes = parseStoredNotes(rows[0].post_hrg_notes) as Note[];

  if (noteIndex < 0 || noteIndex >= notes.length) {
    return {
      success: false,
      error: "Invalid note index",
      updatedNotes: JSON.stringify(notes),
    };
  }

  const target = notes[noteIndex];

  // Author-only gate. Trim/case-insensitive so trailing whitespace doesn't
  // lock the author out.
  if (
    (target.user || "").trim().toLowerCase() !== userName.trim().toLowerCase()
  ) {
    return {
      success: false,
      error: "Only the original author can edit this note",
      updatedNotes: JSON.stringify(notes),
    };
  }

  // No-op if text unchanged — avoid bumping the audit trail for no reason.
  if (target.note === trimmed) {
    return { success: true, updatedNotes: JSON.stringify(notes) };
  }

  const newEdit: EditEntry = {
    at: new Date().toISOString(),
    prev: target.note,
  };
  notes[noteIndex] = {
    ...target,
    note: trimmed,
    edits: [...(target.edits ?? []), newEdit],
  };

  const updatedNotes = JSON.stringify(notes);
  await db.query("UPDATE hearings SET post_hrg_notes = $1 WHERE id = $2", [
    updatedNotes,
    hearingId,
  ]);

  const { logAction } = await import("@/lib/activity-log");
  await logAction(
    "post_hrg_note_edited",
    `Edited Post HRG note for: ${rows[0].claimant}`,
    hearingId,
  );

  return { success: true, updatedNotes };
}

// ── Delete a post HRG note by index (server-side read-modify-write) ──
export async function deleteDashboardPostHrgNote(
  hearingId: number,
  noteIndex: number,
  expected?: { date: string; note: string },
) {
  await requireHearingAccess(hearingId);
  const { requireFieldAccess } = await import("@/lib/field-access");
  await requireFieldAccess("dashboard", "post_hrg_notes");
  const { rows } = await db.query(
    "SELECT post_hrg_notes, claimant FROM hearings WHERE id = $1",
    [hearingId],
  );
  if (!rows[0])
    return { success: false, error: "Hearing not found", updatedNotes: null };

  const notes = parseStoredNotes(rows[0].post_hrg_notes);

  if (noteIndex < 0 || noteIndex >= notes.length) {
    return {
      success: false,
      error: "Invalid note index",
      updatedNotes: JSON.stringify(notes),
    };
  }
  // The list may have changed since the caller loaded it; never delete a
  // different note than the one the user clicked.
  if (expected && !sameNote(notes[noteIndex], expected)) {
    return {
      success: false,
      error: "This note changed since you opened it. Refresh and try again.",
      updatedNotes: JSON.stringify(notes),
    };
  }

  notes.splice(noteIndex, 1);
  const updatedNotes = notes.length > 0 ? JSON.stringify(notes) : null;

  await db.query("UPDATE hearings SET post_hrg_notes = $1 WHERE id = $2", [
    updatedNotes,
    hearingId,
  ]);

  const { logAction } = await import("@/lib/activity-log");
  await logAction(
    "post_hrg_note_deleted",
    `Deleted Post HRG note for: ${rows[0].claimant}`,
    hearingId,
  );

  return { success: true, updatedNotes };
}

export async function deleteHearing(hearingId: number) {
  // Server-side gate — deleting a hearing requires the bulk_delete capability
  // (role default OR explicit override). Covers both the single-row delete
  // and the bulk-delete loop, which both route through this function. Without
  // this, DELETE ran with no authorization at all.
  {
    const { requireFieldAccess } = await import("@/lib/field-access");
    await requireFieldAccess("dashboard", "bulk_delete");
  }
  const { logAction, getClaimantName } = await import("@/lib/activity-log");
  const claimant = await getClaimantName(hearingId);
  await db.query("DELETE FROM hearings WHERE id = $1", [hearingId]);
  // The delete is done; a failed log line must not report it as failed.
  await logAction("hearing_deleted", `Deleted hearing: ${claimant}`, hearingId).catch(
    (e) => console.error("[deleteHearing] activity log failed", e),
  );
}

export async function autoAssignSingle(hearingId: number) {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  const { assignSingleHearing } = await import("@/lib/auto-assign");
  const { logAction, getClaimantName } = await import("@/lib/activity-log");
  const { rows } = await db.query(
    "SELECT id FROM representatives WHERE is_active = true",
  );
  const repIds = rows.map((r) => r.id as number);
  const result = await assignSingleHearing(hearingId, repIds, "priority");
  const claimant = await getClaimantName(hearingId);
  if (result.success) {
    await logAction(
      "rep_auto_assigned",
      `Auto-assigned ${result.rep_name} to: ${claimant}`,
      hearingId,
    );
  }
  return result;
}

// ── Add Hearing ──
export async function addHearing(form: {
  claimant: string;
  ssn_last_4: string;
  claim_type: string;
  hearing_date: string;
  hearing_time: string;
  time_zone: string;
  alj: string;
  city: string;
  state: string;
  claimant_location: string;
  representative_location: string;
  medical_expert: string;
  vocational_expert: string;
  status_date: string;
  entered_hearing_level_date: string;
  download_type: string;
  manner_of_appearance: string;
}) {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  const converted = convertToEST(form.hearing_time, form.time_zone, form.hearing_date);

  const { rows } = await db.query(
    `INSERT INTO hearings (
      claimant, ssn_last_4, claim_type,
      hearing_date, hearing_time, time_zone, converted_time_est,
      alj, city, state,
      claimant_location, representative_location,
      medical_expert, vocational_expert,
      status_date, entered_hearing_level_date, download_type,
      manner_of_appearance
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
      NULLIF($15, '')::date, NULLIF($16, '')::date, NULLIF($17, ''), NULLIF($18, '')
    ) RETURNING id`,
    [
      form.claimant,
      form.ssn_last_4 || null,
      form.claim_type || null,
      form.hearing_date,
      form.hearing_time,
      form.time_zone,
      converted,
      form.alj || null,
      form.city || null,
      form.state || null,
      form.claimant_location || null,
      form.representative_location || null,
      form.medical_expert || null,
      form.vocational_expert || null,
      form.status_date,
      form.entered_hearing_level_date,
      form.download_type,
      form.manner_of_appearance,
    ],
  );

  const { logAction } = await import("@/lib/activity-log");
  await logAction(
    "hearing_created",
    `${form.claimant} added (${form.hearing_date})`,
    rows[0].id as number,
  );

  return rows[0].id as number;
}

// ── Email All — trigger n8n webhook for each assigned rep ──
export async function emailAllReps(monthFilter: string) {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  // Active reps only, the same set getEmailPreviewStats counts. [HSLD-13-ST25]
  let where = "h.assigned_rep_id IS NOT NULL AND r.is_active = true";
  const params: string[] = [];

  if (monthFilter === "future") {
    where += ` AND h.hearing_date >= ${SQL_TODAY_NY}`;
  } else if (monthFilter !== "all" && monthFilter) {
    where += " AND to_char(h.hearing_date, 'YYYY-MM') = $1";
    params.push(monthFilter);
  }

  const { rows } = await db.query(
    `SELECT DISTINCT r.id, r.name, r.email, COUNT(h.id)::int AS hearing_count
     FROM hearings h
     JOIN representatives r ON r.id = h.assigned_rep_id
     WHERE ${where}
     GROUP BY r.id, r.name, r.email
     ORDER BY r.name`,
    params,
  );

  // Minimal-alert format: Zero PHI in payload or email body.
  // Email says "You have X hearing assignments. Log in to review."
  // HIPAA-safe for external advocate email addresses.
  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET;
  let emailsSent = 0;
  let emailsFailed = 0;

  if (webhookUrl) {
    for (const rep of rows) {
      if (!rep.email) {
        emailsFailed++;
        continue;
      }
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (webhookSecret) headers["X-Webhook-Secret"] = webhookSecret;

        const response = await fetch(webhookUrl, {
          method: "POST",
          headers,
          body: JSON.stringify({
            email_type: "hearing_alert_minimal",
            to_email: rep.email,
            to_name: rep.name,
            hearing_count: rep.hearing_count,
            month_filter: monthFilter,
            dashboard_url:
              process.env.NEXT_PUBLIC_APP_URL ||
              "https://hearings.hogansmith.com",
            source: "hsl_hearing_system",
            sent_at: new Date().toISOString(),
          }),
        });
        if (response.ok) emailsSent++;
        else emailsFailed++;
      } catch {
        emailsFailed++;
      }
    }
  }

  const { logAction } = await import("@/lib/activity-log");
  await logAction(
    "bulk_email",
    `Batch email sent to ${emailsSent} reps (${monthFilter})`,
  );

  return { reps: rows, count: rows.length, emailsSent, emailsFailed };
}

// [HSLD-13-ST18] The Auto Assign window assigns in chunks, then emails each rep
// its count once from the breakdown it built.
export async function sendAutoAssignEmails(
  breakdown: { name: string; rep_type: string; count: number }[],
) {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  const { sendAssignmentNotifications } = await import("@/lib/auto-assign");
  return sendAssignmentNotifications(breakdown);
}

// ── Get unassigned hearing IDs for chunked processing ──
export async function getUnassignedHearingIds(
  monthFilter: string,
  excludeRescheduled: boolean,
) {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  let where =
    "assigned_rep_id IS NULL AND (assignment_status IS NULL OR assignment_status = '')";
  const params: unknown[] = [];
  let paramIdx = 1;

  if (monthFilter === "future") {
    where += ` AND hearing_date >= ${SQL_TODAY_NY}`;
  } else if (monthFilter !== "all" && monthFilter) {
    // Use date range instead of to_char to avoid any timezone issues
    const [yr, mo] = monthFilter.split("-").map(Number);
    const firstDay = `${monthFilter}-01`;
    const lastDay = `${yr}-${String(mo).padStart(2, "0")}-${String(new Date(yr, mo, 0).getDate()).padStart(2, "0")}`;
    where += ` AND hearing_date >= $${paramIdx}::date AND hearing_date <= $${paramIdx + 1}::date`;
    params.push(firstDay, lastDay);
    paramIdx += 2;
  }
  if (excludeRescheduled) {
    where += " AND claimant NOT LIKE '%(Rescheduled%'";
  }

  const { rows } = await db.query(
    `SELECT id FROM hearings WHERE ${where} ORDER BY hearing_date ASC, converted_time_est ASC`,
    params,
  );
  return rows.map((r) => r.id as number);
}

// ── Auto-assign a chunk of hearings (for progress reporting) ──
export async function autoAssignChunk(
  hearingIds: number[],
  selectedRepIds: number[],
  distributionMode: "priority" | "balanced" | "workload",
) {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  const { assignSingleHearing } = await import("@/lib/auto-assign");

  // Fetch claimant names for this chunk
  const { rows: hearingRows } = await db.query(
    "SELECT id, claimant FROM hearings WHERE id = ANY($1)",
    [hearingIds],
  );
  const nameMap = new Map(
    hearingRows.map((r) => [r.id as number, r.claimant as string]),
  );

  const results: {
    hearingId: number;
    claimant: string;
    success: boolean;
    repName?: string;
    repType?: string;
    reason?: string;
  }[] = [];

  for (const id of hearingIds) {
    const res = await assignSingleHearing(id, selectedRepIds, distributionMode);
    results.push({
      hearingId: id,
      claimant: nameMap.get(id) || `#${id}`,
      success: res.success,
      repName: res.rep_name ?? undefined,
      repType: res.rep_type ?? undefined,
      reason: res.success ? undefined : (res.message ?? "Unknown"),
    });
  }

  return results;
}

// ── Unassign All ──
// [HSLD-13-ST48] Unassign many hearings in one statement, with one
// rep_unassigned entry per hearing (the per-hearing history a single
// updateHearing call writes). Callers check access first.
async function unassignHearingsLogged(hearingIds: number[]): Promise<number> {
  if (hearingIds.length === 0) return 0;
  const { requireAuth } = await import("@/lib/session");
  const session = await requireAuth();
  const { rows } = await db.query(
    `WITH old AS (
       SELECT h.id, h.claimant, r.name AS rep
         FROM hearings h
         LEFT JOIN representatives r ON r.id = h.assigned_rep_id
        WHERE h.id = ANY($1) AND h.assigned_rep_id IS NOT NULL
        FOR UPDATE OF h
     ),
     upd AS (
       UPDATE hearings h SET assigned_rep_id = NULL, assignment_timestamp = NULL
         FROM old WHERE h.id = old.id
       RETURNING h.id
     )
     INSERT INTO activity_log (user_id, action, description, hearing_id)
     SELECT $2, 'rep_unassigned',
            'Unassigned ' || COALESCE(old.rep, 'unknown') || ' from: ' || COALESCE(old.claimant, ''),
            old.id
       FROM old JOIN upd ON upd.id = old.id
     RETURNING hearing_id`,
    [hearingIds, Number(session.user.id) || null],
  );
  return rows.length;
}

/** The Unassign All window: unassigns the hearings it lists and checked. */
export async function unassignAll(options: {
  monthFilter: string;
  repTypeFilter: string;
  assignDateFilter?: string;
  customAssignDate?: string;
  hearingIds?: number[];
}) {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  // The window always sends the checked ids; an empty list unassigns nothing
  // (the old filter-only branch was never reached). [HSLD-13-ST48]
  return { unassigned: await unassignHearingsLogged(options.hearingIds ?? []) };
}

/** The dashboard bulk bar's Unassign: one statement instead of one call per row. [HSLD-13-ST48] */
export async function bulkUnassignHearings(hearingIds: number[]) {
  const { requireFieldAccess } = await import("@/lib/field-access");
  await requireFieldAccess("dashboard", "bulk_unassign");
  await requireFieldAccess("dashboard", "assigned_rep_id"); // the old per-row path checked this too
  return { unassigned: await unassignHearingsLogged(hearingIds) };
}

// ── Get counts for modal previews ──
export async function getUnassignedCount(
  monthFilter: string,
  excludeRescheduled = true,
) {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  let where =
    "assigned_rep_id IS NULL AND (assignment_status IS NULL OR assignment_status = '')";
  const params: string[] = [];
  let paramIdx = 1;

  if (monthFilter === "future") {
    where += ` AND hearing_date >= ${SQL_TODAY_NY}`;
  } else if (monthFilter !== "all" && monthFilter) {
    const [yr, mo] = monthFilter.split("-").map(Number);
    const firstDay = `${monthFilter}-01`;
    const lastDay = `${yr}-${String(mo).padStart(2, "0")}-${String(new Date(yr, mo, 0).getDate()).padStart(2, "0")}`;
    where += ` AND hearing_date >= $${paramIdx}::date AND hearing_date <= $${paramIdx + 1}::date`;
    params.push(firstDay, lastDay);
    paramIdx += 2;
  }

  if (excludeRescheduled) {
    where += " AND claimant NOT LIKE '%(Rescheduled%'";
  }

  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS count FROM hearings WHERE ${where}`,
    params,
  );
  return rows[0].count as number;
}

export interface UnassignPreviewRow {
  id: number;
  claimant: string;
  hearing_date: string;
  converted_time_est: string | null;
  rep_name: string | null;
  rep_type: string | null;
}

export async function getUnassignPreview(options: {
  monthFilter: string;
  assignDateFilter: string;
  customAssignDate: string;
  repTypeFilter: string;
}): Promise<UnassignPreviewRow[]> {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  let where = "h.assigned_rep_id IS NOT NULL";
  const params: unknown[] = [];
  let paramIdx = 1;

  if (options.monthFilter === "future") {
    where += ` AND h.hearing_date >= ${SQL_TODAY_NY}`;
  } else if (options.monthFilter && options.monthFilter !== "all") {
    where += ` AND to_char(h.hearing_date, 'YYYY-MM') = $${paramIdx}`;
    params.push(options.monthFilter);
    paramIdx++;
  }

  if (options.assignDateFilter) {
    switch (options.assignDateFilter) {
      case "today":
        where += ` AND (h.assignment_timestamp AT TIME ZONE 'America/New_York')::date = ${SQL_TODAY_NY}`;
        break;
      case "yesterday":
        where +=
          ` AND (h.assignment_timestamp AT TIME ZONE 'America/New_York')::date = ${SQL_TODAY_NY} - INTERVAL '1 day'`;
        break;
      case "last_7_days":
        where +=
          ` AND (h.assignment_timestamp AT TIME ZONE 'America/New_York')::date >= ${SQL_TODAY_NY} - INTERVAL '7 days'`;
        break;
      case "custom":
        if (options.customAssignDate) {
          where += ` AND (h.assignment_timestamp AT TIME ZONE 'America/New_York')::date = $${paramIdx}`;
          params.push(options.customAssignDate);
          paramIdx++;
        }
        break;
    }
  }

  if (options.repTypeFilter) {
    where += ` AND r.rep_type = $${paramIdx}`;
    params.push(options.repTypeFilter);
  }

  const { rows } = await db.query(
    `SELECT h.id, h.claimant, h.hearing_date::text, h.converted_time_est::text,
            r.name AS rep_name, r.rep_type
     FROM hearings h
     JOIN representatives r ON r.id = h.assigned_rep_id
     WHERE ${where}
     ORDER BY h.hearing_date ASC, h.converted_time_est ASC
     LIMIT 500`,
    params,
  );

  return rows as UnassignPreviewRow[];
}

// ── Email All Preview Stats ──
export async function getEmailPreviewStats(monthFilter: string) {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  let where = "h.assigned_rep_id IS NOT NULL AND r.is_active = true";
  const params: string[] = [];

  if (monthFilter === "future") {
    where += ` AND h.hearing_date >= ${SQL_TODAY_NY}`;
  } else if (monthFilter !== "all" && monthFilter) {
    where += " AND to_char(h.hearing_date, 'YYYY-MM') = $1";
    params.push(monthFilter);
  }

  const { rows } = await db.query(
    `SELECT
       COUNT(*)::int AS total_hearings,
       COUNT(DISTINCT h.assigned_rep_id)::int AS unique_reps,
       COUNT(DISTINCT CASE WHEN r.email IS NOT NULL AND r.email != '' THEN h.id END)::int AS with_email
     FROM hearings h
     INNER JOIN representatives r ON h.assigned_rep_id = r.id
     WHERE ${where}`,
    params,
  );

  return rows[0] as {
    total_hearings: number;
    unique_reps: number;
    with_email: number;
  };
}

// ── Activity Log ──
export interface ActivityLogEntry {
  id: number;
  action: string;
  description: string;
  user_name: string | null;
  created_at: string;
  ip_address: string | null;
  acknowledged?: boolean;
}

export async function fetchActivityLog(params: {
  page: number;
  pageSize: number;
  category?: string;
  dateRange?: string;
  dateFrom?: string;
  dateTo?: string;
  userId?: string;
  excludeSystemAdmin?: boolean;
  scopedActions?: string[];
  ackScope?: "rep_docs";
}): Promise<{
  entries: ActivityLogEntry[];
  total: number;
  users: { id: number; name: string }[];
}> {
  const allowedActions = await requireActivityLogAccess();
  const conditions: string[] = [];
  const values: unknown[] = [];
  let idx = 1;
  if (allowedActions) {
    conditions.push(`a.action = ANY($${idx})`);
    values.push(allowedActions);
    idx++;
  }

  // Resolve current user id for per-user ack joins (only if ackScope is set)
  let currentUserId: number | null = null;
  if (params.ackScope) {
    const { getSession } = await import("@/lib/session");
    const sess = await getSession();
    currentUserId = sess?.user?.id ? Number(sess.user.id) : null;
  }

  // Scoped actions override category filter — restricts results to a fixed set of actions
  if (params.scopedActions && params.scopedActions.length > 0) {
    conditions.push(`a.action = ANY($${idx})`);
    values.push(params.scopedActions);
    idx++;
  } else if (params.category && params.category !== "all") {
    const catMap: Record<string, string[]> = {
      assignments: [
        "rep_assigned",
        "rep_unassigned",
        "rep_auto_assigned",
        "batch_auto_assign",
        "bulk_unassign",
        "status_assigned",
      ],
      emails: ["email_sent", "email_failed", "bulk_email"],
      fields: [
        "field_updated",
        "post_hrg_note_added",
        "post_hrg_deadline_updated",
        "post_hrg_note_deleted",
        "post_hrg_dev_created",
        "post_hrg_dev_auto_created",
        "post_hrg_dev_deleted",
        "post_hrg_dev_import",
        "post_hrg_dev_phstatus_synced",
        "rep_docs_field_updated",
        "rep_docs_imported",
      ],
      // Dedicated bucket for "user marked NEW row as seen" events
      acknowledged: ["post_hrg_dev_acknowledged"],
      hearings: [
        "hearing_updated",
        "hearing_created",
        "hearing_deleted",
        "bulk_delete",
      ],
      schedule: ["schedule_updated", "schedule_lock_override"],
      reps: ["rep_created", "rep_updated", "rep_deleted", "token_revoked"],
      logins: ["user_login", "user_logout"],
      archived: [
        "archive_chronicles",
        "unarchive_chronicles",
        "hearing_archived",
        "hearing_unarchived",
      ],
      users: [
        "user_created",
        "user_updated",
        "user_deleted",
        "user_deactivated",
        "user_activated",
        "password_reset",
        "bulk_create_users",
        "welcome_email_sent",
        "video_tutorial_sent",
      ],
    };
    const actions = catMap[params.category];
    if (actions) {
      conditions.push(`a.action = ANY($${idx})`);
      values.push(actions);
      idx++;
    }
  }

  // Date filter
  if (params.dateRange === "today") {
    conditions.push(`a.created_at >= ${sqlStartNY("day")}`);
  } else if (params.dateRange === "this_week") {
    conditions.push(`a.created_at >= ${sqlStartNY("week")}`);
  } else if (params.dateRange === "this_month") {
    conditions.push(`a.created_at >= ${sqlStartNY("month")}`);
  } else if (params.dateRange === "custom" && params.dateFrom) {
    conditions.push(`a.created_at >= ${sqlDateNY(idx)}`);
    values.push(params.dateFrom);
    idx++;
    if (params.dateTo) {
      conditions.push(`a.created_at <= ${sqlDateNY(idx, "+ 1")}`);
      values.push(params.dateTo);
      idx++;
    }
  }

  // User filter
  if (params.userId) {
    conditions.push(`a.user_id = $${idx}`);
    values.push(parseInt(params.userId));
    idx++;
  }

  // Optionally hide system_admin (user id=1) activities — matches PHP dashboard
  if (params.excludeSystemAdmin) {
    conditions.push(
      `(a.user_id IS NULL OR a.user_id NOT IN (SELECT id FROM users WHERE role = 'system_admin' OR email = 'admin@hogansmith.com'))`,
    );
  }

  const where =
    conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";

  // Build ack join + select fragments (only when ackScope is set)
  const ackSelect =
    params.ackScope === "rep_docs"
      ? ", (ack.user_id IS NOT NULL) AS acknowledged"
      : "";
  const ackJoin =
    params.ackScope === "rep_docs"
      ? `LEFT JOIN rep_docs_change_ack ack ON ack.activity_id = a.id AND ack.user_id = $${idx + 2}`
      : "";
  // Page values come from the browser: whole numbers in range. [HSLD-03-PR25]
  const pageSize = pageInt(params.pageSize, 50, 5000);
  const offset = (pageInt(params.page, 1, 1_000_000) - 1) * pageSize;
  const dataValues =
    params.ackScope === "rep_docs"
      ? [...values, pageSize, offset, currentUserId]
      : [...values, pageSize, offset];

  const [countRes, dataRes, usersRes] = await Promise.all([
    db.query(
      `SELECT COUNT(*)::int AS count FROM activity_log a ${where}`,
      values,
    ),
    db.query(
      `
      SELECT a.id, a.action,
             -- Case-insensitive: matches both "Hearing #N" and "hearing #N"
             -- so historical lowercase entries (from earlier medical-records
             -- writes) also get the claimant-name substitution.
             CASE
               WHEN a.description ~* 'hearing #[0-9]+' THEN
                 regexp_replace(a.description, 'hearing #([0-9]+)', COALESCE((
                   SELECT h.claimant FROM hearings h WHERE h.id = (regexp_match(a.description, 'hearing #([0-9]+)', 'i'))[1]::int
                 ), 'Unknown'), 'i')
               ELSE a.description
             END AS description,
             u.full_name AS user_name,
             a.created_at::text, a.ip_address${ackSelect}
      FROM activity_log a
      LEFT JOIN users u ON u.id = a.user_id
      ${ackJoin}
      ${where}
      ORDER BY a.created_at DESC
      LIMIT $${idx} OFFSET $${idx + 1}
    `,
      dataValues,
    ),
    db.query(
      "SELECT id, full_name AS name FROM users WHERE is_active = true AND id != 1 ORDER BY full_name",
    ),
  ]);

  return {
    entries: dataRes.rows as ActivityLogEntry[],
    total: countRes.rows[0].count as number,
    users: usersRes.rows as { id: number; name: string }[],
  };
}

// ── Rep Stats ──
export interface RepStatRow {
  id: number;
  name: string;
  rep_type: string;
  assigned_count: number;
}

export async function fetchRepStats(params: {
  dateRange?: string;
  dateFrom?: string;
  dateTo?: string;
}): Promise<{
  stats: RepStatRow[];
  totals: {
    total: number;
    internal: number;
    external: number;
    repCount: number;
  };
}> {
  await requireDashboardRule("canSeeRepStats", "view rep stats");
  let dateCondition = "";
  const values: unknown[] = [];

  if (params.dateRange === "today") {
    dateCondition = `AND h.assignment_timestamp >= ${sqlStartNY("day")}`;
  } else if (params.dateRange === "this_week") {
    dateCondition =
      `AND h.assignment_timestamp >= ${sqlStartNY("week")}`;
  } else if (params.dateRange === "this_month") {
    dateCondition =
      `AND h.assignment_timestamp >= ${sqlStartNY("month")}`;
  } else if (params.dateRange === "custom" && params.dateFrom) {
    dateCondition = `AND h.assignment_timestamp >= ${sqlDateNY(1)}`;
    values.push(params.dateFrom);
    if (params.dateTo) {
      dateCondition += ` AND h.assignment_timestamp <= ${sqlDateNY(2, "+ 1")}`;
      values.push(params.dateTo);
    }
  }

  const { rows } = await db.query(
    `
    SELECT r.id, r.name, r.rep_type,
           COUNT(h.id)::int AS assigned_count
    FROM representatives r
    LEFT JOIN hearings h ON h.assigned_rep_id = r.id ${dateCondition}
    WHERE r.is_active = true
    GROUP BY r.id, r.name, r.rep_type
    ORDER BY assigned_count DESC, r.name
  `,
    values,
  );

  const stats = rows as RepStatRow[];
  const total = stats.reduce((s, r) => s + r.assigned_count, 0);
  const internal = stats
    .filter(
      (r) => r.rep_type === "internal_advocates" || r.rep_type === "in-house",
    )
    .reduce((s, r) => s + r.assigned_count, 0);
  const external = stats
    .filter(
      (r) => r.rep_type === "external_advocates" || r.rep_type === "contract",
    )
    .reduce((s, r) => s + r.assigned_count, 0);

  return {
    stats,
    totals: {
      total,
      internal,
      external,
      repCount: stats.filter((r) => r.assigned_count > 0).length,
    },
  };
}

// ── Bulk auto-assign selected hearing IDs ──
export async function bulkAutoAssignSelected(
  hearingIds: number[],
  distributionMode: "priority" | "balanced" | "workload" = "priority",
) {
  // Server-side gate — caller must have the bulk_auto_assign capability
  // (role default OR explicit override from the Access Overrides modal).
  // Throws on denial; the client surfaces it as a failed action.
  {
    const { requireFieldAccess } = await import("@/lib/field-access");
    await requireFieldAccess("dashboard", "bulk_auto_assign");
  }
  const { assignSingleHearing } = await import("@/lib/auto-assign");
  const { logAction } = await import("@/lib/activity-log");
  const { rows: repRows } = await db.query(
    "SELECT id FROM representatives WHERE is_active = true",
  );
  const repIds = repRows.map((r) => r.id as number);

  let assigned = 0;
  let failed = 0;
  for (const id of hearingIds) {
    const res = await assignSingleHearing(id, repIds, distributionMode);
    if (res.success) assigned++;
    else failed++;
  }

  await logAction(
    "batch_auto_assign",
    `Bulk auto-assigned ${assigned} of ${hearingIds.length} selected hearings`,
  );
  return { assigned, failed, total: hearingIds.length };
}

// ── Bulk email selected hearing reps ──
export async function bulkEmailSelected(hearingIds: number[]) {
  {
    const { requireFieldAccess } = await import("@/lib/field-access");
    await requireFieldAccess("dashboard", "bulk_email_selected");
  }
  const { logAction } = await import("@/lib/activity-log");
  // Get distinct reps for the selected hearings
  const { rows } = await db.query(
    `SELECT DISTINCT r.id, r.name, r.email, COUNT(h.id)::int AS hearing_count
     FROM hearings h
     JOIN representatives r ON r.id = h.assigned_rep_id
     WHERE h.id = ANY($1) AND h.assigned_rep_id IS NOT NULL AND r.is_active = true
     GROUP BY r.id, r.name, r.email
     ORDER BY r.name`,
    [hearingIds],
  );

  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET;
  let emailsSent = 0;
  let emailsFailed = 0;

  if (webhookUrl) {
    for (const rep of rows) {
      if (!rep.email) {
        emailsFailed++;
        continue;
      }
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (webhookSecret) headers["X-Webhook-Secret"] = webhookSecret;
        const response = await fetch(webhookUrl, {
          method: "POST",
          headers,
          body: JSON.stringify({
            email_type: "hearing_alert_minimal",
            to_email: rep.email,
            to_name: rep.name,
            hearing_count: rep.hearing_count,
            month_filter: "selected",
            dashboard_url:
              process.env.NEXT_PUBLIC_APP_URL ||
              "https://hearings.hogansmith.com",
            source: "hsl_hearing_system",
            sent_at: new Date().toISOString(),
          }),
        });
        if (response.ok) emailsSent++;
        else emailsFailed++;
      } catch {
        emailsFailed++;
      }
    }
  }

  await logAction(
    "bulk_email",
    `Bulk email sent to ${emailsSent} reps for ${hearingIds.length} selected hearings`,
  );
  return {
    reps: rows.length,
    emailsSent,
    emailsFailed,
    skippedNoRep:
      hearingIds.length - rows.reduce((s, r) => s + r.hearing_count, 0),
  };
}

// ── CSV Compare: fetch all hearings for client-side comparison ──
export async function fetchAllHearingsForCompare(
  table: "raw_hearings" | "hearings" = "raw_hearings",
) {
  await requireDashboardRule("canSeeCsvCompare", "use the compare tools");
  // When comparing against the hearings table we also union in archived
  // hearings so the compare modal can call out CSV rows that were previously
  // archived (they'd otherwise fall through to "new" and get re-imported).
  // Note: hearings.hearing_time is `time without time zone` while
  // archived_hearings.hearing_time is `text` — cast both sides to text so
  // the UNION succeeds.
  const query =
    table === "hearings"
      ? `SELECT id,
                LOWER(claimant) AS claimant_lower,
                claimant,
                ssn_last_4,
                hearing_date::text,
                hearing_time::text AS hearing_time,
                converted_time_est::text AS converted_time,
                false AS is_archived,
                NULL::int AS archive_id
           FROM hearings
         UNION ALL
         SELECT hearing_id AS id,
                LOWER(claimant) AS claimant_lower,
                claimant,
                ssn_last_4,
                hearing_date::text,
                hearing_time::text AS hearing_time,
                converted_time_est::text AS converted_time,
                true AS is_archived,
                id AS archive_id
           FROM archived_hearings
         ORDER BY hearing_date DESC`
      : `SELECT id,
                LOWER(claimant) AS claimant_lower,
                claimant,
                ssn_last_4,
                hearing_date::text,
                hearing_time::text AS hearing_time,
                converted_time::text AS converted_time,
                false AS is_archived,
                NULL::int AS archive_id
           FROM raw_hearings
         ORDER BY hearing_date DESC`;
  const { rows } = await db.query(query);
  return { hearings: rows, totalCount: rows.length };
}

// Look up the archive row id for a given original hearing id so the CSV
// compare modal can unarchive a hearing without opening the hearings grid.
export async function unarchiveHearingByHearingId(hearingId: number) {
  await requireDashboardRule("canSeeCsvCompare", "use the compare tools");
  const { rows } = await db.query(
    "SELECT id FROM archived_hearings WHERE hearing_id = $1",
    [hearingId],
  );
  if (rows.length === 0) {
    return { success: false, message: "Archive entry not found" };
  }
  return unarchiveHearing(rows[0].id);
}

// ── CSV Compare: import new entries from Chronicle CSV ──
export async function importChronicleEntries(
  entries: {
    claimant: string;
    ssn_last_4: string;
    claim_type: string;
    hearing_date: string;
    hearing_time: string;
    time_zone: string;
    claimant_location: string;
    representative_location: string;
    alj: string;
    medical_expert: string;
    vocational_expert: string;
    status_date: string;
    entered_hearing_level_date: string;
  }[],
) {
  await requireDashboardRule("canSeeCsvCompare", "use the compare tools");
  const { logAction } = await import("@/lib/activity-log");
  let imported = 0;
  let skipped = 0;

  for (const e of entries) {
    if (!e.claimant || !e.hearing_date) {
      skipped++;
      continue;
    }
    try {
      await db.query(
        `INSERT INTO raw_hearings (claimant, ssn_last_4, claim_type, hearing_date, hearing_time, time_zone,
         claimant_location, representative_location, alj, medical_expert, vocational_expert,
         status_date, entered_hearing_level_date, converted_time)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          e.claimant,
          e.ssn_last_4 || null,
          e.claim_type || null,
          e.hearing_date,
          e.hearing_time || null,
          e.time_zone || "ET",
          e.claimant_location || null,
          e.representative_location || null,
          e.alj || null,
          e.medical_expert || null,
          e.vocational_expert || null,
          e.status_date || null,
          e.entered_hearing_level_date || null,
          e.hearing_time || null,
        ],
      );
      imported++;
    } catch {
      skipped++;
    }
  }

  if (imported > 0)
    await logAction(
      "import_raw_hearings",
      `Imported ${imported} entries from Chronicle CSV compare to RAW hearings`,
    );
  return { imported, skipped };
}

// ── Export hearings to CSV (returns data for client-side download) ──
// ── Archive Chronicle entries (excluded from future compares) ──
export async function archiveChronicleEntries(
  entries: {
    claimant: string;
    ssn_last_4: string;
    claim_type: string;
    hearing_date: string;
    hearing_time: string;
    time_zone: string;
    claimant_location: string;
    representative_location: string;
    alj: string;
    medical_expert: string;
    vocational_expert: string;
    status_date: string;
    entered_hearing_level_date: string;
    reason?: string;
  }[],
  archivedBy: string,
) {
  await requireDashboardRule("canSeeCsvCompare", "use the compare tools");
  const { logAction } = await import("@/lib/activity-log");
  let archived = 0;
  let skipped = 0;

  for (const e of entries) {
    if (!e.claimant) {
      skipped++;
      continue;
    }
    try {
      await db.query(
        `INSERT INTO archived_chronicles
          (claimant, ssn_last_4, claim_type, hearing_date, hearing_time, time_zone,
           claimant_location, representative_location, alj, medical_expert,
           vocational_expert, status_date, entered_hearing_level_date, reason, archived_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         ON CONFLICT (claimant, ssn_last_4, hearing_date) DO NOTHING`,
        [
          e.claimant,
          e.ssn_last_4
            ? e.ssn_last_4.replace(/\D/g, "").slice(-4).padStart(4, "0")
            : null,
          e.claim_type || null,
          e.hearing_date || null,
          e.hearing_time || null,
          e.time_zone || "ET",
          e.claimant_location || null,
          e.representative_location || null,
          e.alj || null,
          e.medical_expert || null,
          e.vocational_expert || null,
          e.status_date || null,
          e.entered_hearing_level_date || null,
          e.reason || "withdrawn",
          archivedBy,
        ],
      );
      archived++;
    } catch {
      skipped++;
    }
  }

  if (archived > 0)
    await logAction(
      "archive_chronicles",
      `Archived ${archived} Chronicle entries`,
    );
  return { archived, skipped };
}

export async function getArchivedChronicles() {
  await requireDashboardRule("canSeeCsvCompare", "use the compare tools");
  const { rows } = await db.query(
    `SELECT id, claimant, ssn_last_4, claim_type, hearing_date::text, hearing_time,
            alj, reason, archived_by, archived_at::text
     FROM archived_chronicles ORDER BY archived_at DESC`,
  );
  return rows as {
    id: number;
    claimant: string;
    ssn_last_4: string;
    claim_type: string;
    hearing_date: string;
    hearing_time: string;
    alj: string;
    reason: string;
    archived_by: string;
    archived_at: string;
  }[];
}

export async function unarchiveChronicleEntry(id: number) {
  await requireDashboardRule("canSeeCsvCompare", "use the compare tools");
  const { logAction } = await import("@/lib/activity-log");
  const { rows } = await db.query(
    "SELECT claimant FROM archived_chronicles WHERE id = $1",
    [id],
  );
  await db.query("DELETE FROM archived_chronicles WHERE id = $1", [id]);
  if (rows[0])
    await logAction("unarchive_chronicles", `Unarchived: ${rows[0].claimant}`);
  return { success: true };
}

// Fetch archived keys for filtering during compare
export async function getArchivedChronicleKeys() {
  await requireDashboardRule("canSeeCsvCompare", "use the compare tools");
  const { rows } = await db.query(
    `SELECT LOWER(claimant) as claimant_lower, COALESCE(LPAD(ssn_last_4, 4, '0'), '') as ssn, COALESCE(hearing_date::text, '') as hdate
     FROM archived_chronicles`,
  );
  return rows as { claimant_lower: string; ssn: string; hdate: string }[];
}

export async function exportHearingsCsv(params: FetchPageParams) {
  const { canExport } = await import("@/lib/roles");
  const { role } = await sessionRepScope();
  if (!canExport(role as import("@/lib/roles").UserRole))
    throw new Error("You do not have permission to export hearings.");
  // Re-use the same filtering logic but without pagination
  const exportParams = { ...params, page: 1, pageSize: 999999 };
  const { hearings } = await fetchHearingsPage(exportParams);

  // Join with rep names
  const { rows: reps } = await db.query("SELECT id, name FROM representatives");
  const repMap = new Map(reps.map((r) => [r.id as number, r.name as string]));
  const { rows: teams } = await db.query("SELECT id, team_name FROM mr_teams");
  const teamMap = new Map(
    teams.map((t) => [t.id as number, t.team_name as string]),
  );

  const csvRows = hearings.map((h) => ({
    Claimant: h.claimant,
    SSN: h.ssn_last_4 || "",
    "Claim Type": h.claim_type || "",
    "Hearing Date": h.hearing_date || "",
    "Hearing Time": h.hearing_time || "",
    "Time Zone": h.time_zone || "",
    "EST Time": h.converted_time_est || "",
    Representative: h.assigned_rep_id
      ? repMap.get(h.assigned_rep_id) || ""
      : h.assignment_status || "Unassigned",
    ALJ: h.alj || "",
    City: h.city || "",
    State: h.state || "",
    "Claimant Location": h.claimant_location || "",
    "Rep Location": h.representative_location || "",
    "MR Team": h.mr_team_id ? teamMap.get(h.mr_team_id) || "" : "",
    "Decision Status": h.hearing_decision_status || "",
    MOA: h.manner_of_appearance || "",
    "Status Date": h.status_date || "",
  }));

  return csvRows;
}

// ── Hearing Archiving ──

export async function archiveHearings(
  hearingIds: number[],
  archivedBy: string,
) {
  {
    const { requireFieldAccess } = await import("@/lib/field-access");
    await requireFieldAccess("dashboard", "bulk_archive");
  }
  const { logAction } = await import("@/lib/activity-log");
  let archived = 0;
  let failed = 0;

  for (const hid of hearingIds) {
    try {
      console.log("[archive] Attempting hearing ID:", hid, "by:", archivedBy);

      // First verify the hearing exists
      const check = await db.query(
        "SELECT id, claimant FROM hearings WHERE id = $1",
        [hid],
      );
      console.log("[archive] Hearing lookup result:", check.rows);

      if (check.rows.length === 0) {
        console.log("[archive] Hearing not found, skipping");
        failed++;
        continue;
      }

      // Single atomic query: copy row to archive then delete from hearings
      const result = await db.query(
        `WITH archived AS (
          INSERT INTO archived_hearings (
            hearing_id, claimant, ssn_last_4, claim_type,
            hearing_date, hearing_time, time_zone, converted_time_est,
            city, state, alj, manner_of_appearance, hearing_decision_status,
            assigned_rep_id, mr_team_id, brief_assigned_to, medical_record_status,
            medical_record_link, claimant_link, assignment_status,
            task_assigned, rep_docs_complete, rep_docs_assigned_to,
            fee_agreement_complete, five_day_notice, rfc_status, phi_sheet_complete,
            post_hrg_review, post_hrg_notes, post_hrg_deadline,
            claimant_location, representative_location,
            medical_expert, vocational_expert,
            status_date, entered_hearing_level_date, download_type,
            casewell_client_id,
            medical_records_team, mr_team_assigned_at, date_added, created_at, updated_at,
            mr_hearing_status, moa, five_day, assignment_timestamp, credited,
            post_hrg_dev_status, post_hrg_requirements, post_hrg_deadline_prev,
            post_hrg_deadline_changed_by, chronicle_link, ovh_link,
            task_assigned_at, rep_docs_complete_at, fee_agreement_complete_at,
            five_day_notice_at, phi_sheet_complete_at, post_hrg_report, post_hrg_report_at,
            client_engagement, poc, poc_synced_at,
            linked_records,
            archived_by
          )
          SELECT
            id, claimant, ssn_last_4, claim_type,
            hearing_date, hearing_time, time_zone, converted_time_est,
            city, state, alj, manner_of_appearance, hearing_decision_status,
            assigned_rep_id, mr_team_id, brief_assigned_to, medical_record_status,
            medical_record_link, claimant_link, assignment_status,
            task_assigned, rep_docs_complete, rep_docs_assigned_to,
            fee_agreement_complete, five_day_notice, rfc_status, phi_sheet_complete,
            post_hrg_review,
            -- Imports can leave plain text here; store it as a JSON string
            -- instead of failing the cast. [HSLD-13-ST33]
            CASE WHEN post_hrg_notes ~ '^\\s*[\\[{]' THEN post_hrg_notes::jsonb
                 ELSE to_jsonb(post_hrg_notes) END,
            post_hrg_deadline,
            claimant_location, representative_location,
            medical_expert, vocational_expert,
            status_date, entered_hearing_level_date, download_type,
            casewell_client_id,
            medical_records_team, mr_team_assigned_at, date_added, created_at, updated_at,
            mr_hearing_status, moa, five_day, assignment_timestamp, credited,
            post_hrg_dev_status, post_hrg_requirements, post_hrg_deadline_prev,
            post_hrg_deadline_changed_by, chronicle_link, ovh_link,
            task_assigned_at, rep_docs_complete_at, fee_agreement_complete_at,
            five_day_notice_at, phi_sheet_complete_at, post_hrg_report, post_hrg_report_at,
            client_engagement, poc, poc_synced_at,
            -- The child rows the DELETE below cascades away (and the Post-HRG
            -- Dev records it detaches), kept so unarchive can put them back.
            -- Each list is [] when empty, never null. [HSLD-13-ST32]
            -- shortcut: casewell_check_items also cascades but is left to the
            -- POC sync to recreate; add it here if that ever changes.
            jsonb_build_object(
              'representative_docs',
                (SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM representative_docs c WHERE c.hearing_id = hearings.id),
              'rescheduled_history',
                (SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM rescheduled_history c WHERE c.hearing_id = hearings.id),
              'post_hrg_deadline_history',
                (SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM post_hrg_deadline_history c WHERE c.hearing_id = hearings.id),
              'hearing_reminders',
                (SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM hearing_reminders c WHERE c.hearing_id = hearings.id),
              'post_hrg_development_ids',
                (SELECT COALESCE(jsonb_agg(c.id), '[]'::jsonb) FROM post_hrg_development c WHERE c.hearing_id = hearings.id)
            ),
            $2
          FROM hearings WHERE id = $1
          ON CONFLICT (hearing_id) DO NOTHING
          RETURNING hearing_id
        )
        DELETE FROM hearings WHERE id IN (SELECT hearing_id FROM archived)`,
        [hid, archivedBy],
      );
      console.log(
        "[archive] CTE result - rowCount:",
        result.rowCount,
        "rows:",
        result.rows,
      );
      if (result.rowCount && result.rowCount > 0) archived++;
      else failed++;
    } catch (err) {
      console.error("[archive] CAUGHT ERROR for hearing", hid, ":", err);
      failed++;
    }
  }

  if (archived > 0) {
    await logAction(
      "hearing_archived",
      `Archived ${archived} hearing${archived > 1 ? "s" : ""}`,
    );
  }
  return { archived, failed };
}

export interface ArchivedHearingRow {
  id: number;
  hearing_id: number;
  claimant: string | null;
  ssn_last_4: string | null;
  hearing_date: string;
  hearing_time: string | null;
  alj: string | null;
  hearing_decision_status: string | null;
  rep_name: string | null;
  archived_by: string;
  archived_at: string;
}

export async function getArchivedHearings(): Promise<ArchivedHearingRow[]> {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  const { rows } = await db.query(
    `SELECT a.id, a.hearing_id, a.claimant, a.ssn_last_4,
            a.hearing_date::text, a.hearing_time::text,
            a.alj, a.hearing_decision_status,
            r.name AS rep_name,
            a.archived_by, a.archived_at::text
     FROM archived_hearings a
     LEFT JOIN representatives r ON r.id = a.assigned_rep_id
     ORDER BY a.archived_at DESC`,
  );
  return rows as ArchivedHearingRow[];
}

export async function getArchivedHearingsCount(): Promise<number> {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  const { rows } = await db.query(
    "SELECT COUNT(*)::int AS count FROM archived_hearings",
  );
  return rows[0].count as number;
}

export async function unarchiveHearing(archiveId: number) {
  await requireDashboardRule("canSeeAdminButtons", "manage hearings");
  console.log("[unarchive] START — archiveId:", archiveId);
  const { logAction } = await import("@/lib/activity-log");

  const { rows } = await db.query(
    "SELECT * FROM archived_hearings WHERE id = $1",
    [archiveId],
  );
  console.log(
    "[unarchive] Fetched archived row:",
    rows[0]
      ? `hearing_id=${rows[0].hearing_id}, claimant=${rows[0].claimant}`
      : "NOT FOUND",
  );
  if (!rows[0]) return { success: false, error: "Archive row not found" };

  try {
    // [HSLD-13-ST11] One statement: copy every column back, then delete the
    // archive row only if the copy happened. Rows archived before the missing
    // columns were added have NULLs there, so NOT NULL columns fall back to
    // the hearings defaults.
    const restored = await db.query(
      `WITH restored AS (
        INSERT INTO hearings (
          id, claimant, ssn_last_4, claim_type,
          hearing_date, hearing_time, time_zone, converted_time_est,
          city, state, alj, manner_of_appearance, hearing_decision_status,
          assigned_rep_id, mr_team_id, brief_assigned_to, medical_record_status,
          medical_record_link, claimant_link, assignment_status,
          task_assigned, rep_docs_complete, rep_docs_assigned_to,
          fee_agreement_complete, five_day_notice, rfc_status, phi_sheet_complete,
          post_hrg_review, post_hrg_notes, post_hrg_deadline,
          claimant_location, representative_location,
          medical_expert, vocational_expert,
          status_date, entered_hearing_level_date, download_type,
          casewell_client_id,
          medical_records_team, mr_team_assigned_at, date_added, created_at, updated_at,
          mr_hearing_status, moa, five_day, assignment_timestamp, credited,
          post_hrg_dev_status, post_hrg_requirements, post_hrg_deadline_prev,
          post_hrg_deadline_changed_by, chronicle_link, ovh_link,
          task_assigned_at, rep_docs_complete_at, fee_agreement_complete_at,
          five_day_notice_at, phi_sheet_complete_at, post_hrg_report, post_hrg_report_at,
          client_engagement, poc, poc_synced_at
        )
        SELECT
          hearing_id, claimant, ssn_last_4, claim_type,
          hearing_date::date, hearing_time::time, time_zone, converted_time_est::time,
          city, state, alj, manner_of_appearance, hearing_decision_status,
          -- A rep or MR team deleted while archived restores as unassigned,
          -- as ON DELETE SET NULL would have done live. [HSLD-13-ST34]
          (SELECT r.id FROM representatives r WHERE r.id = assigned_rep_id),
          (SELECT t.id FROM mr_teams t WHERE t.id = mr_team_id),
          brief_assigned_to, medical_record_status,
          medical_record_link, claimant_link, assignment_status,
          task_assigned, rep_docs_complete, rep_docs_assigned_to,
          fee_agreement_complete, five_day_notice, rfc_status, phi_sheet_complete,
          post_hrg_review,
          -- A JSON string came from plain-text notes; give back the text. [HSLD-13-ST33]
          CASE WHEN jsonb_typeof(post_hrg_notes) = 'string' THEN post_hrg_notes #>> '{}'
               ELSE post_hrg_notes::text END,
          post_hrg_deadline::date,
          claimant_location, representative_location,
          medical_expert, vocational_expert,
          status_date::date, entered_hearing_level_date::date, download_type,
          casewell_client_id,
          medical_records_team, mr_team_assigned_at,
          COALESCE(date_added, NOW()), COALESCE(created_at, NOW()), COALESCE(updated_at, NOW()),
          mr_hearing_status, COALESCE(moa, false), COALESCE(five_day, false),
          assignment_timestamp, credited,
          post_hrg_dev_status, post_hrg_requirements, post_hrg_deadline_prev,
          post_hrg_deadline_changed_by, chronicle_link, ovh_link,
          task_assigned_at, rep_docs_complete_at, fee_agreement_complete_at,
          five_day_notice_at, phi_sheet_complete_at,
          COALESCE(post_hrg_report, false), post_hrg_report_at,
          COALESCE(client_engagement, 'white'), poc, poc_synced_at
        FROM archived_hearings WHERE id = $1
        RETURNING id
      ),
      -- [HSLD-13-ST32] Put back the child rows archived with the hearing, in
      -- the same statement. Rows archived before the snapshot have none.
      -- jsonb_strip_nulls drops any list saved as JSON null. A child table
      -- that later gains a NOT NULL column needs a default here too, since
      -- older snapshots lack the key.
      lr AS (SELECT jsonb_strip_nulls(linked_records) AS v FROM archived_hearings WHERE id = $1),
      rd AS (
        INSERT INTO representative_docs
        SELECT r.* FROM jsonb_populate_recordset(NULL::representative_docs, (
          -- A user deleted while archived can no longer be the acknowledger.
          SELECT jsonb_agg(
            CASE WHEN e->>'rep_docs_acknowledged_by' IS NULL
                   OR EXISTS (SELECT 1 FROM users u WHERE u.id = (e->>'rep_docs_acknowledged_by')::int)
                 THEN e
                 ELSE e || '{"rep_docs_acknowledged_by": null}'::jsonb END)
          FROM lr, jsonb_array_elements(lr.v->'representative_docs') e
        )) r
        WHERE EXISTS (SELECT 1 FROM restored)
      ),
      rh AS (
        INSERT INTO rescheduled_history
        SELECT r.* FROM lr, jsonb_populate_recordset(NULL::rescheduled_history, lr.v->'rescheduled_history') r
        WHERE EXISTS (SELECT 1 FROM restored)
      ),
      dh AS (
        INSERT INTO post_hrg_deadline_history
        SELECT r.* FROM lr, jsonb_populate_recordset(NULL::post_hrg_deadline_history, lr.v->'post_hrg_deadline_history') r
        WHERE EXISTS (SELECT 1 FROM restored)
      ),
      hr AS (
        INSERT INTO hearing_reminders
        SELECT r.* FROM lr, jsonb_populate_recordset(NULL::hearing_reminders, lr.v->'hearing_reminders') r
        WHERE EXISTS (SELECT 1 FROM restored)
      ),
      phd AS (
        UPDATE post_hrg_development SET hearing_id = (SELECT id FROM restored)
        WHERE hearing_id IS NULL
          AND id IN (SELECT (jsonb_array_elements_text(v->'post_hrg_development_ids'))::int FROM lr)
      )
      DELETE FROM archived_hearings WHERE id = $1 AND EXISTS (SELECT 1 FROM restored)`,
      [archiveId],
    );
    if (!restored.rowCount) return { success: false, error: "Hearing was not restored" };
  } catch (err) {
    console.error("[unarchive] CAUGHT ERROR:", err);
    return { success: false, error: String(err) };
  }

  console.log("[unarchive] SUCCESS — restored hearing_id:", rows[0].hearing_id);
  await logAction(
    "hearing_unarchived",
    `Unarchived hearing: ${rows[0].claimant}`,
    rows[0].hearing_id as number,
  );
  return { success: true };
}

// ── Casewell Check review actions ([HSLD-12-ST3]) ────────────────────────
// Items come from the POC sync cron (src/lib/casewell-check-sync.ts). Every
// action is gated server-side by the same rule as the compare buttons, so
// hiding the button is not the only protection. Each item is processed on its
// own and reported back, so one bad item never blocks the rest. Results are
// returned as data, not thrown, so they survive production error sanitizing.

export interface CasewellCheckActionResult {
  applied: number;
  skipped: { itemId: number; reason: string }[];
  failed: { itemId: number; reason: string }[];
  /** Done, with something the reviewer should know (e.g. placeholder time). */
  notes?: { itemId: number; reason: string }[];
}

async function requireCasewellCheckAccess() {
  const { requireAuth } = await import("@/lib/session");
  const { canSeeCsvCompare } = await import("@/lib/roles");
  const session = await requireAuth();
  if (!canSeeCsvCompare(session.user.role as import("@/lib/roles").UserRole, Number(session.user.id))) {
    throw new Error("You do not have permission to use the Casewell Check.");
  }
  return session;
}

/**
 * Apply open `differs` items: each one is written through updateHearing, so
 * it gets the same access check, activity log entry and side effects as a
 * manual edit. `expected` is the dash value the reviewer saw for that item;
 * if the dash has changed since, the item is skipped, not overwritten.
 */
export async function applyCasewellItems(
  items: { itemId: number; expected: string | null }[],
): Promise<CasewellCheckActionResult> {
  const session = await requireCasewellCheckAccess();
  const { applyDecision } = await import("@/lib/casewell-check");
  const result: CasewellCheckActionResult = { applied: 0, skipped: [], failed: [] };
  const timeChanged = new Set<number>();
  const selectedIds = new Set(items.map((i) => i.itemId));

  for (const { itemId, expected } of items) {
    try {
      const { rows } = await db.query(
        `SELECT i.hearing_id, i.field, i.casewell_value,
                ${CASEWELL_CHECK_DASH_VALUE} AS current
           FROM casewell_check_items i
           JOIN hearings h ON h.id = i.hearing_id
          WHERE i.id = $1 AND i.kind = 'differs' AND i.status = 'open'`,
        [itemId],
      );
      const item = rows[0];
      if (!item) {
        result.skipped.push({ itemId, reason: "No longer open" });
        continue;
      }
      // [HSLD-12-ST5] A time without its zone (or the reverse) lands on the
      // wrong moment, so a pair is applied together or not at all.
      const partner = item.field === "hearing_time" ? "time_zone" : item.field === "time_zone" ? "hearing_time" : null;
      if (partner) {
        const { rows: p } = await db.query(
          `SELECT id, status FROM casewell_check_items
            WHERE kind = 'differs' AND hearing_id = $1 AND field = $2 AND status IN ('open', 'dismissed')`,
          [item.hearing_id, partner],
        );
        if (p[0]?.status === "dismissed") {
          result.skipped.push({ itemId, reason: "Its time or zone pair was dismissed; dismiss this one too" });
          continue;
        }
        if (p[0] && !selectedIds.has(p[0].id)) {
          result.skipped.push({ itemId, reason: "Apply the time and zone together" });
          continue;
        }
      }
      const decision = applyDecision(item.current, expected, item.casewell_value);
      if (decision === "changed_since_review") {
        result.skipped.push({ itemId, reason: "The dashboard value changed since this was reviewed" });
        continue;
      }
      if (decision === "apply") {
        await updateHearing(item.hearing_id, item.field, item.casewell_value);
        // The date counts too: MSTA and HA keep one offset all year, so a
        // date moved across a season change shifts the Eastern time. [HSLD-12a-ST5]
        if (item.field === "hearing_time" || item.field === "time_zone" || item.field === "hearing_date")
          timeChanged.add(item.hearing_id);
      }
      await db.query(
        `UPDATE casewell_check_items
            SET status = $2, resolved_at = NOW(), resolved_by = $3
          WHERE id = $1 AND status = 'open'`,
        [itemId, decision === "apply" ? "applied" : "resolved", Number(session.user.id)],
      );
      if (decision === "apply") result.applied++;
      else result.skipped.push({ itemId, reason: "Already matches Casewell" });
    } catch (e) {
      result.failed.push({ itemId, reason: e instanceof Error ? e.message : "Unexpected error" });
    }
  }

  // Same as the edit form: a new time, zone or date recalculates converted_time_est,
  // which the dashboard's default sort and the reminder emails read.
  for (const hearingId of timeChanged) {
    try {
      const { rows } = await db.query(
        `SELECT to_char(hearing_time, 'HH24:MI') AS t, time_zone, hearing_date::text AS d FROM hearings WHERE id = $1`,
        [hearingId],
      );
      if (rows[0]?.t) {
        await updateHearing(hearingId, "converted_time_est", convertToEST(rows[0].t, rows[0].time_zone || "ET", rows[0].d));
      }
    } catch (e) {
      console.error("[casewell-check] converted_time_est not updated:", e instanceof Error ? e.message : e);
    }
  }
  return result;
}

/** Dismiss open items; they stay dismissed until Casewell's value changes. */
export async function dismissCasewellItems(itemIds: number[]): Promise<{ dismissed: number }> {
  const session = await requireCasewellCheckAccess();
  const { rowCount } = await db.query(
    `UPDATE casewell_check_items
        SET status = 'dismissed', resolved_at = NOW(), resolved_by = $2
      WHERE id = ANY($1::int[]) AND status = 'open'`,
    [itemIds, Number(session.user.id)],
  );
  return { dismissed: rowCount ?? 0 };
}

/**
 * Link an unlinked hearing to one of its item's candidate Casewell clients.
 * Separate from updateHearing on purpose: casewell_client_id is not in its
 * ALLOWED_FIELDS, so it can only ever be set to a candidate, never typed in.
 */
export async function confirmCasewellLink(
  itemId: number,
  casewellClientId: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const session = await requireCasewellCheckAccess();
  const { candidateIds } = await import("@/lib/casewell-check");
  const { logAction } = await import("@/lib/activity-log");

  const { rows } = await db.query(
    `SELECT i.hearing_id, i.casewell_value, h.claimant
       FROM casewell_check_items i
       JOIN hearings h ON h.id = i.hearing_id
      WHERE i.id = $1 AND i.kind = 'unlinked' AND i.status = 'open'`,
    [itemId],
  );
  const item = rows[0];
  if (!item) return { ok: false, reason: "No longer open" };
  if (!candidateIds(item.casewell_value).includes(casewellClientId)) {
    return { ok: false, reason: "That Casewell client is not one of this hearing's candidates" };
  }

  const { rowCount } = await db.query(
    `UPDATE hearings SET casewell_client_id = $1 WHERE id = $2 AND casewell_client_id IS NULL`,
    [casewellClientId, item.hearing_id],
  );
  if (!rowCount) return { ok: false, reason: "This hearing is already linked" };

  await db.query(
    `UPDATE casewell_check_items
        SET status = 'applied', casewell_client_id = $2, resolved_at = NOW(), resolved_by = $3
      WHERE id = $1`,
    [itemId, casewellClientId, Number(session.user.id)],
  );
  await logAction(
    "casewell_link_confirmed",
    `Linked ${item.claimant} to Casewell client #${casewellClientId}`,
    item.hearing_id,
  );
  return { ok: true };
}

export interface CasewellCheckData {
  /** When the last complete Casewell sweep finished, ISO; null if never. */
  lastRunAt: string | null;
  differs: { itemId: number; hearingId: number; claimant: string; hearingDate: string | null; field: string; dashValue: string; casewellValue: string }[];
  unlinked: { itemId: number; hearingId: number; claimant: string; ssnLast4: string; hearingDate: string | null; candidates: { id: number; via: string; claimantName: string; ssnLast4: string; hearingDate: string | null }[] }[];
  casewellOnly: { itemId: number; casewellClientId: number; claimantName: string; ssnLast4: string; claimType: string; hearingDate: string | null; hearingTime: string; office: string }[];
  dismissed: { itemId: number; kind: string; hearingId: number | null; claimant: string; field: string | null; casewellValue: string | null }[];
}

// The dash column an item compares, formatted the way the sweep compares it.
const CASEWELL_CHECK_DASH_VALUE = `CASE i.field
    WHEN 'hearing_date' THEN to_char(h.hearing_date, 'YYYY-MM-DD')
    WHEN 'hearing_time' THEN to_char(h.hearing_time, 'HH24:MI')
    WHEN 'claimant' THEN h.claimant
    WHEN 'ssn_last_4' THEN h.ssn_last_4
    WHEN 'claim_type' THEN h.claim_type
    WHEN 'time_zone' THEN h.time_zone
    WHEN 'city' THEN h.city
    WHEN 'state' THEN h.state
  END`;

/**
 * Everything the Casewell Check modal shows. Reads only stored items plus the
 * live dash value, never Casewell, so it is fast. A differs item whose dash
 * value already matches Casewell (fixed by hand since the sweep) is left out.
 */
export async function getCasewellCheckData(): Promise<CasewellCheckData> {
  await requireCasewellCheckAccess();
  const [runs, differs, unlinked, only, dismissed] = await Promise.all([
    db.query(`SELECT finished_at FROM casewell_check_runs ORDER BY id DESC LIMIT 1`),
    db.query(
      `SELECT * FROM (
         SELECT i.id AS "itemId", i.hearing_id AS "hearingId", h.claimant,
                to_char(h.hearing_date, 'YYYY-MM-DD') AS "hearingDate", i.field,
                COALESCE(TRIM(${CASEWELL_CHECK_DASH_VALUE}), '') AS "dashValue",
                i.casewell_value AS "casewellValue"
           FROM casewell_check_items i
           JOIN hearings h ON h.id = i.hearing_id
          WHERE i.kind = 'differs' AND i.status = 'open') d
        WHERE d."dashValue" <> TRIM(d."casewellValue")
        ORDER BY d."hearingDate" DESC NULLS LAST, d."hearingId", d.field`,
    ),
    db.query(
      `SELECT i.id AS "itemId", i.hearing_id AS "hearingId", h.claimant, h.ssn_last_4 AS "ssnLast4",
              to_char(h.hearing_date, 'YYYY-MM-DD') AS "hearingDate", i.casewell_value
         FROM casewell_check_items i
         JOIN hearings h ON h.id = i.hearing_id
        WHERE i.kind = 'unlinked' AND i.status = 'open' AND h.casewell_client_id IS NULL
        ORDER BY h.hearing_date DESC NULLS LAST`,
    ),
    db.query(
      `SELECT id AS "itemId", casewell_client_id AS "casewellClientId", casewell_value
         FROM casewell_check_items
        WHERE kind = 'casewell_only' AND status = 'open'
        ORDER BY casewell_value::json->>'hearingDate'`,
    ),
    db.query(
      `SELECT i.id AS "itemId", i.kind, i.hearing_id AS "hearingId",
              COALESCE(h.claimant,
                       CASE WHEN i.kind = 'casewell_only' THEN i.casewell_value::json->>'claimantName' END,
                       '') AS claimant,
              i.field, CASE WHEN i.kind = 'differs' THEN i.casewell_value END AS "casewellValue"
         FROM casewell_check_items i
         LEFT JOIN hearings h ON h.id = i.hearing_id
        WHERE i.status = 'dismissed'
        ORDER BY i.resolved_at DESC`,
    ),
  ]);
  const parse = (v: string | null) => {
    try {
      return JSON.parse(v || "null");
    } catch {
      return null;
    }
  };
  return {
    lastRunAt: runs.rows[0]?.finished_at ? new Date(runs.rows[0].finished_at).toISOString() : null,
    differs: differs.rows,
    unlinked: unlinked.rows.map(({ casewell_value, ...r }) => ({ ...r, candidates: parse(casewell_value) ?? [] })),
    casewellOnly: only.rows.map(({ casewell_value, casewellClientId, ...r }) => {
      const v = parse(casewell_value) ?? {};
      return {
        ...r,
        casewellClientId: Number(casewellClientId),
        claimantName: v.claimantName ?? "",
        ssnLast4: v.ssnLast4 ?? "",
        claimType: v.claimType ?? "",
        hearingDate: v.hearingDate ?? null,
        hearingTime: v.hearingTime ?? "",
        office: v.office ?? "",
      };
    }),
    dismissed: dismissed.rows,
  };
}

/**
 * [HSLD-12-ST4] Add Casewell-only hearings to the dashboard, with
 * casewell_client_id set from the start. Same insert as the spreadsheet
 * import (/api/import/insert): INSERT into hearings, seed rep docs status,
 * log hearing_created. Each item is claimed first (open -> applied in one
 * statement), so a double click or a second reviewer cannot add it twice;
 * a client that already has a dash hearing on that date, active or
 * archived, is refused.
 */
export async function importCasewellOnlyItems(itemIds: number[]): Promise<CasewellCheckActionResult> {
  const session = await requireCasewellCheckAccess();
  // Adding hearings needs the same canManage right updateHearing checks for Apply.
  const { canManage } = await import("@/lib/roles");
  if (!canManage(session.user.role as import("@/lib/roles").UserRole)) {
    throw new Error("You do not have permission to add hearings.");
  }
  const { casewellOnlyToHearing } = await import("@/lib/casewell-check");
  const { logAction } = await import("@/lib/activity-log");
  const { syncRepDocsStatusForHearingIds } = await import("@/lib/rep-docs-decision-sync");
  const result: CasewellCheckActionResult = { applied: 0, skipped: [], failed: [], notes: [] };
  const userId = Number(session.user.id);

  for (const itemId of itemIds) {
    // Claim the item; nothing else can add it while it is not open.
    const { rows: claimed } = await db.query(
      `UPDATE casewell_check_items
          SET status = 'applied', resolved_at = NOW(), resolved_by = $2
        WHERE id = $1 AND kind = 'casewell_only' AND status = 'open'
        RETURNING casewell_client_id, casewell_value`,
      [itemId, userId],
    );
    const item = claimed[0];
    if (!item) {
      result.skipped.push({ itemId, reason: "No longer open" });
      continue;
    }
    const reopen = () =>
      db.query(
        `UPDATE casewell_check_items SET status = 'open', resolved_at = NULL, resolved_by = NULL WHERE id = $1`,
        [itemId],
      );
    try {
      const row = casewellOnlyToHearing(item.casewell_value);
      if (!row) {
        await reopen();
        result.skipped.push({ itemId, reason: "Casewell has no name or hearing date for this client" });
        continue;
      }
      const { rows: existing } = await db.query(
        `SELECT 1 FROM hearings WHERE casewell_client_id = $1 AND hearing_date = $2::date
         UNION ALL
         SELECT 1 FROM archived_hearings WHERE casewell_client_id = $1 AND hearing_date::text = $2::text
         LIMIT 1`,
        [item.casewell_client_id, row.fields.hearing_date],
      );
      if (existing.length) {
        await db.query(`UPDATE casewell_check_items SET status = 'resolved' WHERE id = $1`, [itemId]);
        result.skipped.push({ itemId, reason: "This client already has a dashboard hearing on that date" });
        continue;
      }
      const f = row.fields;
      const { rows: inserted } = await db.query(
        `INSERT INTO hearings (claimant, ssn_last_4, claim_type, hearing_date, hearing_time, time_zone,
                               converted_time_est, city, state, casewell_client_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id`,
        [f.claimant, f.ssn_last_4, f.claim_type, f.hearing_date, f.hearing_time, f.time_zone,
         convertToEST(f.hearing_time, f.time_zone, f.hearing_date), f.city, f.state, item.casewell_client_id],
      );
      const hearingId = inserted[0].id as number;
      // The hearing exists from here on, so the item stays applied; a later
      // error is reported as a warning, never by reopening the item.
      result.applied++;
      if (row.placeholderTime) {
        result.notes!.push({ itemId, reason: "Casewell had no time with a time zone the dashboard uses, so the 00:00 ET placeholder was set" });
      }
      try {
        await db.query(`UPDATE casewell_check_items SET hearing_id = $2 WHERE id = $1`, [itemId, hearingId]);
        await syncRepDocsStatusForHearingIds([hearingId]);
        await logAction("hearing_created", `Added ${f.claimant} from the Casewell Check`, hearingId);
      } catch (e) {
        console.error("importCasewellOnlyItems: follow-up after insert failed", itemId, hearingId, e);
        result.notes!.push({
          itemId,
          reason: `Hearing added, but a follow-up step failed: ${e instanceof Error ? e.message : "unexpected error"}`,
        });
      }
    } catch (e) {
      await reopen().catch(() => {});
      result.failed.push({ itemId, reason: e instanceof Error ? e.message : "Unexpected error" });
    }
  }
  return result;
}
