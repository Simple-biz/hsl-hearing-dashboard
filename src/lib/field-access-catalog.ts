// ─── Field Access Catalog ─────────────────────────────────────────────────────
//
// Per-page enumeration of editable fields shown in the per-user "Access"
// modal in admin. Each entry = one row of checkboxes the admin sees when
// they pick a page from the dropdown.
//
// Phase 1 ships with the dashboard only. Add more pages in subsequent
// phases by appending to FIELD_ACCESS_CATALOG.
//
// The role defaults for each field are NOT defined here — they live in
// `src/lib/roles.ts` (EDITABLE_FIELDS for dashboard, MR_PIVOT_EDITABLE for
// the MR pivot, etc.). The override layer reads role defaults from those
// canonical sources.
import {
  canEditField,
  MR_PIVOT_EDITABLE,
  PAGE_ACCESS,
  type UserRole,
} from "@/lib/roles";

export type FieldAccessPageKey =
  | "dashboard"
  | "medical_records"
  | "post_hrg_development"
  | "representative_docs"
  | "rfc"
  | "patient_portal";

export interface FieldAccessField {
  /** DB-level field key — must match what server-side gate uses. */
  key: string;
  /** User-facing label shown in the admin Access modal. */
  label: string;
  /** Optional grouping label, future-proofing for grouped checkboxes. */
  group?: string;
}

export interface FieldAccessPage {
  key: FieldAccessPageKey;
  label: string;
  fields: FieldAccessField[];
}

