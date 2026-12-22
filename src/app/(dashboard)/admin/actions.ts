"use server";

import { db } from "@/lib/db";
import { logAction } from "@/lib/activity-log";
import { requireRole } from "@/lib/session";

// [HSLD-13-ST2] Every export in a "use server" file is callable directly, so
// each action checks its caller. User management uses the Admin page's roles;
// the shared config lists use the Settings page's roles.
const USER_ADMIN_ROLES = ["system_admin", "admin", "manager"];
const SETTINGS_ROLES = [
  "system_admin",
  "admin",
  "manager",
  "hearings_admin",
  "mr_admin",
  "mr_lead",
];

// The Admin page never offers the system_admin role and hides those accounts
// (admin-client.tsx), so only a system_admin may assign it or act on one.
async function requireUserAdmin(targetUserId?: number, newRole?: string) {
  const session = await requireRole(USER_ADMIN_ROLES);
  if (session.user.role === "system_admin") return session;
  if (newRole === "system_admin")
    throw new Error("You do not have permission to assign that role.");
  if (targetUserId !== undefined) {
    const { rows } = await db.query("SELECT role FROM users WHERE id=$1", [
      targetUserId,
    ]);
    if (rows[0]?.role === "system_admin")
      throw new Error("You do not have permission to change that user.");
  }
  return session;
}

// ═══════════ USERS ═══════════

export interface AdminUser {
  id: number;
  full_name: string;
  email: string;
  role: string;
  is_active: boolean;
  last_login: string | null;
  force_password_change: boolean;
}

export async function getUsers(): Promise<AdminUser[]> {
  await requireRole(SETTINGS_ROLES);
  const { rows } = await db.query(
    "SELECT id, full_name, email, role, is_active, last_login::text, force_password_change FROM users ORDER BY full_name",
  );
  return rows as AdminUser[];
}

export async function saveUser(data: {
  id?: number;
  full_name: string;
  email: string;
  role: string;
  password?: string;
  rep_type?: string;
  force_password_change?: boolean;
}) {
  await requireUserAdmin(data.id, data.role);
  if (data.id) {
    const { rows: oldRows } = await db.query(
      "SELECT role, email FROM users WHERE id=$1",
      [data.id],
    );
    const oldRole = oldRows[0]?.role;
    const oldEmail = oldRows[0]?.email;

    await db.query(
      "UPDATE users SET full_name=$1, email=$2, role=$3 WHERE id=$4",
      [data.full_name, data.email, data.role, data.id],
    );
    if (data.password) {
      const bcrypt = await import("bcryptjs");
      const hash = await bcrypt.hash(data.password, 10);
      await db.query(
        "UPDATE users SET password_hash=$1, force_password_change=true WHERE id=$2",
        [hash, data.id],
      );
    }

    // If role changed TO rep, create rep profile if not exists
    if (data.role === "rep" && oldRole !== "rep") {
      const { rows: existing } = await db.query(
        "SELECT id FROM representatives WHERE email=$1",
        [data.email],
      );
      if (existing.length === 0 && data.rep_type) {
        await db.query(
          "INSERT INTO representatives (name, email, rep_type, is_active) VALUES ($1,$2,$3,true)",
          [data.full_name, data.email, data.rep_type],
        );
        await logAction(
          "rep_created",
          `Auto-created rep profile for ${data.full_name}`,
        );
      }
    }

    // If role changed FROM rep, deactivate rep profile
    if (oldRole === "rep" && data.role !== "rep") {
      await db.query(
        "UPDATE representatives SET is_active=false WHERE email=$1",
        [oldEmail],
      );
    }

    // Sync name/email to rep profile
    if (data.role === "rep") {
      await db.query(
        "UPDATE representatives SET name=$1, email=$2 WHERE email=$3",
        [data.full_name, data.email, oldEmail || data.email],
      );
    }

    await logAction("user_updated", `${data.full_name} updated (${data.role})`);
    return data.id;
  } else {
    const bcrypt = await import("bcryptjs");
    const hash = await bcrypt.hash(data.password || "changeme123", 10);
    const { rows } = await db.query(
      "INSERT INTO users (full_name, email, password_hash, role, is_active, force_password_change) VALUES ($1,$2,$3,$4,true,$5) RETURNING id",
      [
        data.full_name,
        data.email,
        hash,
        data.role,
        data.force_password_change !== false,
      ],
    );
    await logAction("user_created", `${data.full_name} created (${data.role})`);

    // Auto-create rep profile if role is rep and rep_type provided
    if (data.role === "rep" && data.rep_type) {
      const { rows: existing } = await db.query(
        "SELECT id FROM representatives WHERE email=$1",
        [data.email],
      );
      if (existing.length === 0) {
        await db.query(
          "INSERT INTO representatives (name, email, rep_type, is_active) VALUES ($1,$2,$3,true)",
          [data.full_name, data.email, data.rep_type],
        );
        await logAction(
          "rep_created",
          `Auto-created rep profile for ${data.full_name} (${data.rep_type})`,
        );
      } else {
        await db.query(
          "UPDATE representatives SET is_active=true, name=$1 WHERE email=$2",
          [data.full_name, data.email],
        );
      }
    }

    return rows[0].id as number;
  }
}