export const FIELD_ACCESS_CATALOG: FieldAccessPage[] = [
  {
    key: "dashboard",
    label: "Dashboard (Hearings)",
    fields: [
      // — Hearings team —
      {
        key: "assigned_rep_id",
        label: "Representative Assignment",
        group: "Hearings",
      },
      { key: "assignment_status", label: "Assignment Status", group: "Hearings" },
      { key: "phi_sheet_complete", label: "PHI Sheet", group: "Hearings" },
      { key: "manner_of_appearance", label: "MOA", group: "Hearings" },
      { key: "hearing_decision_status", label: "Decision Status", group: "Hearings" },
      { key: "claimant_link", label: "Claimant Link", group: "Hearings" },
      { key: "chronicle_link", label: "Chronicle Link", group: "Hearings" },
      { key: "ovh_link", label: "OVH Link", group: "Hearings" },
      // — Rep Docs / Brief —
      { key: "rep_docs_complete", label: "Rep Docs Complete", group: "Rep Docs" },
      {
        key: "rep_docs_assigned_to",
        label: "Rep Docs Assigned To",
        group: "Rep Docs",
      },
      {
        key: "fee_agreement_complete",
        label: "Fee Agreement Complete",
        group: "Rep Docs",
      },
      { key: "brief_assigned_to", label: "Brief Assigned To", group: "Rep Docs" },
      // — MR team —
      { key: "mr_team_id", label: "MR Team", group: "MR" },
      { key: "medical_record_status", label: "MR Status", group: "MR" },
      { key: "medical_record_link", label: "MR Worksheet Link", group: "MR" },
      { key: "rfc_status", label: "RFC Status", group: "MR" },
      { key: "five_day_notice", label: "5-Day Notice", group: "MR" },
      { key: "task_assigned", label: "Task Assigned", group: "MR" },
      // — Post HRG —
      { key: "post_hrg_review", label: "Post HRG Review", group: "Post HRG" },
      { key: "post_hrg_deadline", label: "Post HRG Deadline", group: "Post HRG" },
      { key: "post_hrg_notes", label: "Post HRG Notes", group: "Post HRG" },
      {
        key: "post_hrg_dev_status",
        label: "Post HRG Dev Status",
        group: "Post HRG",
      },
      { key: "post_hrg_report", label: "Post HRG Report", group: "Post HRG" },
      // — Bulk Actions —
      // `bulk_select` is the MASTER toggle (controls the row + select-all
      // checkboxes). The 6 per-button keys gate individual entries on the
      // floating bulk-action toolbar that appears after rows are selected.
      // The modal renders the per-button rows disabled when bulk_select is
      // off — see user-access-modal.tsx for the nested UX.
      {
        key: "bulk_select",
        label: "Row Selection Checkboxes (master)",
        group: "Bulk Actions",
      },
      {
        key: "bulk_auto_assign",
        label: "Auto-Assign Selected",
        group: "Bulk Actions",
      },
      {
        key: "bulk_add_to_post_hrg",
        label: "Add Selected to Post HRG",
        group: "Bulk Actions",
      },
      {
        key: "bulk_unassign",
        label: "Unassign Selected",
        group: "Bulk Actions",
      },
      {
        key: "bulk_archive",
        label: "Archive Selected",
        group: "Bulk Actions",
      },
      {
        key: "bulk_delete",
        label: "Delete Selected",
        group: "Bulk Actions",
      },
      {
        key: "bulk_email_selected",
        label: "Email Selected",
        group: "Bulk Actions",
      },
    ],
  },
  // ── Medical Records (MR Pivot) ────────────────────────────────────────
  // Per-field whitelists already exist in MR_PIVOT_EDITABLE — see roles.ts.
  {
    key: "medical_records",
    label: "Medical Records (MR Pivot)",
    fields: [
      { key: "mr_team_id", label: "MR Team Assignment" },
      { key: "medical_record_status", label: "MR Status" },
      { key: "medical_record_link", label: "MR Worksheet Link" },
      { key: "hearing_decision_status", label: "Decision Status" },
      { key: "manner_of_appearance", label: "MOA" },
      { key: "five_day_notice", label: "5-Day Notice" },
      { key: "claimant_link", label: "Claimant Link" },
      { key: "task_assigned", label: "Task Assigned" },
      { key: "credited", label: "Credited" },
    ],
  },
  // ── Post HRG Development ───────────────────────────────────────────────
  // Today: page-level access only — anyone on the page can edit anything.
  // The override layer adds per-user, per-field control.
  {
    key: "post_hrg_development",
    label: "Post HRG Development",
    fields: [
      { key: "indicator", label: "Indicator", group: "Status" },
      { key: "type_of_docs_needed", label: "Docs Needed", group: "Status" },
      { key: "person_responsible", label: "Responsible", group: "Status" },
      {
        key: "em_sent_task_created",
        label: "EM / Task Created",
        group: "Status",
      },
      { key: "ext_letter_sent", label: "EXT Letter Sent", group: "Status" },
      { key: "status", label: "Status", group: "Status" },
      { key: "deadline", label: "Deadline", group: "Dates" },
      { key: "new_due_date", label: "New Due Date", group: "Dates" },
      { key: "requirements", label: "Requirements", group: "Notes" },
      { key: "remarks", label: "Remarks", group: "Notes" },
      { key: "details", label: "Details", group: "Notes" },
    ],
  },
  // ── Representative Docs ────────────────────────────────────────────────
  // Today: page-level access only.
  {
    key: "representative_docs",
    label: "Representative Docs",
    fields: [
      { key: "assigned_to", label: "Assigned To", group: "Assignment" },
      { key: "oho_assigned_to", label: "OHO Assigned To", group: "Assignment" },
      { key: "overall_status", label: "Overall Status", group: "Assignment" },
      { key: "uploaded_noh", label: "Uploaded NOH", group: "Workflow" },
      {
        key: "sent_repdocs_to_cl",
        label: "Sent RepDocs to CL",
        group: "Workflow",
      },
      { key: "repdocs_signed", label: "RepDocs Signed", group: "Workflow" },
      { key: "contact_ltr", label: "Contact Letter", group: "Workflow" },
      { key: "repdocs_split", label: "RepDocs Split", group: "Workflow" },
      {
        key: "repdocs_uploaded_chronicle",
        label: "Uploaded to Chronicle",
        group: "Workflow",
      },
      {
        key: "oho_confirmation",
        label: "OHO Confirmation",
        group: "Workflow",
      },
      { key: "checker_calendar", label: "Checker — Calendar", group: "Checker" },
      {
        key: "checker_chronicle_claim",
        label: "Checker — Chronicle / Claim",
        group: "Checker",
      },
      { key: "checker_noh", label: "Checker — NOH", group: "Checker" },
      {
        key: "checker_contact_ltr",
        label: "Checker — Contact Letter",
        group: "Checker",
      },
    ],
  },
  // ── RFC Documents ─────────────────────────────────────────────────────
  // Action-style toggles (not per-DB-field) — gate the high-leverage
  // workflow operations on the RFC page.
  {
    key: "rfc",
    label: "RFC Documents",
    fields: [
      { key: "create_entry", label: "Create RFC Entry", group: "Entries" },
      { key: "edit_entry", label: "Edit RFC Entry", group: "Entries" },
      { key: "delete_entry", label: "Delete RFC Entry", group: "Entries" },
      { key: "update_status", label: "Update RFC Status", group: "Workflow" },
      { key: "assign_team", label: "Assign MR Team", group: "Assignment" },
    ],
  },
  // ── Patient Portal ────────────────────────────────────────────────────
  // Same action-style toggle approach as RFC. `set_approval` is intentionally
  // NOT listed here — it has its own tighter role gate (canSetApproval =
  // system_admin / admin / mr_admin only) enforced both client- and
  // server-side, and is not currently admin-overridable.
  {
    key: "patient_portal",
    label: "Patient Portal",
    fields: [
      { key: "create_entry", label: "Create Portal Entry", group: "Entries" },
      { key: "edit_entry", label: "Edit Portal Entry", group: "Entries" },
      { key: "delete_entry", label: "Delete Portal Entry", group: "Entries" },
      {
        key: "assign_specialist",
        label: "Assign MR Specialist",
        group: "Assignment",
      },
    ],
  },
];