export async function toggleUserActive(userId: number, active: boolean) {
  await requireUserAdmin(userId);
  await db.query("UPDATE users SET is_active=$1 WHERE id=$2", [active, userId]);
  const { rows } = await db.query(
    "SELECT full_name, email, role FROM users WHERE id=$1",
    [userId],
  );
  if (rows[0]?.role === "rep") {
    await db.query("UPDATE representatives SET is_active=$1 WHERE email=$2", [
      active,
      rows[0].email,
    ]);
  }
  await logAction(
    "user_updated",
    `${rows[0]?.full_name} ${active ? "activated" : "deactivated"}`,
  );
}

export async function deleteUser(userId: number) {
  await requireUserAdmin(userId);
  const { rows } = await db.query("SELECT full_name FROM users WHERE id=$1", [
    userId,
  ]);
  await db.query("DELETE FROM users WHERE id=$1", [userId]);
  await logAction("user_deleted", `${rows[0]?.full_name} deleted`);
}

// ═══════════ FIELD ACCESS OVERRIDES ═══════════
// Per-user, per-page, per-field edit overrides on top of role defaults.
// See src/lib/field-access.ts for the resolver and src/lib/field-access-catalog.ts
// for the available pages + fields.

import {
  listUserFieldAccess,
  setUserFieldAccess as _setUserFieldAccess,
  resetUserFieldAccessForPage,
  type UserFieldAccessRow,
} from "@/lib/field-access";
import type { FieldAccessPageKey } from "@/lib/field-access-catalog";

/** Admin: load every override for a user on a page (drives the modal). */
export async function getUserFieldAccess(
  userId: number,
  pageKey: FieldAccessPageKey,
): Promise<UserFieldAccessRow[]> {
  await requireUserAdmin(userId);
  return listUserFieldAccess(userId, pageKey);
}

/**
 * Admin: persist a single checkbox change.
 * - canEdit = true / false → upsert override row
 * - canEdit = null         → delete override row (revert that one field
 *   to role default; cleaner than storing redundant rows that match the
 *   role's current default)
 */
export async function setUserFieldAccess(
  userId: number,
  pageKey: FieldAccessPageKey,
  fieldKey: string,
  canEdit: boolean | null,
): Promise<{ success: true }> {
  const session = await requireUserAdmin(userId);
  await _setUserFieldAccess(
    userId,
    pageKey,
    fieldKey,
    canEdit,
    session.user.id ?? null,
  );
  const { rows } = await db.query(
    "SELECT full_name FROM users WHERE id = $1",
    [userId],
  );
  const target = rows[0]?.full_name || `User #${userId}`;
  const verb =
    canEdit === null ? "reset" : canEdit ? "granted" : "revoked";
  await logAction(
    "user_access_changed",
    `${verb} ${pageKey}.${fieldKey} for ${target}`,
  );
  return { success: true };
}

/**
 * Admin: wipe every override for a user on a page (the modal's
 * "Apply Role Defaults" button).
 */
export async function resetUserFieldAccess(
  userId: number,
  pageKey: FieldAccessPageKey,
): Promise<{ success: true; cleared: number }> {
  await requireUserAdmin(userId);
  const cleared = await resetUserFieldAccessForPage(userId, pageKey);
  if (cleared > 0) {
    const { rows } = await db.query(
      "SELECT full_name FROM users WHERE id = $1",
      [userId],
    );
    const target = rows[0]?.full_name || `User #${userId}`;
    await logAction(
      "user_access_reset",
      `Reset all ${pageKey} access overrides for ${target} (${cleared} field${cleared === 1 ? "" : "s"})`,
    );
  }
  return { success: true, cleared };
}

// ═══════════ PAGE ACCESS OVERRIDES ═══════════
// Per-user page-access overrides on top of role defaults.
// See src/lib/page-access.ts for the resolver and
// src/lib/page-access-catalog.ts for the overridable pages.

import {
  listUserPageAccess,
  setUserPageAccessRow,
  resetUserPageAccessAll,
  type UserPageAccessRow,
} from "@/lib/page-access";
import type { PageAccessKey } from "@/lib/page-access-catalog";

/** Admin: load every page override for a user (drives the modal Pages tab). */
export async function getUserPageAccess(
  userId: number,
): Promise<UserPageAccessRow[]> {
  await requireUserAdmin(userId);
  return listUserPageAccess(userId);
}

/**
 * Admin: persist a single page checkbox change.
 * - canAccess = true / false → upsert override row
 * - canAccess = null         → delete override row (revert to role default)
 */
export async function setUserPageAccess(
  userId: number,
  pageKey: PageAccessKey,
  canAccess: boolean | null,
): Promise<{ success: true }> {
  const session = await requireUserAdmin(userId);
  await setUserPageAccessRow(
    userId,
    pageKey,
    canAccess,
    session.user.id ?? null,
  );
  const { rows } = await db.query(
    "SELECT full_name FROM users WHERE id = $1",
    [userId],
  );
  const target = rows[0]?.full_name || `User #${userId}`;
  const verb =
    canAccess === null ? "reset" : canAccess ? "granted" : "revoked";
  await logAction(
    "user_page_access_changed",
    `${verb} page access "${pageKey}" for ${target}`,
  );
  return { success: true };
}

/**
 * Admin: wipe every page override for a user (the modal's
 * "Apply Role Defaults" button on the Pages tab).
 */
export async function resetUserPageAccess(
  userId: number,
): Promise<{ success: true; cleared: number }> {
  await requireUserAdmin(userId);
  const cleared = await resetUserPageAccessAll(userId);
  if (cleared > 0) {
    const { rows } = await db.query(
      "SELECT full_name FROM users WHERE id = $1",
      [userId],
    );
    const target = rows[0]?.full_name || `User #${userId}`;
    await logAction(
      "user_page_access_reset",
      `Reset all page-access overrides for ${target} (${cleared} page${cleared === 1 ? "" : "s"})`,
    );
  }
  return { success: true, cleared };
}

// ═══════════ CONFIG OPTIONS ═══════════

export interface ConfigOption {
  id: number;
  option_type: string;
  option_value: string;
  option_color: string | null;
  is_active: boolean;
  display_order: number;
}

export async function getConfigOptions(): Promise<ConfigOption[]> {
  await requireRole(SETTINGS_ROLES);
  const { rows } = await db.query(
    "SELECT id, option_type, option_value, option_color, is_active, display_order FROM config_options ORDER BY option_type, display_order",
  );
  return rows as ConfigOption[];
}