export function getCatalogPage(
  pageKey: FieldAccessPageKey,
): FieldAccessPage | undefined {
  return FIELD_ACCESS_CATALOG.find((p) => p.key === pageKey);
}

// [HSLD-13-ST26] Moved here from field-access.ts so the server and the
// access window share one rule (field-access.ts re-exports it).
// Per-page role-default resolvers. Add a branch when wiring a new page.
export function resolveRoleDefault(
  role: UserRole,
  pageKey: FieldAccessPageKey,
  fieldKey: string,
): boolean {
  switch (pageKey) {
    case "dashboard":
      return canEditField(role, fieldKey);
    case "medical_records":
      // MR pivot has explicit per-field whitelists in MR_PIVOT_EDITABLE.
      // Anything not in the map = not editable on the pivot.
      return (MR_PIVOT_EDITABLE[fieldKey] ?? []).includes(role);
    case "post_hrg_development":
      // Requirements and record_type are admin-only. Requirements matches
      // ROLES_CAN_EDIT_REQUIREMENTS in post-hrg-review-modal.tsx (system/admin
      // curate the formal block). record_type is admin-only because mistagging
      // shifts the row's downstream behavior (MR rows feed the dashboard
      // sync), and correcting it is an admin-supervised operation.
      if (fieldKey === "requirements" || fieldKey === "record_type")
        return role === "system_admin" || role === "admin";
      // Other fields: page-level access only — anyone on the page can edit.
      return PAGE_ACCESS.post_hrg_development.includes(role);
    case "representative_docs":
      // Same flat model as PHD.
      return PAGE_ACCESS.representative_docs.includes(role);
    case "rfc":
      // Action-style keys mirror RFC_PAGE_ACTIONS in roles.ts so default
      // behavior is identical to what existed before the override layer.
      switch (fieldKey) {
        case "create_entry":
          return [
            "system_admin",
            "admin",
            "manager",
            "mr_admin",
            "mr_lead",
          ].includes(role);
        case "edit_entry":
          return [
            "system_admin",
            "admin",
            "manager",
            "mr_admin",
            "mr_lead",
            "mr_agent",
          ].includes(role);
        case "delete_entry":
          return ["system_admin", "admin", "manager"].includes(role);
        case "update_status":
          return [
            "system_admin",
            "admin",
            "manager",
            "mr_admin",
            "mr_lead",
            "mr_agent",
          ].includes(role);
        case "assign_team":
          // Mirror of canAssignTeam in deriveRfcPermissions (types.ts).
          return [
            "system_admin",
            "admin",
            "manager",
            "mr_admin",
            "mr_lead",
          ].includes(role);
        default:
          return false;
      }
    case "patient_portal":
      // Mirrors derivePortalPermissions in patient-portal/types.ts so the
      // role default is identical to today's behavior.
      switch (fieldKey) {
        case "create_entry":
        case "edit_entry":
          // canEdit list
          return [
            "system_admin",
            "admin",
            "manager",
            "mr_admin",
            "mr_lead",
            "mr_agent",
            "hearings_admin",
          ].includes(role);
        case "delete_entry":
          // canManage list — excludes mr_agent
          return [
            "system_admin",
            "admin",
            "manager",
            "mr_admin",
            "mr_lead",
            "hearings_admin",
          ].includes(role);
        case "assign_specialist":
          // canAssignSpecialist list — includes mr_agent, excludes hearings_admin
          return [
            "system_admin",
            "admin",
            "manager",
            "mr_admin",
            "mr_lead",
            "mr_agent",
          ].includes(role);
        default:
          return false;
      }
    default:
      return false;
  }
}