export async function saveConfigOption(data: {
  id?: number;
  option_type: string;
  option_value: string;
  option_color?: string;
}) {
  await requireRole(SETTINGS_ROLES);
  if (data.id) {
    await db.query(
      "UPDATE config_options SET option_value=$1, option_color=$2 WHERE id=$3",
      [data.option_value, data.option_color || null, data.id],
    );
    await logAction(
      "config_updated",
      `Config option ${data.option_type}: ${data.option_value}`,
    );
    return data.id;
  } else {
    const { rows } = await db.query(
      "INSERT INTO config_options (option_type, option_value, option_color, is_active, display_order) VALUES ($1,$2,$3,true, (SELECT COALESCE(MAX(display_order),0)+1 FROM config_options WHERE option_type=$4)) RETURNING id",
      [
        data.option_type,
        data.option_value,
        data.option_color || null,
        data.option_type,
      ],
    );
    await logAction(
      "config_updated",
      `Config option ${data.option_type}: ${data.option_value}`,
    );
    return rows[0].id as number;
  }
}

export async function toggleConfigOption(id: number, active: boolean) {
  await requireRole(SETTINGS_ROLES);
  await db.query("UPDATE config_options SET is_active=$1 WHERE id=$2", [
    active,
    id,
  ]);
}

export async function deleteConfigOption(id: number) {
  await requireRole(SETTINGS_ROLES);
  await db.query("DELETE FROM config_options WHERE id=$1", [id]);
}

// ═══════════ MR TEAMS ═══════════

export interface MrTeam {
  id: number;
  team_name: string;
  team_color: string | null;
  team_type: string;
  is_assignable: boolean;
  is_active: boolean;
  display_order: number;
  member_count: number;
}

export interface MrTeamMember {
  id: number;
  team_id: number;
  member_name: string;
  role: string;
  display_order: number;
}

export async function getMrTeams(): Promise<MrTeam[]> {
  await requireRole(SETTINGS_ROLES);
  const { rows } = await db.query(`
    SELECT t.id, t.team_name, t.team_color, COALESCE(t.team_type, 'color_team') AS team_type,
           COALESCE(t.is_assignable, true) AS is_assignable, t.is_active, t.display_order,
           COUNT(m.id)::int AS member_count
    FROM mr_teams t
    LEFT JOIN mr_team_members m ON m.team_id = t.id
    GROUP BY t.id ORDER BY t.display_order
  `);
  return rows as MrTeam[];
}

export async function saveMrTeam(data: {
  id?: number;
  team_name: string;
  team_color?: string;
  team_type?: string;
  is_assignable?: boolean;
}) {
  await requireRole(SETTINGS_ROLES);
  const teamType = data.team_type || "color_team";
  const assignable = data.is_assignable !== false;
  if (data.id) {
    await db.query(
      "UPDATE mr_teams SET team_name=$1, team_color=$2, team_type=$3, is_assignable=$4 WHERE id=$5",
      [data.team_name, data.team_color || null, teamType, assignable, data.id],
    );
    await logAction("config_updated", `MR Team: ${data.team_name}`);
    return data.id;
  } else {
    const { rows } = await db.query(
      "INSERT INTO mr_teams (team_name, team_color, team_type, is_assignable, is_active, display_order) VALUES ($1,$2,$3,$4,true, (SELECT COALESCE(MAX(display_order),0)+1 FROM mr_teams)) RETURNING id",
      [data.team_name, data.team_color || null, teamType, assignable],
    );
    await logAction("config_updated", `MR Team: ${data.team_name}`);
    return rows[0].id as number;
  }
}

export async function toggleMrTeam(id: number, active: boolean) {
  await requireRole(SETTINGS_ROLES);
  await db.query("UPDATE mr_teams SET is_active=$1 WHERE id=$2", [active, id]);
}

export async function deleteMrTeam(id: number) {
  await requireRole(SETTINGS_ROLES);
  await db.query("DELETE FROM mr_team_members WHERE team_id=$1", [id]);
  await db.query("DELETE FROM mr_teams WHERE id=$1", [id]);
}

// ── Team Members ──
export async function getTeamMembers(teamId: number): Promise<MrTeamMember[]> {
  await requireRole(SETTINGS_ROLES);
  const { rows } = await db.query(
    "SELECT id, team_id, member_name, role, display_order FROM mr_team_members WHERE team_id=$1 ORDER BY display_order",
    [teamId],
  );
  return rows as MrTeamMember[];
}

export async function saveTeamMember(data: {
  id?: number;
  team_id: number;
  member_name: string;
  role: string;
}) {
  await requireRole(SETTINGS_ROLES);
  if (data.id) {
    await db.query(
      "UPDATE mr_team_members SET member_name=$1, role=$2 WHERE id=$3",
      [data.member_name, data.role, data.id],
    );
  } else {
    await db.query(
      "INSERT INTO mr_team_members (team_id, member_name, role, display_order) VALUES ($1,$2,$3, (SELECT COALESCE(MAX(display_order),0)+1 FROM mr_team_members WHERE team_id=$4))",
      [data.team_id, data.member_name, data.role, data.team_id],
    );
  }
  await logAction(
    "config_updated",
    `Team member: ${data.member_name} (${data.role})`,
  );
}

export async function deleteTeamMember(id: number) {
  await requireRole(SETTINGS_ROLES);
  await db.query("DELETE FROM mr_team_members WHERE id=$1", [id]);
}

// ═══════════ FEDERAL HOLIDAYS ═══════════

export interface FederalHoliday {
  id: number;
  holiday_name: string;
  holiday_date: string;
  year: number;
}

export async function getFederalHolidays(): Promise<FederalHoliday[]> {
  await requireRole(SETTINGS_ROLES);
  const { rows } = await db.query(
    "SELECT id, holiday_name, holiday_date::text, EXTRACT(YEAR FROM holiday_date)::int AS year FROM federal_holidays ORDER BY holiday_date DESC",
  );
  return rows as FederalHoliday[];
}

export async function saveFederalHoliday(data: {
  id?: number;
  holiday_name: string;
  holiday_date: string;
}) {
  await requireRole(SETTINGS_ROLES);
  const year = parseInt(data.holiday_date.split("-")[0]);
  if (data.id) {
    await db.query(
      "UPDATE federal_holidays SET holiday_name=$1, holiday_date=$2, year=$3 WHERE id=$4",
      [data.holiday_name, data.holiday_date, year, data.id],
    );
    return data.id;
  } else {
    const { rows } = await db.query(
      "INSERT INTO federal_holidays (holiday_name, holiday_date, year) VALUES ($1,$2,$3) RETURNING id",
      [data.holiday_name, data.holiday_date, year],
    );
    await logAction(
      "config_updated",
      `Holiday: ${data.holiday_name} (${data.holiday_date})`,
    );
    return rows[0].id as number;
  }
}

export async function deleteFederalHoliday(id: number) {
  await requireRole(SETTINGS_ROLES);
  await db.query("DELETE FROM federal_holidays WHERE id=$1", [id]);
}

// ═══════════ REP DOCS ASSIGNEES ═══════════

export interface RepDocsAssignee {
  id: number;
  name: string;
  bg_color: string | null;
  is_active: boolean;
  display_order: number;
  // Optional FK to the linked user account. NULL = unlinked (e.g. contractor,
  // shared queue, label that doesn't map to a user). Joined name/email are
  // populated by the LEFT JOIN in getRepDocsAssignees for display in the
  // settings UI.
  user_id: number | null;
  user_full_name: string | null;
  user_email: string | null;
}

export async function getRepDocsAssignees(): Promise<RepDocsAssignee[]> {
  await requireRole(SETTINGS_ROLES);
  const { rows } = await db.query(
    `SELECT a.id, a.name, a.bg_color, a.is_active, a.display_order,
            a.user_id, u.full_name AS user_full_name, u.email AS user_email
     FROM rep_docs_assignees a
     LEFT JOIN users u ON u.id = a.user_id
     ORDER BY a.display_order`,
  );
  return rows as RepDocsAssignee[];
}

export async function saveRepDocsAssignee(data: {
  id?: number;
  name: string;
  bg_color?: string;
  /**
   * User id to link this assignee to. Pass `null` to clear an existing link,
   * `undefined` to leave the current value untouched (edits where the picker
   * isn't surfaced).
   */
  user_id?: number | null;
}) {
  await requireRole(SETTINGS_ROLES);
  if (data.id) {
    if (data.user_id === undefined) {
      await db.query(
        "UPDATE rep_docs_assignees SET name=$1, bg_color=$2 WHERE id=$3",
        [data.name, data.bg_color || null, data.id],
      );
    } else {
      await db.query(
        "UPDATE rep_docs_assignees SET name=$1, bg_color=$2, user_id=$3 WHERE id=$4",
        [data.name, data.bg_color || null, data.user_id, data.id],
      );
    }
    return data.id;
  } else {
    const { rows } = await db.query(
      `INSERT INTO rep_docs_assignees (name, bg_color, user_id, is_active, display_order)
       VALUES ($1, $2, $3, true,
               (SELECT COALESCE(MAX(display_order),0)+1 FROM rep_docs_assignees))
       RETURNING id`,
      [data.name, data.bg_color || null, data.user_id ?? null],
    );
    return rows[0].id as number;
  }
}

export async function toggleRepDocsAssignee(id: number, active: boolean) {
  await requireRole(SETTINGS_ROLES);
  await db.query("UPDATE rep_docs_assignees SET is_active=$1 WHERE id=$2", [
    active,
    id,
  ]);
}

export async function deleteRepDocsAssignee(id: number) {
  await requireRole(SETTINGS_ROLES);
  await db.query("DELETE FROM rep_docs_assignees WHERE id=$1", [id]);
}

// ═══════════ OHO ASSIGNEES ═══════════

export interface OhoAssignee {
  id: number;
  name: string;
  bg_color: string | null;
  is_active: boolean;
  display_order: number;
}

export async function getOhoAssignees(): Promise<OhoAssignee[]> {
  await requireRole(SETTINGS_ROLES);
  const { rows } = await db.query(
    "SELECT id, name, bg_color, is_active, display_order FROM oho_assignees ORDER BY display_order",
  );
  return rows as OhoAssignee[];
}

export async function saveOhoAssignee(data: {
  id?: number;
  name: string;
  bg_color?: string;
}) {
  await requireRole(SETTINGS_ROLES);
  if (data.id) {
    await db.query(
      "UPDATE oho_assignees SET name=$1, bg_color=$2 WHERE id=$3",
      [data.name, data.bg_color || null, data.id],
    );
    return data.id;
  } else {
    const { rows } = await db.query(
      "INSERT INTO oho_assignees (name, bg_color, is_active, display_order) VALUES ($1,$2,true, (SELECT COALESCE(MAX(display_order),0)+1 FROM oho_assignees)) RETURNING id",
      [data.name, data.bg_color || null],
    );
    return rows[0].id as number;
  }
}

export async function toggleOhoAssignee(id: number, active: boolean) {
  await requireRole(SETTINGS_ROLES);
  await db.query("UPDATE oho_assignees SET is_active=$1 WHERE id=$2", [
    active,
    id,
  ]);
}

export async function deleteOhoAssignee(id: number) {
  await requireRole(SETTINGS_ROLES);
  await db.query("DELETE FROM oho_assignees WHERE id=$1", [id]);
}

// ═══════════ MR SPECIALISTS ═══════════

export interface MrSpecialist {
  id: number;
  name: string;
  bg_color: string | null;
  is_active: boolean;
  display_order: number;
}

export async function getMrSpecialists(): Promise<MrSpecialist[]> {
  await requireRole(SETTINGS_ROLES);
  const { rows } = await db.query(
    "SELECT id, name, bg_color, is_active, display_order FROM mr_specialists ORDER BY display_order",
  );
  return rows as MrSpecialist[];
}

export async function saveMrSpecialist(data: {
  id?: number;
  name: string;
  bg_color?: string;
}) {
  await requireRole(SETTINGS_ROLES);
  if (data.id) {
    await db.query(
      "UPDATE mr_specialists SET name=$1, bg_color=$2 WHERE id=$3",
      [data.name, data.bg_color || null, data.id],
    );
    return data.id;
  } else {
    const { rows } = await db.query(
      "INSERT INTO mr_specialists (name, bg_color, is_active, display_order) VALUES ($1,$2,true, (SELECT COALESCE(MAX(display_order),0)+1 FROM mr_specialists)) RETURNING id",
      [data.name, data.bg_color || null],
    );
    await logAction("config_updated", `MR Specialist: ${data.name}`);
    return rows[0].id as number;
  }
}

export async function toggleMrSpecialist(id: number, active: boolean) {
  await requireRole(SETTINGS_ROLES);
  await db.query("UPDATE mr_specialists SET is_active=$1 WHERE id=$2", [
    active,
    id,
  ]);
}

export async function deleteMrSpecialist(id: number) {
  await requireRole(SETTINGS_ROLES);
  await db.query("DELETE FROM mr_specialists WHERE id=$1", [id]);
}

// ═══════════ SEND CREDENTIAL EMAILS ═══════════

export async function sendWelcomeEmail(userId: number, password: string) {
  await requireUserAdmin(userId);
  const { rows } = await db.query(
    "SELECT full_name, email, role FROM users WHERE id=$1",
    [userId],
  );
  if (!rows[0]) throw new Error("User not found");
  const { full_name, email, role } = rows[0];
  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET;
  if (!webhookUrl || !webhookSecret)
    throw new Error("N8N webhook not configured");

  const payload: Record<string, string> = {
    email_type: "new_user_welcome",
    to_email: email,
    to_name: full_name,
    password,
    role: role.replace(/_/g, " "),
    login_url:
      process.env.NEXT_PUBLIC_APP_URL || "https://hearings.hogansmith.com",
  };

  payload.to_cc =
    role === "rep" && process.env.REP_WELCOME_CC_EMAIL
      ? process.env.REP_WELCOME_CC_EMAIL
      : "";

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Webhook-Secret": webhookSecret,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    await logAction(
      "email_failed",
      `Welcome email FAILED to send to ${full_name} (${email}): ${response.status}`,
    );
    throw new Error(`Email send failed (${response.status})`);
  }

  await logAction(
    "email_sent",
    `Welcome email sent to ${full_name} (${email})`,
  );
}

export async function sendPasswordResetEmail(userId: number, password: string) {
  await requireUserAdmin(userId);
  const { rows } = await db.query(
    "SELECT full_name, email FROM users WHERE id=$1",
    [userId],
  );
  if (!rows[0]) throw new Error("User not found");
  const { full_name, email } = rows[0];
  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL || "https://hearings.hogansmith.com";
  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET;
  if (!webhookUrl || !webhookSecret)
    throw new Error("N8N webhook not configured");

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Webhook-Secret": webhookSecret,
    },
    body: JSON.stringify({
      email_type: "password_reset",
      to_email: email,
      to_name: full_name,
      password,
      subject: "Your HSL Password Has Been Reset",
      login_url: appUrl,
      body: `Hello ${full_name},\n\nYour password has been reset.\n\nLogin URL: ${appUrl}\nEmail: ${email}\nNew Password: ${password}\n\nPlease log in and change your password.\n\nHogan Smith Law`,
    }),
  });
  if (!response.ok) {
    await logAction(
      "email_failed",
      `Password reset email FAILED to send to ${full_name} (${email}): ${response.status}`,
    );
    throw new Error(`Email send failed (${response.status})`);
  }
  await logAction(
    "email_sent",
    `Password reset email sent to ${full_name} (${email})`,
  );
}

export async function resetUserPasswordCustom(
  userId: number,
  password: string,
  forceChange: boolean,
) {
  await requireUserAdmin(userId);
  const bcrypt = await import("bcryptjs");
  const hash = await bcrypt.hash(password, 10);
  await db.query(
    "UPDATE users SET password_hash=$1, force_password_change=$2 WHERE id=$3",
    [hash, forceChange, userId],
  );
  const { rows } = await db.query("SELECT full_name FROM users WHERE id=$1", [
    userId,
  ]);
  await logAction(
    "user_updated",
    `${rows[0]?.full_name} password reset${forceChange ? " (force change)" : ""}`,
  );
}

export async function sendVideoTutorialEmail(userId: number, password: string) {
  await requireUserAdmin(userId);
  const { rows } = await db.query(
    "SELECT full_name, email, role FROM users WHERE id=$1",
    [userId],
  );
  if (!rows[0]) throw new Error("User not found");
  const { full_name, email, role } = rows[0];
  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET;
  if (!webhookUrl || !webhookSecret)
    throw new Error("N8N webhook not configured");

  const payload: Record<string, string> = {
    email_type: "scheduling_video_tutorial",
    to_email: email,
    to_name: full_name,
    password,
    role: role.replace(/_/g, " "),
    login_url:
      process.env.NEXT_PUBLIC_APP_URL || "https://hearings.hogansmith.com",
  };

  payload.to_cc =
    role === "rep" && process.env.REP_WELCOME_CC_EMAIL
      ? process.env.REP_WELCOME_CC_EMAIL
      : "";

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Webhook-Secret": webhookSecret,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    await logAction(
      "email_failed",
      `Scheduling video tutorial FAILED to send to ${full_name} (${email}): ${response.status}`,
    );
    throw new Error(`Email send failed (${response.status})`);
  }

  await logAction(
    "email_sent",
    `Scheduling video tutorial sent to ${full_name} (${email})`,
  );
}

// ── Add this to your admin page's actions.ts (e.g. app/(dashboard)/admin/actions.ts) ──

export async function bulkCreateUsers(
  users: {
    full_name: string;
    email: string;
    role: string;
    password: string;
    rep_type?: string;
    force_password_change?: boolean;
  }[],
): Promise<{
  created: { full_name: string; email: string }[];
  skipped: { email: string; reason: string }[];
  newUsers: AdminUser[];
}> {
  for (const role of new Set(users.map((u) => u.role)))
    await requireUserAdmin(undefined, role);
  const bcryptjs = await import("bcryptjs");
  const { logAction } = await import("@/lib/activity-log");

  const created: { full_name: string; email: string }[] = [];
  const skipped: { email: string; reason: string }[] = [];
  const newUsers: AdminUser[] = [];

  for (const user of users) {
    const email = user.email.trim().toLowerCase();
    const fullName = user.full_name.trim();

    if (!email || !fullName) {
      skipped.push({
        email: email || "(empty)",
        reason: "Missing name or email",
      });
      continue;
    }

    // Check for existing user
    const { rows: existing } = await db.query(
      "SELECT id FROM users WHERE LOWER(email) = $1",
      [email],
    );
    if (existing.length > 0) {
      skipped.push({ email, reason: "Email already exists" });
      continue;
    }

    try {
      const passwordHash = await bcryptjs.hash(user.password, 10);
      const forceChange = user.force_password_change !== false;
      const { rows } = await db.query(
        `INSERT INTO users (email, password_hash, full_name, role, is_active, force_password_change)
         VALUES ($1, $2, $3, $4, true, $5) RETURNING id, email, full_name, role, is_active, last_login, created_at`,
        [email, passwordHash, fullName, user.role || "staff", forceChange],
      );
      if (rows[0]) {
        created.push({ full_name: fullName, email });
        newUsers.push(rows[0] as AdminUser);

        // Log individual user creation
        await logAction(
          "user_created",
          `Created user: ${fullName} (${email}) as ${user.role}${user.role === "rep" ? ` [${user.rep_type || "in-house"}]` : ""}`,
        );

        // Create rep profile if role is rep
        if (user.role === "rep") {
          const repType = user.rep_type || "in-house";
          try {
            await db.query(
              `INSERT INTO representatives (name, email, rep_type, is_active, daily_limit, weekly_limit)
               VALUES ($1, $2, $3, true, 10, 50)`,
              [fullName, email, repType],
            );
          } catch {
            // Rep profile creation failed but user was created
          }
        }
      }
    } catch {
      skipped.push({ email, reason: "Insert failed" });
    }
  }

  if (created.length > 0) {
    await logAction(
      "bulk_create_users",
      `Bulk created ${created.length} users: ${created.map((c) => c.email).join(", ")}`,
    );
  }

  return { created, skipped, newUsers };
}
