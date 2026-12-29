"use client";

import {
  useState,
  memo,
  useCallback,
  useMemo,
  useTransition,
  useRef,
  useEffect,
  useLayoutEffect,
} from "react";
import { resolveFieldAccess } from "@/lib/field-access";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Download,
  Search,
  X,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MoreHorizontal,
  Eye,
  Pencil,
  Trash2,
  MessageSquare,
  CalendarClock,
  AlertTriangle as AlertTriangleIcon,
  X as XIcon,
  ClipboardList,
  BarChart3,
  Link2,
  Archive,
  ArchiveRestore,
  RefreshCw,
  History,
  Copy,
  Check,
} from "lucide-react";
import { cn, keyActivate, ariaSort } from "@/lib/utils";
import {
  HEARING_CHECKBOX_FIELDS,
  isHearingCheckboxField,
  type HearingCheckboxField,
} from "@/lib/hearing-checkboxes";
import { convertToEST } from "@/lib/timezone";
import { StatCard, StatCardGrid } from "@/components/stat-card";
import {
  canManage,
  canSeeAdminButtons,
  canSeeActivityLog,
  canSeeRepStats,
  canSeeCsvCompare,
  canSeeRepFilter,
  canSeeNextUnassigned,
  canExport,
  getVisibleColumns,
  type UserRole,
} from "@/lib/roles";
import { AppHeader } from "@/components/layout/app-header";
import { DashboardNav } from "@/components/layout/dashboard-nav";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AddHearingModal,
  EmailAllModal,
  AutoAssignModal,
  UnassignAllModal,
  ActivityLogModal,
  RepStatsModal,
} from "@/components/modals";
import { PAGE_ACTION_SCOPES } from "@/lib/activity-avatar";
import { CsvCompareModal } from "@/components/modals/csv-compare-modal";
import { CasewellCompareModal } from "@/components/modals/casewell-compare-modal";
import { CasewellCheckModal } from "@/components/modals/casewell-check-modal";
import { RescheduledHistoryModal } from "@/components/modals/rescheduled-history-modal";
import { AddToPostHrgModal } from "@/components/modals/add-to-post-hrg-modal";
import { PostHrgReviewModal } from "@/components/modals/post-hrg-review-modal";
import { RepHistoryModal } from "@/components/modals/rep-history-modal";
import { HearingAuditTrailModal } from "@/components/modals/hearing-audit-trail-modal";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  updateHearing,
  deleteHearing,
  bulkUnassignHearings,
  autoAssignSingle,
  fetchHearingsPage,
  bulkAutoAssignSelected,
  bulkEmailSelected,
  exportHearingsCsv,
  archiveHearings,
  getArchivedHearings,
  getArchivedHearingsCount,
  unarchiveHearing,
  fetchDashboardStats,
} from "./actions";
import type { ArchivedHearingRow } from "./actions";
import type {
  HearingRow,
  RepRow,
  MrTeamRow,
  ConfigOptionRow,
  RepDocsAssigneeRow,
  NextUnassignedRow,
  RepWithCount,
  DashboardStats,
} from "./actions";
import { todayInNewYork, ymdLocal } from "@/lib/timezone";
import { isLight } from "@/lib/option-color";
import { EscapeToClose } from "@/hooks/use-escape-key";

// ── Types ──
interface HearingFilters {
  search: string;
  dateFrom: string;
  dateTo: string;
  month: string;
  year: string;
  repId: string;
  decisionStatus: string;
  mrTeamId: string;
  medicalRecordStatus: string;
  assignmentStatus: string;
  datePreset: string;
  /** When true, show only hearings with no chronicle_link populated. */
  noChronicleLink: boolean;
  /** When true, show only hearings with no claimant_link populated.
   * (Column is named claimant_link in the DB; surfaced as "MyCase" in the UI.) */
  noMyCaseLink: boolean;
}
const EMPTY_FILTERS: HearingFilters = {
  search: "",
  dateFrom: "",
  dateTo: "",
  month: "",
  year: "",
  repId: "",
  decisionStatus: "",
  mrTeamId: "",
  medicalRecordStatus: "",
  assignmentStatus: "",
  datePreset: "",
  noChronicleLink: false,
  noMyCaseLink: false,
};
type HearingBoolField = HearingCheckboxField;
type UpdateValue = string | number | boolean | null;
interface PostHrgNote {
  user: string;
  date: string;
  note: string;
}

function parseNotes(raw: string | null): PostHrgNote[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return raw ? [{ user: "System", date: "", note: raw }] : [];
    }
    // Normalize both formats into a single shape:
    // Format A: { user, date, note }
    // Format B: { author/author_name, created_at, content }
    return parsed.map((item: Record<string, unknown>) => ({
      user: String(item.user ?? item.author ?? item.author_name ?? "Unknown"),
      date: String(item.date ?? item.created_at ?? ""),
      note: String(item.note ?? item.content ?? ""),
    }));
  } catch {
    return raw ? [{ user: "System", date: "", note: raw }] : [];
  }
}

// ── MR Worksheet Link cell — link + edit button ──
function MrLinkCell({
  hearing,
  editable,
  onSave,
}: {
  hearing: HearingRow;
  editable?: boolean;
  onSave?: (id: number, field: string, value: UpdateValue) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(hearing.medical_record_link || "");
  const handleSave = () => {
    if (onSave) onSave(hearing.id, "medical_record_link", url.trim() || null);
    setEditing(false);
  };
  return (
    <>
      <div className="flex items-center gap-1">
        {hearing.medical_record_link ? (
          <a
            href={hearing.medical_record_link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center text-blue-600 hover:text-blue-800 dark:text-blue-400"
          >
            <ExternalLink className="h-3 w-3" />
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        )}
        {editable && (
          <button
            onClick={() => {
              setUrl(hearing.medical_record_link || "");
              setEditing(true);
            }}
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-blue-600 hover:bg-muted"
            title="Edit MR Worksheet link"
          >
            {hearing.medical_record_link ? (
              <Pencil className="h-2.5 w-2.5" />
            ) : (
              <Link2 className="h-2.5 w-2.5" />
            )}
          </button>
        )}
      </div>
      {editing &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
            onClick={() => setEditing(false)}
          >
            <div
              className="w-full max-w-md rounded-lg border bg-card p-4 shadow-lg space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-semibold">
                MR Worksheet Link — {hearing.claimant}
              </h3>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-md border bg-transparent px-3 py-2 text-xs focus:border-ring focus:outline-none"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSave();
                  if (e.key === "Escape") setEditing(false);
                }}
              />
              <div className="flex justify-end gap-2">
                {hearing.medical_record_link && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-xs text-destructive"
                    onClick={() => {
                      if (onSave)
                        onSave(hearing.id, "medical_record_link", null);
                      setEditing(false);
                    }}
                  >
                    Remove Link
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs"
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </Button>
                <Button size="sm" className="text-xs" onClick={handleSave}>
                  Save
                </Button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

// ── Color maps ──
const SEL =
  "h-8 rounded-md border border-input bg-card px-2 text-xs cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring";
const SEL_SM =
  "h-7 rounded-md border border-input bg-card px-2 text-xs cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring";

// Press-feel class for action buttons — standard Tailwind values, targeted transition
const BTN_PRESS =
  "active:scale-95 active:brightness-90 transition-transform duration-75";

const FIELD_LABELS: Record<string, string> = {
  assigned_rep_id: "Representative",
  mr_team_id: "Medical Team",
  hearing_decision_status: "Decision",
  medical_record_status: "MR Status",
  brief_assigned_to: "Brief",
  rep_docs_assigned_to: "Docs Assigned",
  rfc_status: "RFC",
  manner_of_appearance: "MOA",
  assignment_status: "Status",
  task_assigned: "Task Assigned",
  rep_docs_complete: "Rep Docs",
  fee_agreement_complete: "Fee Agreement",
  five_day_notice: "5-Day Notice",
  phi_sheet_complete: "PHI Sheet",
  post_hrg_report: "Post HRG Report",
  post_hrg_review: "Post HRG Review",
  post_hrg_notes: "Post HRG Notes",
  post_hrg_deadline: "Post HRG Deadline",
  post_hrg_dev_status: "Post Hrg Dev Status",
  post_hrg_requirements: "Post HRG Requirements",
  claimant: "Claimant",
  chronicle_link: "Chronicle Link",
  hearing_date: "Hearing Date",
  hearing_time: "Hearing Time",
  alj: "ALJ",
  city: "City",
  state: "State",
};

// ── Safe date parsing (avoids UTC midnight → local timezone day shift) ──
function parseDate(dateStr: string): Date {
  // "2026-05-01" → Date at noon UTC so it stays May 1 in any timezone
  return new Date(dateStr + "T12:00:00");
}
function fmtDate(dateStr: string, opts?: Intl.DateTimeFormatOptions): string {
  return parseDate(dateStr).toLocaleDateString(
    "en-US",
    opts || { month: "short", day: "numeric", year: "2-digit" },
  );
}

// Date 14 days before the hearing date — surfaced in the dashboard's "14d Mark"
// column so the team can see the prep deadline at a glance.
function fmtMinus14(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  const d = parseDate(dateStr);
  if (isNaN(d.getTime())) return "";
  d.setDate(d.getDate() - 14);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "2-digit",
  });
}

function fmtTime(timeStr: string | null | undefined): string {
  if (!timeStr) return "";
  const parts = timeStr.slice(0, 5).split(":");
  if (parts.length !== 2) return timeStr;
  let h = parseInt(parts[0], 10);
  const m = parts[1];
  const ampm = h >= 12 ? "PM" : "AM";
  if (h > 12) h -= 12;
  if (h === 0) h = 12;
  return `${h}:${m} ${ampm}`;
}
// function getDateMonth(dateStr: string): number {
//   return parseDate(dateStr).getMonth();
// }
// function getDateYear(dateStr: string): number {
//   return parseDate(dateStr).getFullYear();
// }
// Decision colors — hex values matching old PHP dashboard for inline styles on <select>
const DECISION_HEX: Record<string, { bg: string; color: string }> = {
  Scheduled: { bg: "#e9d5ff", color: "#6b21a8" },
  "Post HRG Review/ Dev": { bg: "#fef9c3", color: "#854d0e" },
  "Fully Favorable": { bg: "#bbf7d0", color: "#065f46" },
  "Partially Favorable": { bg: "#bbf7d0", color: "#065f46" },
  Favorable: { bg: "#bbf7d0", color: "#065f46" },
  Unfavorable: { bg: "#fecaca", color: "#991b1b" },
  "Pending Decision": { bg: "#fef08a", color: "#854d0e" },
  Pending: { bg: "#fef08a", color: "#854d0e" },
  Continued: { bg: "#a5f3fc", color: "#155e75" },
  "OTR AT HRG": { bg: "#86efac", color: "#065f46" },
  Dismissed: { bg: "#fecaca", color: "#991b1b" },
  // All withdrawal-related statuses = red
  "GOOD CAUSE LTR TO CLMT": { bg: "#fecaca", color: "#991b1b" },
  "WD CLMT DECEASED": { bg: "#fecaca", color: "#991b1b" },
  Dismissal: { bg: "#fecaca", color: "#991b1b" },
  "Withdrawal - No Contact": { bg: "#fecaca", color: "#991b1b" },
  "Withdrawal - SGA": { bg: "#fecaca", color: "#991b1b" },
  "Withdrawal - Client Terminated Rep": { bg: "#fecaca", color: "#991b1b" },
  "Withdrawal - In-Person": { bg: "#fecaca", color: "#991b1b" },
  "Withdrawal - Client Working/ Doing Better/WD Hrg Req": {
    bg: "#fecaca",
    color: "#991b1b",
  },
  "Withdrawal - UFD": { bg: "#fecaca", color: "#991b1b" },
  "Withdrawal - Receiving Benefits": { bg: "#fecaca", color: "#991b1b" },
  "Withdrawal - Misc": { bg: "#fecaca", color: "#991b1b" },
};
const DECISION_COLORS: Record<string, string> = {
  "Fully Favorable":
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400",
  "Partially Favorable":
    "bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-400",
  Unfavorable: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400",
  Dismissed:
    "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400",
  Pending: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400",
  "Pending Decision":
    "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400",
  Scheduled: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  "Post HRG Review/ Dev":
    "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400",
  Continued:
    "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400",
  "OTR AT HRG":
    "bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-400",
};
const ENGAGEMENT_COLORS: Record<string, string> = {
  white: "#e5e7eb",
  green: "#22c55e",
  yellow: "#eab308",
  black: "#111827",
};
const ENGAGEMENT_OPTIONS = [
  { value: "white", label: "Default" },
  { value: "green", label: "Keep Engaged" },
  { value: "yellow", label: "No Contact" },
  { value: "black", label: "Withdraw" },
];
const MR_STATUS_COLORS: Record<string, string> = {
  Complete:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400",
  "In Progress":
    "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400",
  Pending:
    "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400",
  Missing: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400",
};
// Build per-option hex colours from config (Settings → status options). Keyed by
// option_value → {bg, color}; text colour is chosen by perceived brightness. This
// lets the Decision / MR Status columns inherit the same colours as the Medical
// Records page and the Hearings modal — single source of truth in config_options.
function buildOptionHexColors(
  configOptions: ConfigOptionRow[],
  optionType: string,
): Record<string, { bg: string; color: string }> {
  const map: Record<string, { bg: string; color: string }> = {};
  for (const o of configOptions) {
    if (o.option_type !== optionType || !o.option_color) continue;
    const hex = o.option_color.replace("#", "");
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) continue;
    map[o.option_value] = {
      bg: `#${hex}`,
      color: isLight(hex) ? "#1f2937" : "#ffffff",
    };
  }
  return map;
}
const TEAM_COLORS: Record<string, string> = {
  blue: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400",
  orange:
    "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400",
  green:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400",
  yellow:
    "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400",
  purple:
    "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400",
};
const RFC_COLORS: Record<string, string> = {
  Sent: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400",
  Received: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400",
};
const MOA_COLORS: Record<string, string> = {
  "Get Phone Permission":
    "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400",
  "Case is Ready":
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400",
  "In Person Florida":
    "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400",
  Phone:
    "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400",
  OVH: "bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-400",
};

function StatusBadge({
  value,
  colorMap,
  hexColorMap,
}: {
  value: string | null;
  colorMap: Record<string, string>;
  hexColorMap?: Record<string, { bg: string; color: string }>;
}) {
  if (!value) return <span className="text-xs text-muted-foreground">-</span>;
  const hex = hexColorMap?.[value];
  return (
    <span
      style={hex ? { backgroundColor: hex.bg, color: hex.color } : undefined}
      className={cn(
        "inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-[10px] font-semibold",
        !hex && (colorMap[value] || "bg-muted text-muted-foreground"),
      )}
    >
      {value}
    </span>
  );
}
function TeamBadge({
  name,
  color,
}: {
  name: string | null;
  color: string | null;
}) {
  if (!name) return <span className="text-xs text-muted-foreground">-</span>;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-[10px] font-semibold",
        TEAM_COLORS[color || ""] || "bg-muted text-muted-foreground",
      )}
    >
      {name}
    </span>
  );
}

// ── Inline components ──
// Compact date for the checkbox stamp — "May 7, 26" (matches representative-docs).
function fmtCheckStamp(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "2-digit",
  });
}

function InlineCheck({
  checked,
  onToggle,
  editable = true,
  color = "green",
  stampedAt,
}: {
  checked: boolean;
  onToggle: (v: boolean) => void;
  editable?: boolean;
  color?: "green" | "purple";
  /** Completion timestamp — shown under the checkbox when checked. */
  stampedAt?: string | null;
}) {
  const accent = color === "purple" ? "accent-purple-600" : "accent-green-600";
  const stamp = checked ? fmtCheckStamp(stampedAt) : "";
  return (
    <div className="flex flex-col items-center justify-center gap-0.5 leading-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          if (editable) onToggle(e.target.checked);
        }}
        readOnly={!editable}
        className={cn(
          "h-4 w-4 rounded",
          accent,
          editable ? "cursor-pointer" : "cursor-default pointer-events-none",
        )}
      />
      {stamp && (
        <span className="text-[9px] leading-none text-muted-foreground tabular-nums">
          {stamp}
        </span>
      )}
    </div>
  );
}

function InlineDropdown({
  value,
  options,
  onSave,
  editable,
  colorMap,
  hexColorMap,
  placeholder = "-",
}: {
  value: string | number | null;
  options: { value: string; label: string }[];
  onSave: (v: string | null) => void;
  editable: boolean;
  colorMap?: Record<string, string>;
  hexColorMap?: Record<string, { bg: string; color: string }>;
  placeholder?: string;
}) {
  if (!editable) {
    const display =
      options.find((o) => o.value === String(value ?? ""))?.label ||
      (value ? String(value) : null);
    if (colorMap && display)
      return <StatusBadge value={display} colorMap={colorMap} />;
    return (
      <span className="text-xs text-muted-foreground">
        {display || placeholder}
      </span>
    );
  }
  const currentLabel =
    options.find((o) => o.value === String(value ?? ""))?.label || null;
  const currentColor = colorMap && currentLabel ? colorMap[currentLabel] : null;
  const currentHex =
    hexColorMap && currentLabel ? hexColorMap[currentLabel] : null;

  return (
    <select
      value={value != null ? String(value) : ""}
      onChange={(e) => onSave(e.target.value || null)}
      style={
        currentHex
          ? { backgroundColor: currentHex.bg, color: currentHex.color }
          : undefined
      }
      className={cn(
        "h-6 w-full rounded border px-1 text-[11px] font-semibold cursor-pointer transition-colors",
        "focus:outline-none focus:ring-1 focus:ring-blue-400",
        currentHex
          ? "border-current"
          : currentColor
            ? cn(currentColor, "border-current")
            : "border-transparent hover:border-border text-foreground bg-card",
      )}
    >
      <option value="" style={{ backgroundColor: "white", color: "#333" }}>
        {placeholder}
      </option>
      {options.map((o) => (
        <option
          key={o.value}
          value={o.value}
          style={{ backgroundColor: "white", color: "#333" }}
        >
          {o.label}
        </option>
      ))}
    </select>
  );
}
// ── Rep badge (read-only, colored by type — matches old dashboard) ──
const REP_BADGE_COLORS: Record<string, string> = {
  "in-house":
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  internal_advocates:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  contract:
    "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  external_advocates:
    "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
};

function RepBadge({ hearing }: { hearing: HearingRow }) {
  if (hearing.assigned_rep_id && hearing.rep_name) {
    const isInternal =
      hearing.rep_type === "in-house" ||
      hearing.rep_type === "internal_advocates";
    const icon = isInternal ? "🏠" : "📋";
    const colorClass =
      REP_BADGE_COLORS[hearing.rep_type || ""] ||
      "bg-muted text-muted-foreground";
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold",
          colorClass,
        )}
      >
        {icon} {hearing.rep_name}
      </span>
    );
  }
  if (hearing.assignment_status === "wd_never_assigned") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
        📋 WD - Never Assigned
      </span>
    );
  }
  if (hearing.assignment_status === "withdrawal") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-800 dark:bg-red-900/40 dark:text-red-300">
        🚫 Withdrawal
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-800 dark:bg-red-900/40 dark:text-red-300">
      —
    </span>
  );
}

// ── Actions menu (context-sensitive like old dashboard) ──
// ── Withdrawal types (matches old dashboard) ──
const WITHDRAWAL_TYPES = [
  "Withdrawal",
  "Withdrawal - No Contact",
  "Withdrawal - SGA",
  "Withdrawal - Client Terminated Rep",
  "Withdrawal - In-Person",
  "Withdrawal - Client Working/ Doing Better/WD Hrg Req",
  "Withdrawal - UFD",
  "Withdrawal - Receiving Benefits",
  "Withdrawal - Misc",
];

// ── Inline rep-assignment cell ────────────────────────────────────────────
// Replaces the static RepBadge in the Representative column with self-service
// controls: assign / change / unassign / withdraw without opening the ⋯ menu.
//   • Unassigned  → "+ Assign" button → popover (Auto-Assign / rep picker /
//                   Withdrawal)
//   • Assigned    → rep badge + caret → menu (Change Rep / Unassign /
//                   Withdrawal)
//   • Withdrawn   → status badge + caret → menu (Assign a Rep / Clear Status)
// Editability is fully driven by `editable`, which the parent resolves via
// resolveFieldAccess (role default + per-user override from the Access
// Overrides modal). Users without edit access fall back to a plain badge.
function RepCell({
  hearing,
  representatives,
  editable,
  onUpdate,
  onAutoAssign,
}: {
  hearing: HearingRow;
  representatives: RepRow[];
  /** Resolved from resolveFieldAccess(role, "dashboard", "assigned_rep_id",
   *  overrides). Already factors in role defaults + per-user overrides from
   *  the Access Overrides modal — RepCell must use this, not its own
   *  hardcoded role check, otherwise overrides are silently ignored. */
  editable: boolean;
  onUpdate: (id: number, field: string, value: UpdateValue) => void;
  onAutoAssign: (id: number) => void;
}) {
  const canEdit = editable;
  const isAssigned = !!hearing.assigned_rep_id;
  const hasStatus = !!hearing.assignment_status && !isAssigned;

  const btnRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<
    null | "assign" | "menu" | "withdrawal" | "changeRep"
  >(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  // Anchor the popover directly below the trigger button. We don't guess the
  // popover height here — a useLayoutEffect below measures the rendered
  // popover and nudges it up only if it actually overflows the viewport.
  // (The old approach guessed a fixed height and flipped up by that guess,
  // which slammed short menus to the top of the screen.)
  const goTo = (next: NonNullable<typeof view>) => {
    if (btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const left = Math.min(Math.max(8, r.left), window.innerWidth - 296);
      setPos({ top: r.bottom + 4, left });
    }
    setView(next);
  };
  const close = () => setView(null);

  // After the popover renders (or switches sub-views), measure it; if its
  // bottom would spill past the viewport, pull it up just enough to fit.
  useLayoutEffect(() => {
    if (!view || !popoverRef.current) return;
    const rect = popoverRef.current.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 8) {
      setPos((p) => ({
        ...p,
        top: Math.max(8, window.innerHeight - 8 - rect.height),
      }));
    }
  }, [view]);

  const assignRep = (repId: number) => {
    onUpdate(hearing.id, "assigned_rep_id", repId);
    // Defensive cleanup — only fire when there's actually a status to clear
    // (e.g. reassigning a previously-withdrawn hearing). Skipping the no-op
    // write keeps the activity log from showing a misleading "Set Assignment
    // Status to 'cleared'" entry right after every rep assignment.
    if (hearing.assignment_status) {
      onUpdate(hearing.id, "assignment_status", null);
    }
    close();
  };
  const unassign = () => {
    onUpdate(hearing.id, "assigned_rep_id", null);
    close();
  };
  const clearStatus = () => {
    onUpdate(hearing.id, "assignment_status", null);
    onUpdate(hearing.id, "assigned_rep_id", null);
    // A UI withdrawal also stamps hearing_decision_status with the withdrawal
    // type, so clearing the status must clear that too — otherwise a stale
    // "Withdrawal - …" decision lingers. Only cleared when the decision is
    // actually withdrawal-flavored, so a legitimate non-withdrawal decision
    // (e.g. Favorable) is left untouched.
    if (
      (hearing.hearing_decision_status || "")
        .toLowerCase()
        .startsWith("withdrawal")
    ) {
      onUpdate(hearing.id, "hearing_decision_status", null);
    }
    close();
  };
  const doWithdrawal = (type: string) => {
    onUpdate(hearing.id, "assignment_status", "withdrawal");
    onUpdate(hearing.id, "hearing_decision_status", type);
    // Withdrawal supersedes the rep assignment — clear it so the row reads
    // as withdrawn. Without this, an assigned hearing keeps assigned_rep_id,
    // RepBadge still shows the rep (assigned check wins), and the
    // withdrawn-state menu / Clear Status never surface.
    if (hearing.assigned_rep_id) {
      onUpdate(hearing.id, "assigned_rep_id", null);
    }
    close();
  };
  const wdNeverAssigned = () => {
    onUpdate(hearing.id, "assignment_status", "wd_never_assigned");
    // "Never assigned" can't coexist with a rep — clear any assignment.
    if (hearing.assigned_rep_id) {
      onUpdate(hearing.id, "assigned_rep_id", null);
    }
    close();
  };

  if (!canEdit) return <RepBadge hearing={hearing} />;

  // Same grouping as the rep stats and auto-assign modal: in-house reps are
  // internal, contract reps are external.
  const internalReps = representatives.filter(
    (r) =>
      r.is_active &&
      (r.rep_type === "internal_advocates" || r.rep_type === "in-house"),
  );
  const externalReps = representatives.filter(
    (r) =>
      r.is_active &&
      (r.rep_type === "external_advocates" || r.rep_type === "contract"),
  );

  const repSelect = (
    <select
      className="h-9 w-full rounded border bg-card px-2 text-sm"
      autoFocus
      defaultValue=""
      onChange={(e) => {
        if (e.target.value) assignRep(Number(e.target.value));
      }}
    >
      <option value="">Select representative…</option>
      <optgroup label="Internal">
        {internalReps.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </optgroup>
      <optgroup label="External">
        {externalReps.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </optgroup>
    </select>
  );

  const subtitle = `${hearing.claimant} — ${fmtDate(hearing.hearing_date, {
    month: "short",
    day: "numeric",
  })}`;

  const menuItem =
    "flex w-full items-center gap-2 px-3 py-1.5 text-xs text-left hover:bg-muted/50 transition-colors";

  return (
    <>
      {/* Trigger */}
      {isAssigned || hasStatus ? (
        <div className="flex items-center gap-1">
          <RepBadge hearing={hearing} />
          <button
            ref={btnRef}
            onClick={() => goTo("menu")}
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            title="Assignment options"
          >
            <ChevronDown className="h-3 w-3" />
          </button>
        </div>
      ) : (
        <button
          ref={btnRef}
          onClick={() => goTo("assign")}
          className="inline-flex items-center gap-1 rounded-md border border-dashed px-2 py-0.5 text-[10px] font-semibold text-muted-foreground hover:border-primary hover:text-primary transition-colors"
        >
          + Assign
        </button>
      )}

      {/* Popover */}
      {view &&
        createPortal(
          <>
            <div className="fixed inset-0 z-100" onClick={close} />
            <EscapeToClose onClose={close} />
            <div
              ref={popoverRef}
              className="fixed z-101 max-h-[calc(100vh-16px)] overflow-y-auto rounded-lg border bg-card shadow-xl"
              style={{ top: pos.top, left: pos.left }}
            >
              {/* Assigned / Withdrawn menu */}
              {view === "menu" && (
                <div className="w-44 py-1">
                  {isAssigned && (
                    <>
                      <button
                        className={menuItem}
                        onClick={() => goTo("changeRep")}
                      >
                        🔄 Change Rep
                      </button>
                      <button className={menuItem} onClick={unassign}>
                        ✖ Unassign
                      </button>
                      <button
                        className={menuItem}
                        onClick={() => goTo("withdrawal")}
                      >
                        🚫 Withdrawal
                      </button>
                    </>
                  )}
                  {hasStatus && (
                    <>
                      <button
                        className={menuItem}
                        onClick={() => goTo("changeRep")}
                      >
                        📋 Assign a Rep
                      </button>
                      <button className={menuItem} onClick={clearStatus}>
                        ✖ Clear Status
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Assign popover (unassigned) */}
              {view === "assign" && (
                <div className="w-60 p-2">
                  <button
                    className={cn(menuItem, "rounded-md")}
                    onClick={() => {
                      onAutoAssign(hearing.id);
                      close();
                    }}
                  >
                    ⚡ Auto-Assign
                  </button>
                  <div className="my-1.5 border-t" />
                  <p className="px-1 pb-1 text-[10px] font-medium text-muted-foreground">
                    Assign representative
                  </p>
                  {repSelect}
                  <div className="my-1.5 border-t" />
                  <button
                    className={cn(menuItem, "rounded-md")}
                    onClick={() => goTo("withdrawal")}
                  >
                    🚫 Withdrawal
                  </button>
                </div>
              )}

              {/* Change / Assign rep */}
              {view === "changeRep" && (
                <div className="w-72 p-4">
                  <p className="mb-0.5 text-xs font-semibold">
                    📋 {isAssigned ? "Change Representative" : "Assign Representative"}
                  </p>
                  <p className="mb-2 text-[10px] text-muted-foreground">
                    {subtitle}
                  </p>
                  {repSelect}
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2 h-7 w-full text-xs"
                    onClick={close}
                  >
                    Cancel
                  </Button>
                </div>
              )}

              {/* Withdrawal type picker */}
              {view === "withdrawal" && (
                <div className="w-72 p-1">
                  <div className="px-3 py-2 border-b">
                    <p className="text-xs font-semibold">🚫 Withdrawal Type</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                      {subtitle}
                    </p>
                  </div>
                  {WITHDRAWAL_TYPES.map((wt) => (
                    <button
                      key={wt}
                      onClick={() => doWithdrawal(wt)}
                      className="flex w-full items-center px-3 py-1.5 text-xs text-left hover:bg-muted/50 rounded transition-colors"
                    >
                      {wt}
                    </button>
                  ))}
                  <div className="border-t mt-1 pt-1">
                    <button
                      onClick={wdNeverAssigned}
                      className="flex w-full items-center px-3 py-1.5 text-xs text-left hover:bg-muted/50 rounded font-medium text-amber-700"
                    >
                      WD - Never Assigned
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

// ── Actions menu (context-sensitive like old dashboard) ──
function ActionMenu({
  hearing,
  userRole,
  onDelete,
  onEdit,
}: {
  hearing: HearingRow;
  userRole: UserRole;
  /** Absent when the user lacks the bulk_delete right, so Delete isn't offered. [HSLD-13-ST27] */
  onDelete?: (id: number) => void;
  onEdit: (h: HearingRow) => void;
}) {
  // Record-level actions only — Edit/View, Activity Log, Delete. Rep
  // assignment (assign / change / unassign / withdraw) moved inline to the
  // Representative column via <RepCell>.
  const isActionAdmin = canManage(userRole);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showAuditTrail, setShowAuditTrail] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  // Keyboard users land on the first item when the menu opens. [HSLD-13-ST81]
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector("button")?.focus();
  }, [menuOpen]);

  const openMenu = () => {
    if (btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const menuH = 160; // estimated max menu height
      const spaceBelow = window.innerHeight - r.bottom;
      const top =
        spaceBelow < menuH ? Math.max(8, r.top - menuH) : r.bottom + 4;
      setPos({ top, left: Math.min(r.right, window.innerWidth - 200) });
    }
    setMenuOpen(true);
  };

  const menuAction = (fn: () => void) => () => {
    fn();
    setMenuOpen(false);
  };

  return (
    <>
      <Button
        ref={btnRef}
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        onClick={openMenu}
        aria-label="Row actions"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </Button>

      {/* Main menu — portal. Record-level actions only; rep assignment is
          handled inline in the Representative column via <RepCell>. */}
      {menuOpen &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-100"
              onClick={() => setMenuOpen(false)}
            />
            <EscapeToClose
              onClose={() => {
                setMenuOpen(false);
                btnRef.current?.focus();
              }}
            />
            <div
              ref={menuRef}
              className="fixed z-101 w-48 max-h-[calc(100vh-16px)] overflow-y-auto rounded-lg border bg-card py-1 shadow-xl"
              style={{ top: pos.top, left: pos.left - 192 }}
            >
              <button
                onClick={menuAction(() => onEdit(hearing))}
                className="flex w-full items-center px-3 py-1.5 text-xs hover:bg-muted/50"
              >
                {isActionAdmin ? (
                  <>
                    <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                  </>
                ) : (
                  <>
                    <Eye className="mr-2 h-3.5 w-3.5" /> View
                  </>
                )}
              </button>
              {userRole !== "rep" && (
                <button
                  onClick={menuAction(() => setShowAuditTrail(true))}
                  className="flex w-full items-center px-3 py-1.5 text-xs hover:bg-muted/50"
                >
                  📝 Activity Log
                </button>
              )}
              {isActionAdmin && onDelete && (
                <>
                  <div className="my-1 border-t" />
                  <button
                    onClick={menuAction(() => {
                      if (
                        confirm(
                          `Delete hearing #${hearing.id} (${hearing.claimant})?`,
                        )
                      )
                        onDelete?.(hearing.id);
                    })}
                    className="flex w-full items-center px-3 py-1.5 text-xs text-destructive hover:bg-muted/50"
                  >
                    <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
                  </button>
                </>
              )}
            </div>
          </>,
          document.body,
        )}

      {showAuditTrail && (
        <HearingAuditTrailModal
          hearingId={hearing.id}
          claimant={hearing.claimant ?? ""}
          onClose={() => setShowAuditTrail(false)}
        />
      )}
    </>
  );
}

// ── Reusable link edit modal ──
type ClaimantEditField = "claimant_link" | "chronicle_link";

function LinkEditModal({
  title,
  currentUrl,
  onSave,
  onRemove,
  onClose,
}: {
  title: string;
  currentUrl: string;
  onSave: (url: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [url, setUrl] = useState(currentUrl);
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-lg border bg-card p-4 shadow-lg space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-sm font-semibold">{title}</h3>
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://..."
          className="w-full rounded-md border bg-transparent px-3 py-2 text-xs focus:border-ring focus:outline-none"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Enter") onSave(url.trim());
            if (e.key === "Escape") onClose();
          }}
        />
        <div className="flex justify-end gap-2">
          {currentUrl && (
            <Button
              variant="ghost"
              size="sm"
              className="text-xs text-destructive"
              onClick={onRemove}
            >
              Remove Link
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="text-xs"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            className="text-xs"
            onClick={() => onSave(url.trim())}
          >
            Save
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ── Claimant cell ──
function ClaimantCell({
  hearing,
  editable,
  chronicleEditable,
  onSave,
}: {
  hearing: HearingRow;
  editable?: boolean;
  chronicleEditable?: boolean;
  onSave?: (id: number, field: string, value: UpdateValue) => void;
}) {
  const [editingField, setEditingField] = useState<ClaimantEditField | null>(
    null,
  );
  // Brief "copied" feedback after the copy-name button is clicked.
  const [copied, setCopied] = useState(false);

  const chronicleLink: string | null = hearing.chronicle_link ?? null;
  const canEditChronicle = chronicleEditable ?? editable ?? false;

  let currentEditUrl: string = "";
  if (editingField === "claimant_link") {
    currentEditUrl = hearing.claimant_link ?? "";
  } else if (editingField === "chronicle_link") {
    currentEditUrl = chronicleLink ?? "";
  }

  const handleSave = (url: string) => {
    if (onSave && editingField) {
      onSave(hearing.id, editingField, url || null);
    }
    setEditingField(null);
  };

  const handleRemove = () => {
    if (onSave && editingField) {
      onSave(hearing.id, editingField, null);
    }
    setEditingField(null);
  };

  const showChronicleRow: boolean = !!(canEditChronicle || chronicleLink);

  return (
    <div className="min-w-0 pr-1">
      <div className="flex items-center gap-1 min-w-0">
        {hearing.claimant_link ? (
          <button
            type="button"
            onClick={() =>
              window.open(
                hearing.claimant_link!,
                "_blank",
                "noopener,noreferrer",
              )
            }
            className="truncate text-xs font-medium text-blue-600 hover:underline dark:text-blue-400 text-left"
          >
            {hearing.claimant}
          </button>
        ) : (
          <p className="truncate text-xs font-medium">{hearing.claimant}</p>
        )}
        <button
          type="button"
          onClick={async (e) => {
            e.stopPropagation();
            // Copy claimant. If a MyCase link exists, write both HTML and
            // plain-text formats: rich-text targets (Outlook, Gmail, Word,
            // Slack) paste a clickable "Jane Doe" hyperlink; plain-text
            // targets (Notepad, terminal) get "Name\nLink" as a safe
            // fallback. Without a link, just plain name as before.
            const name = hearing.claimant ?? "";
            const link = hearing.claimant_link ?? "";
            const esc = (s: string) =>
              s
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;");
            try {
              if (link && typeof ClipboardItem !== "undefined") {
                const html = `<a href="${esc(link)}">${esc(name)}</a>`;
                const plain = `${name}\n${link}`;
                await navigator.clipboard.write([
                  new ClipboardItem({
                    "text/html": new Blob([html], { type: "text/html" }),
                    "text/plain": new Blob([plain], { type: "text/plain" }),
                  }),
                ]);
              } else {
                // No link, or older browser without ClipboardItem support.
                await navigator.clipboard.writeText(
                  link ? `${name}\n${link}` : name,
                );
              }
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              /* clipboard unavailable — no-op */
            }
          }}
          className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-blue-600 hover:bg-muted"
          title={
            hearing.claimant_link
              ? "Copy claimant name + MyCase link"
              : "Copy claimant name"
          }
        >
          {copied ? (
            <Check className="h-2.5 w-2.5 text-emerald-600" />
          ) : (
            <Copy className="h-2.5 w-2.5" />
          )}
        </button>
        {editable && (
          <button
            type="button"
            onClick={() => setEditingField("claimant_link")}
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-blue-600 hover:bg-muted"
            title="Edit claimant link"
          >
            {hearing.claimant_link ? (
              <Pencil className="h-2.5 w-2.5" />
            ) : (
              <Link2 className="h-2.5 w-2.5" />
            )}
          </button>
        )}
      </div>

      <div className="flex items-center gap-1">
        <p className="truncate text-[10px] text-muted-foreground">
          {hearing.claim_type}
        </p>
        {showChronicleRow && (
          <>
            {chronicleLink && (
              <button
                type="button"
                onClick={() =>
                  window.open(chronicleLink, "_blank", "noopener,noreferrer")
                }
                className="text-[10px] font-medium text-violet-600 hover:underline dark:text-violet-400"
              >
                Casewell
              </button>
            )}
            {canEditChronicle && (
              <button
                type="button"
                onClick={() => setEditingField("chronicle_link")}
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-violet-600 hover:bg-muted"
                title={
                  chronicleLink ? "Edit Chronicle link" : "Add Chronicle link"
                }
              >
                {chronicleLink ? (
                  <Pencil className="h-2.5 w-2.5" />
                ) : (
                  <span className="text-[9px] font-semibold leading-none text-muted-foreground/60">
                    +Ch
                  </span>
                )}
              </button>
            )}
          </>
        )}
      </div>

      {editingField && (
        <LinkEditModal
          title={
            editingField === "claimant_link"
              ? "Claimant Link \u2014 " + hearing.claimant
              : "Chronicle Link \u2014 " + hearing.claimant
          }
          currentUrl={currentEditUrl}
          onSave={handleSave}
          onRemove={handleRemove}
          onClose={() => setEditingField(null)}
        />
      )}
    </div>
  );
}

// ── Post HRG cell badge ──
function PostHrgCell({
  hearing,
  onClick,
}: {
  hearing: HearingRow;
  onClick: () => void;
}) {
  const notes = parseNotes(hearing.post_hrg_notes);
  const noteCount = notes.length;
  const deadline = hearing.post_hrg_deadline;

  let badgeClass = "bg-muted/50 text-muted-foreground hover:bg-muted";
  let icon = <MessageSquare className="h-3 w-3" />;
  let text = "+ Add";

  if (deadline) {
    const dd = parseDate(deadline);
    const today = parseDate(todayInNewYork());
    if (dd < today) {
      badgeClass =
        "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 hover:bg-red-200";
      icon = <AlertTriangleIcon className="h-3 w-3" />;
      text = fmtDate(deadline, { month: "short", day: "numeric" });
    } else {
      badgeClass =
        "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 hover:bg-blue-200";
      icon = <CalendarClock className="h-3 w-3" />;
      text = fmtDate(deadline, { month: "short", day: "numeric" });
    }
  } else if (noteCount > 0) {
    badgeClass =
      "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 hover:bg-amber-200";
    icon = <MessageSquare className="h-3 w-3" />;
    text = "Notes";
  }

  return (
    <button
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold transition-colors cursor-pointer",
        badgeClass,
      )}
      title={
        noteCount > 0
          ? `${noteCount} note${noteCount > 1 ? "s" : ""} - Click to view`
          : "Click to add note"
      }
    >
      {icon} {text}
      {noteCount > 0 && (
        <span className="ml-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground/10 px-1 text-[9px] font-bold">
          {noteCount}
        </span>
      )}
    </button>
  );
}

function RepPreviewBar({
  representatives,
  previewRepId,
  onPreview,
  onExit,
}: {
  representatives: RepRow[];
  previewRepId: number | null;
  onPreview: (repId: number, repEmail: string) => void;
  onExit: () => void;
}) {
  const [selected, setSelected] = useState<string>("");

  return (
    <div className="flex items-center gap-2 rounded-lg border bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800 px-3 py-2">
      <span className="text-xs font-semibold text-amber-700 dark:text-amber-400 shrink-0">
        👁 Preview as Rep:
      </span>
      <select
        className="h-7 rounded border bg-background px-2 text-xs flex-1 max-w-48"
        value={selected}
        onChange={(e) => setSelected(e.target.value)}
      >
        <option value="">Select a rep...</option>
        {representatives
          .filter((r) => r.is_active && r.email)
          .map((r) => (
            <option key={r.id} value={r.id + "|" + r.email}>
              {r.name}
            </option>
          ))}
      </select>
      <Button
        size="sm"
        className="h-7 text-xs bg-amber-600 hover:bg-amber-700 text-white"
        disabled={!selected}
        onClick={() => {
          const [id, email] = selected.split("|");
          onPreview(Number(id), email);
        }}
      >
        View as Rep
      </Button>
      {previewRepId && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs border-amber-400 text-amber-700 hover:bg-amber-100"
          onClick={() => {
            setSelected("");
            onExit();
          }}
        >
          ✕ Exit Preview
        </Button>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// STAT CARDS — gradient, matching original
// ══════════════════════════════════════════════════════════════
const StatsRow = memo(function StatsRow({
  stats,
  userRole,
}: {
  stats: {
    total: number;
    assigned: number;
    unassigned: number;
    wdStatus: number;
    next7Days: number;
    thisMonth: number;
  };
  userRole: UserRole;
}) {
  const isRep = userRole === "rep";
  const adminCards = [
    {
      label: "Total",
      value: stats.total,
      gradient: "from-indigo-500 to-purple-600",
    },
    {
      label: "Assigned",
      value: stats.assigned,
      gradient: "from-emerald-500 to-green-400",
    },
    {
      label: "Unassigned",
      value: stats.unassigned,
      gradient: "from-pink-400 to-rose-500",
    },
    {
      label: "WD/Status",
      value: stats.wdStatus,
      gradient: "from-amber-500 to-amber-600",
    },
    {
      label: "Next 7 Days",
      value: stats.next7Days,
      gradient: "from-blue-400 to-cyan-400",
    },
  ];
  const repCards = [
    {
      label: "My Total Hearings",
      value: stats.total,
      gradient: "from-emerald-500 to-green-400",
    },
    {
      label: "My Upcoming",
      value: stats.next7Days,
      gradient: "from-blue-400 to-cyan-400",
    },
    {
      label: "This Month",
      value: stats.thisMonth,
      gradient: "from-indigo-500 to-purple-600",
    },
  ];
  const cards = isRep ? repCards : adminCards;
  return (
    <StatCardGrid
      className={
        isRep ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5"
      }
    >
      {cards.map((card) => (
        <StatCard
          key={card.label}
          label={card.label}
          value={card.value}
          gradient={card.gradient}
        />
      ))}
    </StatCardGrid>
  );
});

// ── Filter bar — matches old dashboard: search, sort, rep (with counts), year, month, date presets, next unassigned ──
const FilterBar = memo(function FilterBar({
  filters,
  onFilterChange,
  repCounts,
  nextUnassigned,
  decisionOptions,
  showRepFilter: showRepFilterProp,
  showNextUnassigned: showNextUnassignedProp,
}: {
  filters: HearingFilters;
  onFilterChange: (f: HearingFilters) => void;
  repCounts: RepWithCount[];
  nextUnassigned: NextUnassignedRow | null;
  /** Distinct hearing_decision_status values from config_options. */
  decisionOptions: { value: string; label: string }[];
  showRepFilter: boolean;
  showNextUnassigned: boolean;
}) {
  const update = (key: keyof HearingFilters, value: string) => {
    const v = value;
    const next = { ...filters, [key]: v };
    // Date presets auto-fill dateFrom/dateTo
    if (key === "datePreset") {
      const today = new Date(`${todayInNewYork()}T12:00:00`);
      const fmt = ymdLocal;
      switch (value) {
        case "today":
          next.dateFrom = fmt(today);
          next.dateTo = fmt(today);
          break;
        case "tomorrow": {
          const t = new Date(today);
          t.setDate(t.getDate() + 1);
          next.dateFrom = fmt(t);
          next.dateTo = fmt(t);
          break;
        }
        case "this-week": {
          const mon = new Date(today);
          mon.setDate(mon.getDate() - mon.getDay() + 1);
          const fri = new Date(mon);
          fri.setDate(fri.getDate() + 4);
          next.dateFrom = fmt(mon);
          next.dateTo = fmt(fri);
          break;
        }
        case "next-week": {
          const mon = new Date(today);
          mon.setDate(mon.getDate() - mon.getDay() + 8);
          const fri = new Date(mon);
          fri.setDate(fri.getDate() + 4);
          next.dateFrom = fmt(mon);
          next.dateTo = fmt(fri);
          break;
        }
        case "this-month": {
          next.dateFrom = fmt(
            new Date(today.getFullYear(), today.getMonth(), 1),
          );
          next.dateTo = fmt(
            new Date(today.getFullYear(), today.getMonth() + 1, 0),
          );
          break;
        }
        case "next-30": {
          next.dateFrom = fmt(today);
          const d = new Date(today);
          d.setDate(d.getDate() + 30);
          next.dateTo = fmt(d);
          break;
        }
        case "custom":
          next.dateFrom = "";
          next.dateTo = "";
          break;
        default:
          next.dateFrom = "";
          next.dateTo = "";
          break;
      }
    }
    onFilterChange(next);
  };

  const activeCount = [
    filters.month,
    filters.year,
    filters.repId,
    filters.decisionStatus,
    filters.mrTeamId,
    filters.medicalRecordStatus,
    filters.assignmentStatus,
    filters.datePreset,
    filters.noChronicleLink,
    filters.noMyCaseLink,
  ].filter(Boolean).length;
  // Using showRepFilterProp and showNextUnassignedProp from parent

  return (
    <div className="space-y-2">
      {/* Row 1: Search + Rep filter */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative w-full sm:w-auto sm:min-w-0 sm:flex-1 sm:max-w-55">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search Claimant, ALJ, City..."
            value={filters.search}
            onChange={(e) => update("search", e.target.value)}
            className="h-8 pl-8 text-xs"
          />
        </div>

        {showRepFilterProp && (
          <select
            className={SEL + " w-full sm:w-auto sm:min-w-40"}
            value={filters.repId || ""}
            onChange={(e) => update("repId", e.target.value)}
          >
            <option value="">All Reps</option>
            <option value="unassigned">Unassigned</option>
            <option value="wd_never_assigned">WD - Never Assigned</option>
            <option value="withdrawal">Withdrawal</option>
            {repCounts.map((r) => (
              <option key={r.id} value={String(r.id)}>
                {r.name} ({r.hearing_count})
              </option>
            ))}
          </select>
        )}

        {/* Row 2 on mobile, inline on desktop: Year, Month, Date preset */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            className={SEL + " min-w-25"}
            value={filters.year || ""}
            onChange={(e) => update("year", e.target.value)}
          >
            <option value="">All Years</option>
            {[2024, 2025, 2026, 2027].map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>

          <select
            className={SEL + " min-w-30"}
            value={filters.month || ""}
            onChange={(e) => update("month", e.target.value)}
          >
            <option value="">All Months</option>
            {[
              "Jan",
              "Feb",
              "Mar",
              "Apr",
              "May",
              "Jun",
              "Jul",
              "Aug",
              "Sep",
              "Oct",
              "Nov",
              "Dec",
            ].map((m, i) => (
              <option key={i} value={String(i + 1)}>
                {m}
              </option>
            ))}
          </select>

          <select
            className={SEL + " min-w-32.5"}
            value={filters.datePreset || ""}
            onChange={(e) => update("datePreset", e.target.value)}
          >
            <option value="">All Dates</option>
            <option value="today">Today</option>
            <option value="tomorrow">Tomorrow</option>
            <option value="this-week">This Week</option>
            <option value="next-week">Next Week</option>
            <option value="this-month">This Month</option>
            <option value="next-30">Next 30 Days</option>
            <option value="custom">Custom Range...</option>
          </select>

          <select
            className={SEL + " min-w-37.5"}
            value={filters.decisionStatus || ""}
            onChange={(e) => update("decisionStatus", e.target.value)}
            title="Filter by hearing decision (Withdrawal, Favorable, etc.)"
          >
            <option value="">All Decisions</option>
            {decisionOptions.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>

          {filters.datePreset === "custom" && (
            <div className="flex items-center gap-1.5">
              <Input
                type="date"
                value={filters.dateFrom}
                onChange={(e) =>
                  onFilterChange({ ...filters, dateFrom: e.target.value })
                }
                className="h-8 w-31.25 text-xs"
              />
              <span className="text-xs text-muted-foreground">to</span>
              <Input
                type="date"
                value={filters.dateTo}
                onChange={(e) =>
                  onFilterChange({ ...filters, dateTo: e.target.value })
                }
                className="h-8 w-31.25 text-xs"
              />
            </div>
          )}

          {/* Missing-link toggles. Both `no*Link` filters narrow the result
              to rows where the corresponding URL column is NULL or empty,
              and combine with every other filter via AND. */}
          <label className="flex h-8 items-center gap-1.5 rounded-md border border-input bg-card px-2 text-xs cursor-pointer hover:bg-muted">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-purple-600 cursor-pointer"
              checked={filters.noChronicleLink}
              onChange={(e) =>
                onFilterChange({
                  ...filters,
                  noChronicleLink: e.target.checked,
                })
              }
            />
            <span>No Chronicle Link</span>
          </label>
          <label className="flex h-8 items-center gap-1.5 rounded-md border border-input bg-card px-2 text-xs cursor-pointer hover:bg-muted">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-purple-600 cursor-pointer"
              checked={filters.noMyCaseLink}
              onChange={(e) =>
                onFilterChange({
                  ...filters,
                  noMyCaseLink: e.target.checked,
                })
              }
            />
            <span>No MyCase Link</span>
          </label>

          {activeCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1 text-xs text-muted-foreground"
              onClick={() => onFilterChange(EMPTY_FILTERS)}
            >
              <X className="h-3 w-3" /> Clear
            </Button>
          )}
        </div>

        {/* Next Unassigned Indicator */}
        {nextUnassigned && showNextUnassignedProp && (
          <div className="sm:ml-auto flex items-center gap-2 rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 dark:border-amber-700 dark:bg-amber-950/50">
            <span className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-400">
              Next Unassigned:
            </span>
            <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              {fmtDate(nextUnassigned.hearing_date, {
                month: "short",
                day: "numeric",
              })}
              {nextUnassigned.converted_time_est &&
                ` @ ${fmtTime(nextUnassigned.converted_time_est)}`}
              <span className="ml-1 font-normal text-amber-700 dark:text-amber-400">
                — {nextUnassigned.claimant?.substring(0, 20)}
              </span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
});

// ── Frozen column config ──
interface ColumnDef {
  key: string;
  label: string;
  w: number;
  sortable?: boolean;
  frozen?: boolean;
}
const COL_W = {
  checkbox: 36,
  client_engagement: 95,
  assigned_rep_id: 155,
  hearing_date: 88,
  hearing_time: 78,
  claimant: 175,
  poc: 130,
  ssn_last_4: 62,
  post_hrg_report: 66,
  actions: 44,
};
const ALL_COLUMNS: ColumnDef[] = [
  { key: "checkbox", label: "", w: COL_W.checkbox, frozen: true },
  {
    key: "client_engagement",
    label: "Engagement",
    w: COL_W.client_engagement,
    frozen: true,
  },
  {
    key: "assigned_rep_id",
    label: "Representative",
    w: COL_W.assigned_rep_id,
    sortable: true,
    frozen: true,
  },
  {
    key: "hearing_date",
    label: "Date",
    w: COL_W.hearing_date,
    sortable: true,
    frozen: true,
  },
  { key: "hearing_time", label: "Time", w: COL_W.hearing_time, frozen: true },
  {
    key: "claimant",
    label: "Claimant",
    w: COL_W.claimant,
    sortable: true,
    frozen: true,
  },
  // Casewell assignee (read-only, synced by /api/cron/sync-poc)
  { key: "poc", label: "POC", w: COL_W.poc, frozen: true },
  { key: "ssn_last_4", label: "SSN", w: COL_W.ssn_last_4, frozen: true },
  {
    key: "post_hrg_report",
    label: "Post HRG Report",
    w: COL_W.post_hrg_report,
    frozen: true,
  },
  { key: "actions", label: "", w: COL_W.actions, frozen: true },
  { key: "alj", label: "ALJ", w: 150, sortable: true },
  { key: "location", label: "Location", w: 120, sortable: true },
  { key: "hearing_decision_status", label: "Decision", w: 125, sortable: true },
  { key: "manner_of_appearance", label: "MOA", w: 95 },
  { key: "rep_docs_assigned_to", label: "Docs Assigned", w: 110 },
  { key: "rep_docs_complete", label: "Rep Docs", w: 65 },
  { key: "fee_agreement_complete", label: "Fee Agmt", w: 65 },
  { key: "hearing_minus_14", label: "14d Mark", w: 88 },
  { key: "brief_assigned_to", label: "Brief", w: 100 },
  { key: "phi_sheet_complete", label: "PHI", w: 55 },
  { key: "mr_team_id", label: "Medical Team", w: 110 },
  { key: "medical_record_link", label: "MR Worksheet", w: 95 },
  { key: "medical_record_status", label: "MR Status", w: 90 },
  { key: "rfc_status", label: "RFC", w: 80 },
  { key: "five_day_notice", label: "5-Day", w: 55 },
  { key: "task_assigned", label: "Task Assigned", w: 95 },
  { key: "post_hrg_review", label: "Post Hrg Review", w: 130 },
  { key: "post_hrg_dev_status", label: "Post Hrg Dev", w: 120 },
];

// ── Mobile card ──
function HearingCard({
  hearing,
  userRole,
  fieldOverrides,
  onUpdate,
  onOpenPostHrg,
  configOptions = [],
}: {
  hearing: HearingRow;
  userRole: UserRole;
  fieldOverrides: Record<string, boolean>;
  onUpdate: (id: number, field: string, value: UpdateValue) => void;
  onOpenPostHrg: (h: HearingRow) => void;
  configOptions?: ConfigOptionRow[];
}) {
  const decisionHexColors = {
    ...DECISION_HEX,
    ...buildOptionHexColors(configOptions, "hearing_decision_status"),
  };
  const mrStatusHexColors = buildOptionHexColors(
    configOptions,
    "medical_record_status",
  );
  return (
    <Card className="shadow-none">
      <CardContent className="space-y-2 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {hearing.claimant_link ? (
              <a
                href={hearing.claimant_link}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm font-semibold leading-tight text-blue-600 hover:underline dark:text-blue-400"
              >
                {hearing.claimant}
              </a>
            ) : (
              <p className="text-sm font-semibold leading-tight">
                {hearing.claimant}
              </p>
            )}
            <p className="mt-0.5 text-xs text-muted-foreground">
              #{hearing.id} {hearing.ssn_last_4 ? `${hearing.ssn_last_4}` : ""}
            </p>
          </div>
          <StatusBadge
            value={hearing.hearing_decision_status}
            colorMap={DECISION_COLORS}
            hexColorMap={decisionHexColors}
          />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {fmtDate(hearing.hearing_date)} at{" "}
            {fmtTime(hearing.converted_time_est)}
          </span>
          {hearing.city && (
            <span>
              {hearing.city}, {hearing.state}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <TeamBadge
            name={hearing.mr_team_name}
            color={hearing.mr_team_color}
          />
          <StatusBadge
            value={hearing.medical_record_status}
            colorMap={MR_STATUS_COLORS}
            hexColorMap={mrStatusHexColors}
          />
          <PostHrgCell
            hearing={hearing}
            onClick={() => onOpenPostHrg(hearing)}
          />
        </div>
        <div className="flex items-center gap-3 border-t pt-2">
          {(
            [
              "task_assigned",
              "rep_docs_complete",
              "fee_agreement_complete",
              "five_day_notice",
              "phi_sheet_complete",
            ] as const
          ).map((field) => {
            const labels: Record<string, string> = {
              task_assigned: "Task",
              rep_docs_complete: "Docs",
              fee_agreement_complete: "Fee",
              five_day_notice: "5-Day",
              phi_sheet_complete: "PHI",
            };
            return (
              <label
                key={field}
                className="flex items-center gap-1 text-[10px] text-muted-foreground"
              >
                <Checkbox
                  checked={hearing[field]}
                  onCheckedChange={(v) =>
                    onUpdate(hearing.id, field, v === true)
                  }
                  disabled={
                    !resolveFieldAccess(
                      userRole,
                      "dashboard",
                      field,
                      fieldOverrides,
                    )
                  }
                  className="h-3.5 w-3.5"
                />
                {labels[field]}
              </label>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

// ── Desktop table ──
// ── Memoized table row — only re-renders when its own data or selection changes ──
interface MemoRowProps {
  hearing: HearingRow;
  ri: number;
  isSelected: boolean;
  isAdmin: boolean;
  evenBg: string;
  oddBg: string;
  getLeftPos: (key: string) => number | undefined;
  lastFrozenKey: string;
  renderCell: (h: HearingRow, col: ColumnDef) => React.ReactNode;
  columns: ColumnDef[];
  // Virtualizer ref + index — pass through from the parent so the
  // virtualizer can measure this row's real height after mount.
  rowRef?: (el: HTMLTableRowElement | null) => void;
  dataIndex: number;
}

const MemoRow = memo(
  function MemoRow({
    hearing,
    ri,
    isSelected,
    isAdmin,
    evenBg,
    oddBg,
    getLeftPos,
    lastFrozenKey,
    renderCell,
    columns,
    rowRef,
    dataIndex,
  }: MemoRowProps) {
    // Mirror the rep-docs page: any withdrawal/dismissal decision tints the
    // whole row red so users can spot dropped hearings at a glance. Predicate
    // matches src/lib/rep-docs-decision-sync.ts:mapDecisionToRepDocsStatus.
    const decision = (hearing.hearing_decision_status || "")
      .toLowerCase()
      .trim();
    const isWithdrawn =
      decision.startsWith("withdrawal") ||
      decision === "dismissed" ||
      decision === "dismissal";
    // Ems's request: "Pending Withdrawal" gets its own muted-yellow row tint,
    // distinct from the red "already withdrawn" tint above. Deliberately an
    // exact match, not a startsWith family like "withdrawal" — this is one
    // specific new Decision value, not a group of variants. Deliberately NOT
    // added to mapDecisionToRepDocsStatus: it's not a final withdrawal, so it
    // should not flip a hearing's Rep Docs status to Withdrawn.
    const isPendingWithdrawal = decision === "pending withdrawal";

    const rb = isWithdrawn
      ? "bg-red-50 dark:bg-red-950/30"
      : isPendingWithdrawal
        ? "bg-yellow-50 dark:bg-yellow-950/30"
        : ri % 2 === 0
          ? evenBg
          : oddBg;
    // Frozen (sticky) cells must be fully opaque — transparent backgrounds let
    // scrolled content bleed through. Withdrawn/pending-withdrawal rows use a
    // solid dark background in dark mode instead of the semi-transparent /30
    // overlay used on the tr.
    const frozenRb = isWithdrawn
      ? "bg-red-50 dark:bg-red-950"
      : isPendingWithdrawal
        ? "bg-yellow-50 dark:bg-yellow-950"
        : rb;
    return (
      <tr
        ref={rowRef}
        data-index={dataIndex}
        className={cn(
          "group border-b border-border/40 last:border-0",
          rb,
          isWithdrawn && "text-red-900 dark:text-red-300",
        )}
      >
        {columns.map((col) => {
          const lp = getLeftPos(col.key);
          const isLF = col.key === lastFrozenKey;
          return (
            <td
              key={col.key}
              className={cn(
                "px-2 py-1.5 transition-shadow duration-150",
                col.frozen && cn("sticky z-10 overflow-hidden", frozenRb),
                isLF &&
                  "border-r-2 border-r-blue-400/40 dark:border-r-blue-500/40",
                // Hover overlay (matches PHD page). Inset box-shadow paints
                // a translucent blue layer over the cell's existing bg,
                // visible on tinted/untinted/frozen cells alike.
                "group-hover:shadow-[inset_0_0_0_9999px_rgb(59_130_246/0.10)]",
                "dark:group-hover:shadow-[inset_0_0_0_9999px_rgb(96_165_250/0.18)]",
              )}
              style={{
                width: col.w,
                minWidth: col.w,
                maxWidth: col.frozen ? col.w : undefined,
                ...(lp !== undefined ? { left: lp } : {}),
              }}
            >
              {col.key === "checkbox" ? (
                isAdmin ? (
                  <input
                    type="checkbox"
                    data-row-checkbox
                    data-hearing-id={hearing.id}
                    defaultChecked={isSelected}
                    className="h-4 w-4 accent-purple-600 cursor-pointer"
                  />
                ) : null
              ) : (
                renderCell(hearing, col)
              )}
            </td>
          );
        })}
      </tr>
    );
  },
  (prev, next) => prev.hearing === next.hearing && prev.ri === next.ri,
);

function MoaCell({
  hearing,
  editable,
  onUpdate,
  moaOptions,
  isRep,
  canEditOvh,
}: {
  hearing: HearingRow;
  editable: boolean;
  onUpdate: (id: number, field: string, value: UpdateValue) => void;
  moaOptions: { value: string; label: string }[];
  isRep: boolean;
  canEditOvh: boolean;
}) {
  const isOvh = hearing.manner_of_appearance === "OVH";

  return (
    <div className="flex items-center gap-1 min-w-0">
      <div className="min-w-0">
        <InlineDropdown
          value={hearing.manner_of_appearance}
          options={moaOptions}
          onSave={(v) => onUpdate(hearing.id, "manner_of_appearance", v)}
          editable={editable}
          colorMap={MOA_COLORS}
        />
      </div>
      {isOvh && (
        <>
          {hearing.ovh_link ? (
            <button
              type="button"
              onClick={() =>
                window.open(hearing.ovh_link!, "_blank", "noopener,noreferrer")
              }
              className="shrink-0 rounded p-0.5 hover:bg-muted"
              title="Open OVH link"
            >
              <ExternalLink className="h-3 w-3 text-cyan-600" />
            </button>
          ) : !isRep && canEditOvh ? (
            <button
              type="button"
              onClick={() => {
                const url = prompt("Enter OVH link:", "");
                if (url && url.trim()) {
                  onUpdate(hearing.id, "ovh_link", url.trim());
                }
              }}
              className="shrink-0 rounded p-0.5 hover:bg-muted"
              title="Add OVH link"
            >
              <Link2 className="h-3 w-3 text-muted-foreground" />
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

const HearingTable = memo(function HearingTable({
  hearings,
  userRole,
  fieldOverrides,
  onUpdate,
  onDelete,
  sortKey,
  sortDir,
  onSort,
  onOpenPostHrg,
  onEdit,
  onAutoAssign,
  configOptions,
  representatives,
  mrTeams,
  repDocsAssignees,
  showCheckbox: showCheckboxProp,
  onToggleAll,
  scrollRef,
}: {
  hearings: HearingRow[];
  userRole: UserRole;
  fieldOverrides: Record<string, boolean>;
  onUpdate: (id: number, field: string, value: UpdateValue) => void;
  onDelete?: (id: number) => void;
  sortKey: string;
  sortDir: "asc" | "desc";
  onSort: (key: string) => void;
  onOpenPostHrg: (h: HearingRow) => void;
  onEdit: (h: HearingRow) => void;
  onAutoAssign: (id: number) => void;
  configOptions: ConfigOptionRow[];
  representatives: RepRow[];
  mrTeams: MrTeamRow[];
  repDocsAssignees: RepDocsAssigneeRow[];
  showCheckbox: boolean;
  onToggleAll: () => void;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}) {
  "use no memo";

  // Filter columns based on role visibility
  const visibleKeys = getVisibleColumns(userRole) || ["ALL"];
  const isRepView = visibleKeys[0] !== "ALL" && userRole === "rep";
  const baseColumns =
    visibleKeys[0] === "ALL"
      ? ALL_COLUMNS
      : ALL_COLUMNS.filter((col) => {
          if (col.key === "checkbox") return showCheckboxProp;
          if (col.key === "actions") return true;
          if (col.key === "location")
            return (
              visibleKeys.includes("city") || visibleKeys.includes("state")
            );
          return visibleKeys.includes(col.key);
        }).map((col) => {
          if (!isRepView) return col;
          // For rep view: remove frozen, widen columns to fill space
          const repWidths: Record<string, number> = {
            hearing_date: 110,
            hearing_time: 90,
            claimant: 250,
            alj: 200,
            location: 180,
            manner_of_appearance: 120,
            actions: 50,
          };
          return {
            ...col,
            frozen: false,
            w: repWidths[col.key] || col.w,
          };
        });

  const columns = baseColumns;

  // Build option lists for dropdowns
  const moaOptions = configOptions
    .filter((o) => o.option_type === "manner_of_appearance")
    .map((o) => ({ value: o.option_value, label: o.option_value }));
  const decisionOptions = configOptions
    .filter((o) => o.option_type === "hearing_decision_status")
    .map((o) => ({ value: o.option_value, label: o.option_value }));
  const mrStatusOptions = configOptions
    .filter((o) => o.option_type === "medical_record_status")
    .map((o) => ({ value: o.option_value, label: o.option_value }));
  const rfcOptions = configOptions
    .filter((o) => o.option_type === "rfc_status")
    .map((o) => ({ value: o.option_value, label: o.option_value }));
  const briefOptions = configOptions
    .filter((o) => o.option_type === "brief_assignment")
    .map((o) => ({ value: o.option_value, label: o.option_value }));
  // Single source of truth with the post-hrg-development STATUS column —
  // both read config_options type 'post_hrg_workflow_status' so the value
  // sets are identical (no Complete/Completed mapping needed).
  const postHrgDevOptions = configOptions
    .filter((o) => o.option_type === "post_hrg_workflow_status")
    .map((o) => ({ value: o.option_value, label: o.option_value }));
  const postHrgDevHexColors: Record<string, { bg: string; color: string }> = {};
  for (const o of configOptions.filter(
    (o) => o.option_type === "post_hrg_workflow_status",
  )) {
    if (o.option_color) {
      // Determine text color based on brightness
      const hex = o.option_color.replace("#", "");
      postHrgDevHexColors[o.option_value] = {
        bg: o.option_color,
        color: isLight(hex) ? "#1f2937" : "#ffffff",
      };
    }
  }
  // Config-driven colours for the Decision + MR Status columns. Config colour
  // wins; the hardcoded DECISION_HEX / DECISION_COLORS / MR_STATUS_COLORS maps
  // remain as fallbacks for options that have no colour set in Settings.
  const decisionHexColors = {
    ...DECISION_HEX,
    ...buildOptionHexColors(configOptions, "hearing_decision_status"),
  };
  const mrStatusHexColors = buildOptionHexColors(
    configOptions,
    "medical_record_status",
  );
  const docsAssigneeOptions = repDocsAssignees.map((d) => ({
    value: d.name,
    label: d.name,
  }));
  // Per-assignee background color for the "Docs Assigned" dropdown — mirrors
  // the "Assigned To" select on representative-docs (same rep_docs_assignees
  // source). Keyed by name (= InlineDropdown option label).
  const docsAssigneeHexColors: Record<string, { bg: string; color: string }> =
    {};
  for (const d of repDocsAssignees) {
    const c = d.bg_color;
    if (c && /^#?[0-9a-fA-F]{6}$/.test(c)) {
      const hex = c.replace("#", "");
      docsAssigneeHexColors[d.name] = {
        bg: c.startsWith("#") ? c : `#${c}`,
        color: isLight(hex) ? "#1f2937" : "#ffffff",
      };
    }
  }
  const teamOptions = mrTeams
    .filter((t) => t.is_active)
    .map((t) => ({
      value: String(t.id),
      label: t.team_name,
    }));
  // All teams including inactive — for displaying existing assignments

  const teamColorMap: Record<string, string> = {};
  for (const t of mrTeams) {
    if (t.team_color) {
      teamColorMap[t.team_name] =
        `bg-[${t.team_color}]/20 text-[${t.team_color}] border-[${t.team_color}]/30`;
    }
  }

  // If no config options loaded for a field, provide sensible defaults
  const moaFallback =
    moaOptions.length > 0
      ? moaOptions
      : [
          { value: "Phone", label: "Phone" },
          { value: "In Person", label: "In Person" },
          { value: "OVH", label: "OVH" },
        ];
  const rfcFallback =
    rfcOptions.length > 0
      ? rfcOptions
      : [
          { value: "Sent", label: "Sent" },
          { value: "Received", label: "Received" },
        ];

  const isAdmin = showCheckboxProp;
  // Checkboxes are uncontrolled — allSelected header defaults to unchecked
  // toggleAll handles DOM sync directly

  const evenBg = "bg-white dark:bg-zinc-950";
  const oddBg = "bg-zinc-50 dark:bg-zinc-900";
  const headerBg = "bg-zinc-100 dark:bg-zinc-900";
  // Compute frozen column left positions dynamically based on visible columns
  const frozenCols = columns.filter((c) => c.frozen);
  const dynamicLeft: Record<string, number> = {};
  let leftAccum = 0;
  for (const col of frozenCols) {
    dynamicLeft[col.key] = leftAccum;
    leftAccum += col.w;
  }
  const lastFrozenKey =
    frozenCols.length > 0 ? frozenCols[frozenCols.length - 1].key : "";
  const getLeftPos = (key: string): number | undefined => dynamicLeft[key];
  const renderCell = (hearing: HearingRow, col: ColumnDef) => {
    const editable = resolveFieldAccess(
      userRole,
      "dashboard",
      col.key,
      fieldOverrides,
    );
    switch (col.key) {
      case "checkbox":
        return null; // Handled directly in MemoRow
      case "client_engagement": {
        const engVal = hearing.client_engagement ?? "white";
        const dotColor = ENGAGEMENT_COLORS[engVal] ?? ENGAGEMENT_COLORS.white;
        const engLabel = ENGAGEMENT_OPTIONS.find((o) => o.value === engVal)?.label ?? "Default";
        return (
          <div className="relative flex items-center justify-center" title={engLabel}>
            <span
              className="inline-block h-3.5 w-3.5 rounded-full border border-zinc-400/50"
              style={{ backgroundColor: dotColor }}
            />
            {editable && (
              <select
                value={engVal}
                onChange={(e) =>
                  onUpdate(hearing.id, "client_engagement", e.target.value)
                }
                className="absolute inset-0 cursor-pointer opacity-0"
              >
                {ENGAGEMENT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value} style={{ backgroundColor: "white", color: "#333" }}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}
          </div>
        );
      }
      case "assigned_rep_id":
        return (
          <RepCell
            hearing={hearing}
            representatives={representatives}
            editable={editable}
            onUpdate={onUpdate}
            onAutoAssign={onAutoAssign}
          />
        );
      case "hearing_date":
        return (
          <span className="text-xs tabular-nums">
            {fmtDate(hearing.hearing_date)}
          </span>
        );
      case "hearing_time":
        return (
          <span className="text-xs tabular-nums">
            {fmtTime(hearing.converted_time_est)}
          </span>
        );
      case "claimant":
        return (
          <ClaimantCell
            hearing={hearing}
            editable={resolveFieldAccess(
              userRole,
              "dashboard",
              "claimant_link",
              fieldOverrides,
            )}
            chronicleEditable={resolveFieldAccess(
              userRole,
              "dashboard",
              "chronicle_link",
              fieldOverrides,
            )}
            onSave={onUpdate}
          />
        );
      case "poc":
        return (
          <span
            className="block truncate text-xs"
            title={hearing.poc ?? undefined}
          >
            {hearing.poc || "-"}
          </span>
        );
      case "ssn_last_4":
        return (
          <span className="text-xs font-mono text-muted-foreground">
            {hearing.ssn_last_4 ? `${hearing.ssn_last_4}` : "-"}
          </span>
        );
      case "actions":
        return (
          <ActionMenu
            hearing={hearing}
            userRole={userRole}
            onDelete={onDelete}
            onEdit={onEdit}
          />
        );
      case "location":
        return (
          <span className="text-xs">
            {hearing.city && hearing.state
              ? `${hearing.city}, ${hearing.state}`
              : hearing.city || hearing.state || "-"}
          </span>
        );
      case "alj":
        return (
          <span className="block max-w-37.5 truncate text-xs">
            {hearing.alj || "-"}
          </span>
        );
      case "manner_of_appearance":
        return (
          <MoaCell
            hearing={hearing}
            editable={editable}
            onUpdate={onUpdate}
            moaOptions={moaFallback}
            isRep={userRole === "rep"}
            canEditOvh={resolveFieldAccess(
              userRole,
              "dashboard",
              "ovh_link",
              fieldOverrides,
            )}
          />
        );
      case "rep_docs_assigned_to":
        return (
          <InlineDropdown
            value={hearing.rep_docs_assigned_to}
            options={docsAssigneeOptions}
            hexColorMap={docsAssigneeHexColors}
            onSave={(v) => onUpdate(hearing.id, "rep_docs_assigned_to", v)}
            editable={editable}
          />
        );
      case "mr_team_id": {
        // Show team name with color badge for display, active-only dropdown for editing
        const teamName = hearing.mr_team_name;
        const teamColor = hearing.mr_team_color;
        const isInactiveTeam = hearing.mr_team_id
          ? !mrTeams.find((t) => t.id === hearing.mr_team_id && t.is_active)
          : false;

        // Badge colors (read-only): light pastel bg + dark text — matches PHP .team-badge
        const TEAM_BADGE: Record<string, { bg: string; fg: string }> = {
          blue: { bg: "#dbeafe", fg: "#1e40af" },
          orange: { bg: "#ffedd5", fg: "#c2410c" },
          green: { bg: "#d1fae5", fg: "#065f46" },
          yellow: { bg: "#fef3c7", fg: "#92400e" },
          purple: { bg: "#ede9fe", fg: "#5b21b6" },
          red: { bg: "#fee2e2", fg: "#991b1b" },
          pink: { bg: "#fce7f3", fg: "#9d174d" },
          teal: { bg: "#ccfbf1", fg: "#0f766e" },
          indigo: { bg: "#e0e7ff", fg: "#3730a3" },
          cyan: { bg: "#cffafe", fg: "#0e7490" },
        };
        // Select colors (editable): solid bg + white text — matches PHP .team-select
        const TEAM_SELECT: Record<string, { bg: string; fg: string }> = {
          blue: { bg: "#3b82f6", fg: "#fff" },
          orange: { bg: "#f97316", fg: "#fff" },
          green: { bg: "#22c55e", fg: "#fff" },
          yellow: { bg: "#eab308", fg: "#1f2937" },
          purple: { bg: "#a855f7", fg: "#fff" },
          red: { bg: "#ef4444", fg: "#fff" },
          pink: { bg: "#ec4899", fg: "#fff" },
          teal: { bg: "#14b8a6", fg: "#fff" },
          indigo: { bg: "#6366f1", fg: "#fff" },
          cyan: { bg: "#06b6d4", fg: "#fff" },
        };

        const badge = teamColor ? TEAM_BADGE[teamColor] : null;
        const sel = teamColor ? TEAM_SELECT[teamColor] : null;

        if (!editable) {
          if (!teamName)
            return <span className="text-xs text-muted-foreground">-</span>;
          return (
            <span
              className={cn(
                "inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold",
                isInactiveTeam && "opacity-60",
              )}
              style={
                badge
                  ? { backgroundColor: badge.bg, color: badge.fg }
                  : { backgroundColor: "#f1f5f9", color: "#64748b" }
              }
            >
              {teamName}
              {isInactiveTeam && " ⏸"}
            </span>
          );
        }
        return (
          <select
            value={hearing.mr_team_id != null ? String(hearing.mr_team_id) : ""}
            onChange={(e) =>
              onUpdate(
                hearing.id,
                "mr_team_id",
                e.target.value ? Number(e.target.value) : null,
              )
            }
            className="h-6 w-full rounded border border-transparent px-1 text-[11px] font-semibold cursor-pointer focus:outline-none focus:ring-1 focus:ring-blue-400"
            style={
              sel
                ? { backgroundColor: sel.bg, color: sel.fg }
                : isInactiveTeam
                  ? { backgroundColor: "#f1f5f9", color: "#64748b" }
                  : undefined
            }
          >
            <option value="" className="text-foreground bg-card font-normal">
              -
            </option>
            {teamOptions.map((o) => (
              <option
                key={o.value}
                value={o.value}
                className="text-foreground bg-card font-normal"
              >
                {o.label}
              </option>
            ))}
            {hearing.mr_team_id &&
              !teamOptions.find(
                (o) => o.value === String(hearing.mr_team_id),
              ) && (
                <option
                  value={String(hearing.mr_team_id)}
                  disabled
                  className="text-muted-foreground bg-card font-normal"
                >
                  {teamName} (inactive)
                </option>
              )}
          </select>
        );
      }
      case "medical_record_status":
        return (
          <InlineDropdown
            value={hearing.medical_record_status}
            options={mrStatusOptions}
            onSave={(v) => onUpdate(hearing.id, "medical_record_status", v)}
            editable={editable}
            colorMap={MR_STATUS_COLORS}
            hexColorMap={mrStatusHexColors}
          />
        );
      case "rfc_status":
        return (
          <InlineDropdown
            value={hearing.rfc_status}
            options={rfcFallback}
            onSave={(v) => onUpdate(hearing.id, "rfc_status", v)}
            editable={editable}
            colorMap={RFC_COLORS}
          />
        );
      case "hearing_minus_14":
        return (
          <span
            className="text-xs tabular-nums text-muted-foreground"
            title="14 days before the hearing date — prep deadline marker"
          >
            {fmtMinus14(hearing.hearing_date)}
          </span>
        );
      case "brief_assigned_to":
        return (
          <InlineDropdown
            value={hearing.brief_assigned_to}
            options={briefOptions}
            onSave={(v) => onUpdate(hearing.id, "brief_assigned_to", v)}
            editable={editable}
          />
        );
      case "hearing_decision_status":
        return (
          <InlineDropdown
            value={hearing.hearing_decision_status}
            options={decisionOptions}
            onSave={(v) => onUpdate(hearing.id, "hearing_decision_status", v)}
            editable={editable}
            colorMap={DECISION_COLORS}
            hexColorMap={decisionHexColors}
          />
        );
      case "post_hrg_review":
        return (
          <PostHrgCell
            hearing={hearing}
            onClick={() => onOpenPostHrg(hearing)}
          />
        );
      case "post_hrg_dev_status":
        return (
          <InlineDropdown
            value={hearing.post_hrg_dev_status}
            options={postHrgDevOptions}
            onSave={(v) => onUpdate(hearing.id, "post_hrg_dev_status", v)}
            editable={editable}
            hexColorMap={postHrgDevHexColors}
          />
        );
      case "medical_record_link":
        return (
          <MrLinkCell hearing={hearing} editable={editable} onSave={onUpdate} />
        );
      case "task_assigned":
      case "rep_docs_complete":
      case "fee_agreement_complete":
      case "five_day_notice":
      case "phi_sheet_complete":
        return (
          <InlineCheck
            checked={hearing[col.key as HearingBoolField]}
            stampedAt={
              hearing[`${col.key}_at` as keyof HearingRow] as string | null
            }
            onToggle={(val) => onUpdate(hearing.id, col.key, val)}
            editable={editable}
          />
        );
      case "post_hrg_report":
        return (
          <div className="flex justify-center">
            <InlineCheck
              checked={hearing.post_hrg_report}
              stampedAt={hearing.post_hrg_report_at}
              onToggle={(val) => onUpdate(hearing.id, col.key, val)}
              editable={editable}
            />
          </div>
        );
      default:
        return <span className="text-xs">-</span>;
    }
  };

  // Calculate total table width for the scrollbar
  // const tableWidth = columns.reduce((s, c) => s + c.w, 0);

  // ── Virtualization — only render visible rows ──
  const ROW_H = 36;
  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: hearings.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_H,
    overscan: 8,
    // Real row heights diverge from ROW_H (36px) when rows wrap (long
    // claimant names, multi-line representative, etc.). Without
    // measureElement, the virtualizer keeps the 36px estimate and the
    // position deltas cascade as new rows mount during scroll — the
    // visible "shake." This callback hands real heights back so positions
    // stabilize after the first measurement.
    measureElement: (el) => el?.getBoundingClientRect().height ?? ROW_H,
  });

  return (
    <>
      <div className="w-full overflow-hidden rounded-lg border">
        <div
          ref={(node) => {
            (
              parentRef as React.MutableRefObject<HTMLDivElement | null>
            ).current = node;
            if (typeof scrollRef === "object" && scrollRef !== null) {
              (
                scrollRef as React.MutableRefObject<HTMLDivElement | null>
              ).current = node;
            }
          }}
          className="overflow-x-auto overflow-y-auto"
          style={{ maxHeight: "calc(100vh - 320px)" }}
          onWheel={(e) => {
            if (e.shiftKey) {
              e.currentTarget.scrollLeft += e.deltaY;
              e.preventDefault();
            }
          }}
        >
          <table
            data-hearing-table
            className="border-collapse text-sm"
            style={{
              minWidth: columns.reduce((s, c) => s + c.w, 0),
              width: isRepView ? "100%" : undefined,
            }}
          >
            <thead className="sticky top-0 z-30">
              <tr>
                {columns.map((col) => {
                  const leftPos = getLeftPos(col.key);
                  const isLF = col.key === lastFrozenKey;
                  return (
                    <th
                      key={col.key}
                      className={cn(
                        "h-10 border-b-2 border-border px-2 text-left text-[11px] font-bold uppercase tracking-wide text-foreground/80",
                        col.key === "post_hrg_report"
                          ? "whitespace-normal"
                          : "whitespace-nowrap",
                        headerBg,
                        col.sortable &&
                          "cursor-pointer select-none hover:text-foreground",
                        col.frozen && "sticky z-20 overflow-hidden",
                        isLF &&
                          "border-r-2 border-r-blue-400/40 dark:border-r-blue-500/40",
                      )}
                      style={{
                        width: col.w,
                        minWidth: col.w,
                        maxWidth: col.frozen ? col.w : undefined,
                        ...(leftPos !== undefined ? { left: leftPos } : {}),
                      }}
                      onClick={() => col.sortable && onSort(col.key)}
                      {...(col.sortable ? keyActivate(() => onSort(col.key)) : {})}
                      aria-sort={col.sortable ? ariaSort(sortKey === col.key, sortDir) : undefined}
                    >
                      <div className="flex items-center gap-1">
                        {col.key === "checkbox" && isAdmin ? (
                          <input
                            type="checkbox"
                            defaultChecked={false}
                            data-select-all-checkbox
                            onChange={onToggleAll}
                            className="h-4 w-4 accent-purple-600 cursor-pointer"
                          />
                        ) : col.key === "post_hrg_report" ? (
                          <span className="flex flex-col leading-[1.1]">
                            <span>Post HRG</span>
                            <span>Report</span>
                          </span>
                        ) : (
                          col.label
                        )}
                        {col.sortable &&
                          sortKey === col.key &&
                          (sortDir === "asc" ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          ))}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {hearings.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="h-32 text-center text-sm text-muted-foreground"
                  >
                    No hearings found.
                  </td>
                </tr>
              ) : (
                <>
                  {/* Top spacer — uses a single cell spanning all columns */}
                  {(virtualizer.getVirtualItems()[0]?.start ?? 0) > 0 && (
                    <tr>
                      <td
                        colSpan={columns.length}
                        style={{
                          height: virtualizer.getVirtualItems()[0]?.start ?? 0,
                          padding: 0,
                          border: "none",
                        }}
                      />
                    </tr>
                  )}
                  {virtualizer.getVirtualItems().map((vRow) => {
                    const h = hearings[vRow.index];
                    return (
                      <MemoRow
                        key={h.id}
                        hearing={h}
                        ri={vRow.index}
                        rowRef={virtualizer.measureElement}
                        dataIndex={vRow.index}
                        isSelected={false}
                        isAdmin={isAdmin}
                        evenBg={evenBg}
                        oddBg={oddBg}
                        getLeftPos={getLeftPos}
                        lastFrozenKey={lastFrozenKey}
                        renderCell={renderCell}
                        columns={columns}
                      />
                    );
                  })}
                  {/* Bottom spacer */}
                  {(() => {
                    const items = virtualizer.getVirtualItems();
                    const lastEnd = items[items.length - 1]?.end ?? 0;
                    const remaining = virtualizer.getTotalSize() - lastEnd;
                    return remaining > 0 ? (
                      <tr>
                        <td
                          colSpan={columns.length}
                          style={{
                            height: remaining,
                            padding: 0,
                            border: "none",
                          }}
                        />
                      </tr>
                    ) : null;
                  })()}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
});

// ══════════════════════════════════════════════════════════════
// MAIN — SERVER-SIDE PAGINATION
// ══════════════════════════════════════════════════════════════
interface DashboardClientProps {
  initialHearings: HearingRow[];
  initialTotalFiltered: number;
  stats: {
    total: number;
    assigned: number;
    unassigned: number;
    wdStatus: number;
    next7Days: number;
    thisMonth: number;
  };
  representatives: RepRow[];
  mrTeams: MrTeamRow[];
  configOptions: ConfigOptionRow[];
  repDocsAssignees: RepDocsAssigneeRow[];
  repCounts: RepWithCount[];
  nextUnassigned: NextUnassignedRow | null;
  userRole: UserRole;
  userEmail: string;
  userName: string;
  userId: number;
  /**
   * Plain map of field_key → can_edit override for THIS user on the
   * dashboard page. Empty object = no overrides exist; cells fall back to
   * the role default. Loaded server-side in page.tsx.
   */
  fieldOverrides: Record<string, boolean>;
}

export function DashboardClient({
  initialHearings = [],
  initialTotalFiltered = 0,
  stats: initialStats,
  representatives = [],
  mrTeams = [],
  configOptions = [],
  repDocsAssignees = [],
  repCounts = [],
  nextUnassigned = null,
  userRole,
  userEmail,
  userName,
  userId,
  fieldOverrides,
}: DashboardClientProps) {
  const [filters, setFilters] = useState<HearingFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [hearings, setHearings] = useState(initialHearings);
  const [totalFiltered, setTotalFiltered] = useState(initialTotalFiltered);
  const [sortKey, setSortKey] = useState("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<DashboardStats>(initialStats);

  const refreshStats = useCallback(async () => {
    const s = await fetchDashboardStats(userRole, userEmail);
    setStats(s);
  }, [userRole, userEmail]);

  // Decision-status options for the FilterBar dropdown. The cell-level table
  // also computes these (it needs the values for the inline edit dropdown);
  // memoising at this level avoids a fresh array on every render.
  const decisionOptions = useMemo(
    () =>
      configOptions
        .filter((o) => o.option_type === "hearing_decision_status")
        .map((o) => ({ value: o.option_value, label: o.option_value })),
    [configOptions],
  );
  // Declared before the effect below reads it. [HSLD-FR2-ST1]
  const [archivedCount, setArchivedCount] = useState(0);
  // `false` on the server and during hydration, then the real viewport, so
  // SSR and the first client render match (radix's useId counter stays in
  // step). useIsMobile does this without a setState in an effect.
  const isMobile = useIsMobile();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    requestAnimationFrame(() => setMounted(true));
  }, []);
  useEffect(() => {
    if (canSeeAdminButtons(userRole)) {
      getArchivedHearingsCount().then(setArchivedCount);
    }
  }, [userRole]);
  const [, startTransition] = useTransition();
  const [postHrgHearing, setPostHrgHearing] = useState<HearingRow | null>(null);
  const [showAddHearing, setShowAddHearing] = useState(false);
  const [showEmailAll, setShowEmailAll] = useState(false);
  const [showAutoAssign, setShowAutoAssign] = useState(false);
  const [showUnassignAll, setShowUnassignAll] = useState(false);
  const [showActivityLog, setShowActivityLog] = useState(false);
  const [showRepStats, setShowRepStats] = useState(false);
  const [showRescheduledHistory, setShowRescheduledHistory] = useState(false);
  const [showCsvCompare, setShowCsvCompare] = useState(false);
  const [showCasewellCompare, setShowCasewellCompare] = useState(false);
  const [showCasewellCheck, setShowCasewellCheck] = useState(false);
  const [showArchivedSheet, setShowArchivedSheet] = useState(false);
  const [archivedHearings, setArchivedHearings] = useState<
    ArchivedHearingRow[]
  >([]);
  const [archiveLoading, setArchiveLoading] = useState(false);

  const [previewRepId, setPreviewRepId] = useState<number | null>(null);
  const [previewRepEmail, setPreviewRepEmail] = useState<string | null>(null);

  const effectiveRole: UserRole = previewRepId ? "rep" : userRole;
  const effectiveEmail: string = previewRepEmail ?? userEmail;

  // Selection is 100% DOM-based — no React state at all for checkbox clicks
  // The bulk action bar reads from the ref only when the user clicks an action
  const selectedIdsRef = useRef<Set<number>>(new Set());
  const bulkBarRef = useRef<HTMLDivElement>(null);
  const bulkCountRef = useRef<HTMLSpanElement>(null);

  const syncBulkBar = useCallback(() => {
    const count = selectedIdsRef.current.size;
    if (bulkBarRef.current)
      bulkBarRef.current.style.display = count > 0 ? "flex" : "none";
    if (bulkCountRef.current)
      bulkCountRef.current.textContent = `${count} selected`;
    // Adjust fake scroll spacer
    const spacer = document.querySelector(
      "[data-scroll-spacer]",
    ) as HTMLElement | null;
    if (spacer) spacer.style.bottom = count > 0 ? "48px" : "0px";
  }, []);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Server-side fetch
  const fetchPage = useCallback(
    async (
      f: HearingFilters,
      p: number,
      ps: number,
      sk: string,
      sd: "asc" | "desc",
      roleOverride?: string,
      emailOverride?: string,
    ) => {
      setLoading(true);
      try {
        const res = await fetchHearingsPage({
          page: p,
          pageSize: ps,
          search: f.search || undefined,
          dateFrom: f.dateFrom || undefined,
          dateTo: f.dateTo || undefined,
          month: f.month || undefined,
          year: f.year || undefined,
          repId: f.repId || undefined,
          decisionStatus: f.decisionStatus || undefined,
          mrTeamId: f.mrTeamId || undefined,
          medicalRecordStatus: f.medicalRecordStatus || undefined,
          assignmentStatus: f.assignmentStatus || undefined,
          datePreset: f.datePreset || undefined,
          noChronicleLink: f.noChronicleLink || undefined,
          noMyCaseLink: f.noMyCaseLink || undefined,
          sortKey: sk || undefined,
          sortDir: sk ? sd : undefined,
          userRole: roleOverride ?? effectiveRole,
          userEmail: emailOverride ?? effectiveEmail,
        });
        setHearings(res.hearings);
        setTotalFiltered(res.totalFiltered);
        refreshStats();
      } catch (e) {
        console.error("Fetch failed:", e);
      }
      setLoading(false);
    },
    [refreshStats, effectiveRole, effectiveEmail],
  );

  // Debounced filter change
  const handleFilterChange = useCallback(
    (newFilters: HearingFilters) => {
      setFilters(newFilters);
      setPage(1);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        fetchPage(newFilters, 1, pageSize, sortKey, sortDir);
      }, 300);
    },
    [fetchPage, pageSize, sortKey, sortDir],
  );

  // Instant page/pageSize/sort change
  const handlePageChange = useCallback(
    (p: number) => {
      setPage(p);
      fetchPage(filters, p, pageSize, sortKey, sortDir);
    },
    [fetchPage, filters, pageSize, sortKey, sortDir],
  );
  const handlePageSizeChange = useCallback(
    (ps: number) => {
      setPageSize(ps);
      setPage(1);
      fetchPage(filters, 1, ps, sortKey, sortDir);
    },
    [fetchPage, filters, sortKey, sortDir],
  );
  const handleSort = useCallback(
    (key: string) => {
      const newDir =
        sortKey === key ? (sortDir === "asc" ? "desc" : "asc") : "asc";
      setSortKey(key);
      setSortDir(newDir as "asc" | "desc");
      fetchPage(filters, page, pageSize, key, newDir as "asc" | "desc");
    },
    [sortKey, sortDir, fetchPage, filters, page, pageSize],
  );

  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));

  // Field update notification toast
  const [updateToast, setUpdateToast] = useState<string | null>(null);
  const updateToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleUpdate = useCallback(
    async (hearingId: number, field: string, value: UpdateValue) => {
      // Find claimant name for toast
      const hearing = hearings.find((h) => h.id === hearingId);
      const claimantName = hearing?.claimant || "";
      // Snapshot prior value so we can roll back if the server rejects
      // (e.g. per-user field-access denial via canUserEditField).
      const priorValue = hearing
        ? (hearing as unknown as Record<string, unknown>)[field]
        : undefined;
      const priorRepName = hearing?.rep_name ?? null;
      const priorRepType = hearing?.rep_type ?? null;
      const priorTeamName = hearing?.mr_team_name ?? null;
      const priorTeamColor = hearing?.mr_team_color ?? null;

      // Resolve display value for toast
      let displayValue = String(value ?? "");
      if (field === "assigned_rep_id" && value) {
        displayValue =
          representatives.find((r) => r.id === Number(value))?.name ||
          displayValue;
      } else if (field === "mr_team_id" && value) {
        displayValue =
          mrTeams.find((t) => t.id === Number(value))?.team_name ||
          displayValue;
      } else if (isHearingCheckboxField(field)) {
        displayValue = value ? "✓ checked" : "unchecked";
      } else if (field === "post_hrg_notes") {
        try {
          const parsed = JSON.parse(String(value));
          displayValue = Array.isArray(parsed)
            ? `${parsed.length} note${parsed.length !== 1 ? "s" : ""}`
            : "updated";
        } catch {
          displayValue = value ? "updated" : "cleared";
        }
      } else if (field === "post_hrg_deadline") {
        displayValue = value ? String(value) : "cleared";
      } else if (!value) {
        displayValue = "cleared";
      }

      const label = FIELD_LABELS[field] || field.replace(/_/g, " ");
      const toastMsg = `${label} → ${displayValue}${claimantName ? ` • ${claimantName}` : ""}`;

      // Show toast
      if (updateToastTimer.current) clearTimeout(updateToastTimer.current);
      setUpdateToast(toastMsg);
      updateToastTimer.current = setTimeout(() => setUpdateToast(null), 3000);

      // Optimistic update — immediately reflect in UI
      setHearings((prev) =>
        prev.map((h) => {
          if (h.id !== hearingId) return h;
          const updated = { ...h, [field]: value };
          if (field === "assigned_rep_id") {
            const rep = representatives.find((r) => r.id === Number(value));
            updated.rep_name = rep?.name ?? null;
            updated.rep_type = rep?.rep_type ?? null;
          }
          if (field === "mr_team_id") {
            const team = mrTeams.find((t) => t.id === Number(value));
            updated.mr_team_name = team?.team_name ?? null;
            updated.mr_team_color = team?.team_color ?? null;
          }
          // Workflow checkboxes carry a `<field>_at` stamp the server sets.
          // Mirror it optimistically so the date shows immediately (the
          // server's exact NOW() replaces it on the next refetch).
          if (isHearingCheckboxField(field)) {
            (updated as unknown as Record<string, unknown>)[`${field}_at`] =
              value ? new Date().toISOString() : null;
          }
          return updated;
        }),
      );
      if (
        postHrgHearing?.id === hearingId &&
        (field === "post_hrg_notes" ||
          field === "post_hrg_deadline" ||
          field === "post_hrg_dev_status" ||
          field === "post_hrg_requirements" ||
          field === "post_hrg_deadline_prev" ||
          field === "post_hrg_deadline_changed_by")
      ) {
        setPostHrgHearing((prev) =>
          prev ? { ...prev, [field]: value } : null,
        );
      }
      // Server update in background. On failure, roll back the optimistic
      // change and surface the error so the user knows it didn't stick.
      // Most common cause now: per-user field-access denial.
      // For brief_assigned_to we send the prior value the client thinks is in
      // the DB so the server can detect a stale page and reject with a
      // BRIEF_CONFLICT error carrying the actual current assignee.
      const updateOptions =
        field === "brief_assigned_to"
          ? {
              expectedCurrent: priorValue == null ? null : String(priorValue),
            }
          : undefined;
      const rollback = () => {
        setHearings((prev) =>
          prev.map((h) => {
            if (h.id !== hearingId) return h;
            const reverted = {
              ...h,
              [field]: priorValue as never,
            } as typeof h;
            if (field === "assigned_rep_id") {
              reverted.rep_name = priorRepName;
              reverted.rep_type = priorRepType;
            }
            if (field === "mr_team_id") {
              reverted.mr_team_name = priorTeamName;
              reverted.mr_team_color = priorTeamColor;
            }
            return reverted;
          }),
        );
        if (postHrgHearing?.id === hearingId) {
          setPostHrgHearing((p) =>
            p ? ({ ...p, [field]: priorValue as never } as typeof p) : null,
          );
        }
      };

      updateHearing(hearingId, field, value, updateOptions)
        .then((result) => {
          if (!result || result.ok) return;

          // Concurrency conflict — prompt with the real current value and let
          // the user override.
          const currentAssignee = result.conflict.currentValue;
          setHearings((prev) =>
            prev.map((h) =>
              h.id === hearingId
                ? ({ ...h, [field]: currentAssignee } as typeof h)
                : h,
            ),
          );
          const proceed = window.confirm(
            `Brief is already assigned to "${currentAssignee}". Override with "${value || "(unassigned)"}"?`,
          );
          if (!proceed) {
            if (updateToastTimer.current)
              clearTimeout(updateToastTimer.current);
            setUpdateToast(`Kept current assignee: ${currentAssignee}`);
            updateToastTimer.current = setTimeout(
              () => setUpdateToast(null),
              3000,
            );
            return;
          }
          // Re-apply optimistic update and retry with override flag
          setHearings((prev) =>
            prev.map((h) =>
              h.id === hearingId ? ({ ...h, [field]: value } as typeof h) : h,
            ),
          );
          updateHearing(hearingId, field, value, { override: true })
            .then((retry) => {
              if (retry && !retry.ok) {
                // Override should never conflict, but guard anyway
                setHearings((prev) =>
                  prev.map((h) =>
                    h.id === hearingId
                      ? ({
                          ...h,
                          [field]: retry.conflict.currentValue,
                        } as typeof h)
                      : h,
                  ),
                );
              }
            })
            .catch((err) => {
              console.error("Override update failed:", err);
              setHearings((prev) =>
                prev.map((h) =>
                  h.id === hearingId
                    ? ({
                        ...h,
                        [field]: currentAssignee,
                      } as typeof h)
                    : h,
                ),
              );
              if (updateToastTimer.current)
                clearTimeout(updateToastTimer.current);
              setUpdateToast(
                `⚠️ ${err instanceof Error ? err.message : "Override failed"}`,
              );
              updateToastTimer.current = setTimeout(
                () => setUpdateToast(null),
                5000,
              );
            });
        })
        .catch((e) => {
          // Genuine failure (auth, field-access, DB error) — roll back.
          console.error("Update failed:", e);
          rollback();
          const message =
            e instanceof Error
              ? e.message
              : "Update failed — change rolled back";
          if (updateToastTimer.current) clearTimeout(updateToastTimer.current);
          setUpdateToast(`⚠️ ${message}`);
          updateToastTimer.current = setTimeout(
            () => setUpdateToast(null),
            5000,
          );
        });
    },
    [representatives, mrTeams, postHrgHearing, hearings],
  );

  const handleDelete = useCallback(async (hearingId: number) => {
    let removed: { row: HearingRow; index: number } | null = null;
    setHearings((prev) => {
      const index = prev.findIndex((h) => h.id === hearingId);
      if (index >= 0) removed = { row: prev[index], index };
      return prev.filter((h) => h.id !== hearingId);
    });
    setTotalFiltered((p) => p - 1);
    startTransition(async () => {
      try {
        await deleteHearing(hearingId);
      } catch (e) {
        // Put the row back and say so, as handleUpdate does. [HSLD-13-ST27]
        console.error("Delete failed:", e);
        const back = removed as { row: HearingRow; index: number } | null;
        // A refetch may already have brought the row back; don't add it twice.
        if (back)
          setHearings((prev) =>
            prev.some((h) => h.id === back.row.id)
              ? prev
              : [...prev.slice(0, back.index), back.row, ...prev.slice(back.index)],
          );
        // shortcut: if a refetch landed mid-delete the total is 1 high until the next fetch.
        setTotalFiltered((p) => p + 1);
        if (updateToastTimer.current) clearTimeout(updateToastTimer.current);
        setUpdateToast("⚠️ Delete failed. The hearing was put back.");
        updateToastTimer.current = setTimeout(() => setUpdateToast(null), 5000);
      }
    });
  }, []);

  const [editHearing, setEditHearing] = useState<HearingRow | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const editFormRef = useRef<HTMLFormElement>(null);
  // Rep History / Audit Trail modals — opened from the Edit/View Hearing modal.
  const [showRepHistory, setShowRepHistory] = useState(false);
  const [showAuditTrail, setShowAuditTrail] = useState(false);

  const handleEdit = useCallback((hearing: HearingRow) => {
    setEditHearing(hearing);
  }, []);

  const handleEditSave = async () => {
    if (!editHearing || !editFormRef.current) return;
    setEditSaving(true);
    try {
      const fd = new FormData(editFormRef.current);
      const original = editHearing as unknown as Record<string, unknown>;
      // ⚠️ If you add a field here, also add it to EDIT_MODAL_ONLY_FIELDS
      // in updateHearing() inside actions.tsx to avoid permission errors
      const textFields = [
        "claimant",
        "ssn_last_4",
        "claim_type",
        "hearing_date",
        "hearing_time",
        "time_zone",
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
      // The edit form has no Post HRG Report box; sending it would untick it.
      const boolFields = HEARING_CHECKBOX_FIELDS.filter(
        (f) => f !== "post_hrg_report",
      );

      const changes: Record<string, string | null> = {};
      for (const key of textFields) {
        const val = fd.get(key) as string | null;
        const newVal = val === "" ? null : val;
        if (String(original[key] ?? "") !== String(newVal ?? "")) {
          changes[key] = newVal;
          await updateHearing(editHearing.id, key, newVal);
        }
      }

      // Recalculate converted_time_est if time, zone or date changed (the date
      // matters for MSTA and HA, which have no DST) [HSLD-13-ST8]
      if (
        changes.hearing_time !== undefined ||
        changes.time_zone !== undefined ||
        changes.hearing_date !== undefined
      ) {
        const newTime = (
          "hearing_time" in changes
            ? (changes.hearing_time ?? "")
            : String(original.hearing_time ?? "")
        ).slice(0, 5);
        const newTz = changes.time_zone ?? String(original.time_zone ?? "ET");
        const newDate =
          changes.hearing_date ?? String(original.hearing_date ?? "");
        // No time: there is nothing to convert, so clear it rather than invent 00:00.
        const converted = newTime ? convertToEST(newTime, newTz, newDate) : null;
        await updateHearing(editHearing.id, "converted_time_est", converted);
      }
      for (const key of boolFields) {
        const checked = fd.get(key) === "on";
        if (original[key] !== checked)
          await updateHearing(editHearing.id, key, checked);
      }
      // Refetch current page to reflect changes
      await fetchPage(filters, page, pageSize, sortKey, sortDir);
      setEditHearing(null);
    } catch (e) {
      console.error("Save failed:", e);
      alert("Save failed");
    }
    setEditSaving(false);
  };

  // Auto-assign loading state
  const [autoAssignStatus, setAutoAssignStatus] = useState<{
    hearingId: number;
    state: "loading" | "success" | "error";
    message: string;
  } | null>(null);

  // "Add to Post HRG" bulk modal — populated from selectedIdsRef on open.
  const [addToPostHrgState, setAddToPostHrgState] = useState<{
    open: boolean;
    hearingIds: number[];
  }>({ open: false, hearingIds: [] });

  const handleAutoAssign = useCallback(
    async (hearingId: number) => {
      const hearing = hearings.find((h) => h.id === hearingId);
      setAutoAssignStatus({
        hearingId,
        state: "loading",
        message: `Finding best rep for ${hearing?.claimant || `#${hearingId}`}...`,
      });
      try {
        const result = await autoAssignSingle(hearingId);
        if (result.success) {
          const rep = representatives.find((r) => r.name === result.rep_name);
          if (rep) {
            setHearings((prev) =>
              prev.map((h) =>
                h.id === hearingId
                  ? {
                      ...h,
                      assigned_rep_id: rep.id,
                      rep_name: rep.name,
                      rep_type: rep.rep_type,
                      assignment_status: null,
                    }
                  : h,
              ),
            );
          }
          const repCount =
            hearings.filter((h) => h.rep_name === result.rep_name).length + 1;
          setAutoAssignStatus({
            hearingId,
            state: "success",
            message: `Assigned to ${result.rep_name} (${repCount} total)`,
          });
        } else {
          setAutoAssignStatus({
            hearingId,
            state: "error",
            message: result.message || "No eligible reps",
          });
        }
      } catch {
        setAutoAssignStatus({
          hearingId,
          state: "error",
          message: "Auto-assign failed",
        });
      }
      setTimeout(() => setAutoAssignStatus(null), 3000);
    },
    [representatives, hearings],
  );

  // Granular permissions matching PHP dashboard

  const showAdminButtons = canSeeAdminButtons(userRole);
  const showActivityLogBtn = canSeeActivityLog(userRole);
  const showRepStatsBtn = canSeeRepStats(userRole);
  const canCsvCompare = canSeeCsvCompare(userRole, Number(userId)); // [HSLD-13-ST93] user 1 too, as the server allows
  const showExport = canExport(userRole);
  const hasManageAccess = canManage(userRole);

  // Per-button gates for the floating bulk-action toolbar. Each one resolves
  // role default + per-user override from the Access Overrides modal. The
  // bar's overall visibility is driven by selection count (bulkBarRef), but
  // each button only renders when its capability is granted to this user.
  const canBulkAutoAssign = resolveFieldAccess(
    effectiveRole,
    "dashboard",
    "bulk_auto_assign",
    fieldOverrides,
  );
  const canBulkAddToPostHrg = resolveFieldAccess(
    effectiveRole,
    "dashboard",
    "bulk_add_to_post_hrg",
    fieldOverrides,
  );
  const canBulkUnassign = resolveFieldAccess(
    effectiveRole,
    "dashboard",
    "bulk_unassign",
    fieldOverrides,
  );
  const canBulkArchive = resolveFieldAccess(
    effectiveRole,
    "dashboard",
    "bulk_archive",
    fieldOverrides,
  );
  const canBulkDelete = resolveFieldAccess(
    effectiveRole,
    "dashboard",
    "bulk_delete",
    fieldOverrides,
  );
  const canBulkEmailSelected = resolveFieldAccess(
    effectiveRole,
    "dashboard",
    "bulk_email_selected",
    fieldOverrides,
  );

  // Scroll sync for sticky horizontal scrollbar
  const tableScrollRef = useRef<HTMLDivElement>(null);

  // Manual refresh — re-pulls the current view (all active filters / sort /
  // page flow through fetchPage) and restores the scroll position on the
  // next frame so the user stays exactly where they were working.
  const [refreshing, setRefreshing] = useState(false);
  const handleRefresh = useCallback(async () => {
    const scrollTop = tableScrollRef.current?.scrollTop ?? 0;
    setRefreshing(true);
    try {
      await fetchPage(filters, page, pageSize, sortKey, sortDir);
    } finally {
      setRefreshing(false);
      requestAnimationFrame(() => {
        if (tableScrollRef.current)
          tableScrollRef.current.scrollTop = scrollTop;
      });
    }
  }, [fetchPage, filters, page, pageSize, sortKey, sortDir]);

  // Native event delegation for checkbox clicks — zero React overhead
  useEffect(() => {
    const handler = (e: Event) => {
      const target = e.target as HTMLInputElement;
      if (
        target.matches("input[data-row-checkbox]") &&
        target.dataset.hearingId
      ) {
        const id = Number(target.dataset.hearingId);
        const s = selectedIdsRef.current;
        if (s.has(id)) s.delete(id);
        else s.add(id);
        syncBulkBar();
      }
    };
    const table = document.querySelector("[data-hearing-table]");
    if (table) table.addEventListener("change", handler);
    return () => {
      if (table) table.removeEventListener("change", handler);
    };
  }, [syncBulkBar]);

  // Bulk selection — pure DOM, zero React re-renders on checkbox click
  const toggleAll = useCallback(() => {
    const s = selectedIdsRef.current;
    const wasAll = s.size === hearings.length;
    if (wasAll) {
      s.clear();
    } else {
      hearings.forEach((h) => s.add(h.id));
    }
    syncBulkBar();
    const container = document.querySelector("[data-hearing-table]");
    if (container) {
      container
        .querySelectorAll<HTMLInputElement>("input[data-row-checkbox]")
        .forEach((cb) => {
          cb.checked = !wasAll;
        });
      const selectAllCb = container.querySelector<HTMLInputElement>(
        "input[data-select-all-checkbox]",
      );
      if (selectAllCb) selectAllCb.checked = !wasAll;
    }
  }, [hearings, syncBulkBar]);
  const clearSelection = useCallback(() => {
    selectedIdsRef.current.clear();
    syncBulkBar();
    const container = document.querySelector("[data-hearing-table]");
    if (container) {
      container
        .querySelectorAll<HTMLInputElement>(
          "input[data-row-checkbox], input[data-select-all-checkbox]",
        )
        .forEach((cb) => {
          cb.checked = false;
        });
    }
  }, [syncBulkBar]);

  const handleBulkUnassign = useCallback(async () => {
    if (!confirm(`Unassign ${selectedIdsRef.current.size} hearings?`)) return;
    const ids = Array.from(selectedIdsRef.current);
    try {
      await bulkUnassignHearings(ids); // one statement, logged per hearing [HSLD-13-ST48]
    } catch (e) {
      console.error("Unassign failed:", e); // e.g. access refused [HSLD-13-ST57]
      alert("Unassign failed");
      fetchPage(filters, page, pageSize, sortKey, sortDir); // show what really saved
      return;
    }
    clearSelection();
    fetchPage(filters, page, pageSize, sortKey, sortDir);
  }, [filters, page, pageSize, sortKey, sortDir, fetchPage, clearSelection]);

  const handleBulkDelete = useCallback(async () => {
    if (
      !confirm(
        `Delete ${selectedIdsRef.current.size} hearings? This cannot be undone.`,
      )
    )
      return;
    const ids = Array.from(selectedIdsRef.current);
    for (const id of ids) {
      await deleteHearing(id);
    }
    clearSelection();
    fetchPage(filters, page, pageSize, sortKey, sortDir);
  }, [filters, page, pageSize, sortKey, sortDir, fetchPage, clearSelection]);

  const handleBulkArchive = useCallback(async () => {
    const count = selectedIdsRef.current.size;
    if (!confirm(`Archive ${count} selected hearing${count > 1 ? "s" : ""}?`))
      return;
    const ids = Array.from(selectedIdsRef.current);
    const result = await archiveHearings(ids, userName);
    alert(
      `Archived ${result.archived} hearing${result.archived > 1 ? "s" : ""}${result.failed > 0 ? ` (${result.failed} failed)` : ""}`,
    );
    setArchivedCount((c) => c + result.archived);
    clearSelection();
    fetchPage(filters, page, pageSize, sortKey, sortDir);
  }, [
    filters,
    page,
    pageSize,
    sortKey,
    sortDir,
    fetchPage,
    clearSelection,
    userName,
  ]);

  const loadArchivedHearings = useCallback(async () => {
    setArchiveLoading(true);
    try {
      const rows = await getArchivedHearings();
      setArchivedHearings(rows);
      setArchivedCount(rows.length);
    } finally {
      setArchiveLoading(false);
    }
  }, []);

  const handleUnarchive = useCallback(
    async (archiveId: number) => {
      if (!confirm("Restore this hearing back to the dashboard?")) return;
      console.log(
        "[client-unarchive] calling unarchiveHearing with id:",
        archiveId,
      );
      const result = await unarchiveHearing(archiveId);
      console.log("[client-unarchive] result:", JSON.stringify(result));
      if (!result.success) {
        alert(
          `Restore failed: ${"error" in result ? result.error : "unknown error"}`,
        );
        return;
      }
      setArchivedHearings((prev) => prev.filter((h) => h.id !== archiveId));
      setArchivedCount((c) => Math.max(0, c - 1));
      fetchPage(filters, page, pageSize, sortKey, sortDir);
    },
    [filters, page, pageSize, sortKey, sortDir, fetchPage],
  );

  return (
    <div suppressHydrationWarning>
      <AppHeader
        title="Hearing Dashboard"
        subtitle={`${stats.total} total hearings`}
        actions={
          showExport ? (
            <Button
              variant="outline"
              size="sm"
              className={cn("h-8 gap-1.5 text-xs", BTN_PRESS)}
              onClick={async () => {
                try {
                  const csvRows = await exportHearingsCsv({
                    ...filters,
                    page: 1,
                    pageSize: 999999,
                    sortKey,
                    sortDir,
                  });
                  if (!csvRows.length) {
                    alert("No data to export");
                    return;
                  }
                  const headers = Object.keys(csvRows[0]);
                  const csv = [
                    headers.join(","),
                    ...csvRows.map((r) =>
                      headers
                        .map(
                          (h) =>
                            `"${String((r as Record<string, string>)[h] || "").replace(/"/g, '""')}"`,
                        )
                        .join(","),
                    ),
                  ].join("\n");
                  const blob = new Blob([csv], { type: "text/csv" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `hearings-export-${new Date().toISOString().split("T")[0]}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                } catch {
                  alert("Export failed");
                }
              }}
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Export</span>
            </Button>
          ) : undefined
        }
      />
      <div className="flex min-w-0 flex-col gap-3 p-3 sm:gap-4 sm:p-4 lg:p-6">
        {/* Navbar with page links + action buttons (matches old dashboard).
            The Refresh button was previously here — it moved into the
            pagination bar directly above the table so it sits with the
            workspace it refreshes. */}
        <DashboardNav userRole={userRole}>
          {showAdminButtons && (
            <>
              <Button
                size="sm"
                className={cn("h-7 gap-1.5 text-[11px]", BTN_PRESS)}
                onClick={() => setShowEmailAll(true)}
              >
                📧 Email All
              </Button>
              <Button
                size="sm"
                className={cn(
                  "h-7 gap-1.5 text-[11px] bg-purple-600 hover:bg-purple-700",
                  BTN_PRESS,
                )}
                onClick={() => setShowAutoAssign(true)}
              >
                ⚡ Auto-Assign All
              </Button>
              <Button
                variant="destructive"
                size="sm"
                className={cn("h-7 gap-1.5 text-[11px]", BTN_PRESS)}
                onClick={() => setShowUnassignAll(true)}
              >
                🗑️ Unassign All
              </Button>
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  "h-7 gap-1.5 text-[11px] text-emerald-600 border-emerald-300 hover:bg-emerald-50 dark:text-emerald-400 dark:border-emerald-800 dark:hover:bg-emerald-950",
                  BTN_PRESS,
                )}
                onClick={() => setShowAddHearing(true)}
              >
                + Add Hearing
              </Button>
            </>
          )}
          {canCsvCompare && (
            <Button
              variant="outline"
              size="sm"
              className={cn("h-7 gap-1.5 text-[11px]", BTN_PRESS)}
              onClick={() => setShowCsvCompare(true)}
            >
              📊 CSV Compare
            </Button>
          )}
          {canCsvCompare && (
            <Button
              variant="outline"
              size="sm"
              className={cn("h-7 gap-1.5 text-[11px]", BTN_PRESS)}
              onClick={() => setShowCasewellCompare(true)}
            >
              📊 Casewell Compare
            </Button>
          )}
          {canCsvCompare && (
            <Button
              variant="outline"
              size="sm"
              className={cn("h-7 gap-1.5 text-[11px]", BTN_PRESS)}
              onClick={() => setShowCasewellCheck(true)}
            >
              🔎 Casewell Check
            </Button>
          )}
        </DashboardNav>

        <StatsRow stats={stats} userRole={effectiveRole} />
        {(userRole === "admin" || userRole === "system_admin") && (
          <RepPreviewBar
            representatives={representatives}
            previewRepId={previewRepId}
            onPreview={(id, email) => {
              setPreviewRepId(id);
              setPreviewRepEmail(email);
              fetchPage(EMPTY_FILTERS, 1, pageSize, "", "asc", "rep", email);
              setFilters(EMPTY_FILTERS);
              setPage(1);
            }}
            onExit={() => {
              setPreviewRepId(null);
              setPreviewRepEmail(null);
              fetchPage(
                filters,
                1,
                pageSize,
                sortKey,
                sortDir,
                userRole,
                userEmail,
              );
            }}
          />
        )}

        {previewRepId && (
          <div className="flex items-center gap-2 rounded-lg bg-amber-100 dark:bg-amber-900/30 px-4 py-2 text-xs font-medium text-amber-800 dark:text-amber-300">
            <span>👁 Previewing as:</span>
            <span className="font-bold">
              {representatives.find((r) => r.id === previewRepId)?.name}
            </span>
            <span className="text-amber-600 dark:text-amber-500">
              — this is exactly what they see
            </span>
          </div>
        )}
        <FilterBar
          filters={filters}
          onFilterChange={handleFilterChange}
          repCounts={repCounts}
          nextUnassigned={nextUnassigned}
          decisionOptions={decisionOptions}
          showRepFilter={canSeeRepFilter(effectiveRole)}
          showNextUnassigned={canSeeNextUnassigned(effectiveRole)}
        />

        {/* Pagination bar */}
        <div className="flex flex-col gap-2 rounded-lg border bg-card px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center">
          <span className="text-xs text-muted-foreground tabular-nums">
            Showing {totalFiltered === 0 ? 0 : (page - 1) * pageSize + 1}-
            {Math.min(page * pageSize, totalFiltered)} of {totalFiltered}
            {/* [HSLD-12a-ST4] stats.total, which refreshes with every fetchPage, so it agrees with the Total card */}
            {totalFiltered !== stats.total && ` (filtered from ${stats.total})`}
          </span>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            {/* Refresh — sits directly above the table since its sole job is
                to refetch the table data without losing scroll/filters/sort. */}
            <Button
              variant="outline"
              size="sm"
              className={cn(
                "h-7 gap-1.5 text-xs",
                "bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100 hover:border-sky-300",
                "dark:bg-sky-950/30 dark:text-sky-300 dark:border-sky-800 dark:hover:bg-sky-950/50 dark:hover:border-sky-700",
                "disabled:opacity-60 disabled:cursor-not-allowed",
                BTN_PRESS,
              )}
              onClick={handleRefresh}
              disabled={refreshing}
              title="Refresh table data without losing scroll, filters, or sort"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", refreshing && "animate-spin")}
              />
              {refreshing ? "Refreshing…" : "Refresh"}
            </Button>
            {showActivityLogBtn && (
              <Button
                variant="outline"
                size="sm"
                className={cn("h-7 gap-1.5 text-xs", BTN_PRESS)}
                onClick={() => setShowActivityLog(true)}
              >
                <ClipboardList className="h-3.5 w-3.5" /> Activity Log
              </Button>
            )}
            {showRepStatsBtn && (
              <Button
                variant="outline"
                size="sm"
                className={cn("h-7 gap-1.5 text-xs", BTN_PRESS)}
                onClick={() => setShowRepStats(true)}
              >
                <BarChart3 className="h-3.5 w-3.5" /> Rep Stats
              </Button>
            )}
            {canSeeAdminButtons(userRole) && (
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  "h-7 gap-1.5 text-xs text-violet-600 border-violet-300 hover:bg-violet-50 dark:text-violet-400 dark:border-violet-800 dark:hover:bg-violet-950",
                  BTN_PRESS,
                )}
                onClick={() => setShowRescheduledHistory(true)}
              >
                <RefreshCw className="h-3.5 w-3.5" /> Rescheduled
              </Button>
            )}
            {canSeeAdminButtons(userRole) && (
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  "h-7 gap-1.5 text-xs text-amber-600 border-amber-300 hover:bg-amber-50 dark:text-amber-400 dark:border-amber-800 dark:hover:bg-amber-950",
                  BTN_PRESS,
                )}
                onClick={() => {
                  setShowArchivedSheet(true);
                  loadArchivedHearings();
                }}
              >
                <Archive className="h-3.5 w-3.5" /> Archived
                {archivedCount > 0 && (
                  <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
                    {archivedCount}
                  </span>
                )}
              </Button>
            )}
            <Button
              variant="outline"
              size="icon"
              className="h-7 w-7"
              disabled={page <= 1}
              onClick={() => handlePageChange(page - 1)}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <select
              className={SEL_SM + " min-w-17.5"}
              value={String(page)}
              onChange={(e) => handlePageChange(Number(e.target.value))}
            >
              {Array.from({ length: Math.max(1, totalPages) }, (_, i) => (
                <option key={i + 1} value={String(i + 1)}>
                  Page {i + 1}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              size="icon"
              className="h-7 w-7"
              disabled={page >= totalPages}
              onClick={() => handlePageChange(page + 1)}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
            <select
              className={SEL_SM + " min-w-21.25"}
              value={String(pageSize)}
              onChange={(e) => handlePageSizeChange(Number(e.target.value))}
            >
              {[25, 50, 100, 200, 500, 1000].map((s) => (
                <option key={s} value={String(s)}>
                  {s} / page
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Scroll hint */}
        <div className="hidden items-center gap-2 text-[10px] text-muted-foreground md:flex">
          {userRole !== "rep" && (
            <>
              <span>Left columns frozen</span>
              <span className="text-border">|</span>
              <span>Shift + scroll to pan right</span>
            </>
          )}
          {userRole !== "rep" && (
            <>
              <span className="text-border">|</span>
              <span>Claimants without Case Link appear at top</span>
            </>
          )}
        </div>

        {/* Mobile: Cards */}
        {/* Mobile cards — only mount on small screens */}
        {isMobile && (
          <div
            className={cn(
              "relative flex flex-col gap-2",
              loading && "opacity-50 pointer-events-none",
            )}
          >
            {hearings.map((h) => (
              <HearingCard
                key={h.id}
                hearing={h}
                userRole={userRole}
                fieldOverrides={fieldOverrides}
                onUpdate={handleUpdate}
                onOpenPostHrg={setPostHrgHearing}
                configOptions={configOptions}
              />
            ))}
            {hearings.length === 0 && !loading && (
              <div className="py-12 text-center text-sm text-muted-foreground">
                No hearings found.
              </div>
            )}
          </div>
        )}

        {/* Desktop table */}
        {/* Desktop: Table */}
        <div
          className={cn(
            "relative hidden min-w-0 md:block",
            loading && "opacity-50 pointer-events-none",
          )}
        >
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </div>
          )}
          <HearingTable
            hearings={hearings}
            userRole={effectiveRole}
            fieldOverrides={fieldOverrides}
            onUpdate={handleUpdate}
            onDelete={canBulkDelete ? handleDelete : undefined}
            sortKey={sortKey}
            sortDir={sortDir}
            onSort={handleSort}
            onOpenPostHrg={setPostHrgHearing}
            onEdit={handleEdit}
            onAutoAssign={handleAutoAssign}
            configOptions={configOptions}
            representatives={representatives}
            mrTeams={mrTeams}
            repDocsAssignees={repDocsAssignees}
            showCheckbox={resolveFieldAccess(
              effectiveRole,
              "dashboard",
              "bulk_select",
              fieldOverrides,
            )}
            onToggleAll={toggleAll}
            scrollRef={tableScrollRef}
          />
        </div>
      </div>

      {/* Post HRG Modal */}
      {postHrgHearing && (
        <PostHrgReviewModal
          mode="hearing"
          hearingId={postHrgHearing.id}
          claimant={postHrgHearing.claimant ?? ""}
          hearingDateText={fmtDate(postHrgHearing.hearing_date, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
          assignedRep={null}
          userName={userName}
          userRole={userRole}
          initialNotes={postHrgHearing.post_hrg_notes}
          initialDeadline={postHrgHearing.post_hrg_deadline}
          initialRequirements={postHrgHearing.post_hrg_requirements}
          initialDeadlinePrev={postHrgHearing.post_hrg_deadline_prev}
          initialDeadlineChangedBy={postHrgHearing.post_hrg_deadline_changed_by}
          onClose={() => setPostHrgHearing(null)}
          onHearingPatch={(patch) => {
            setHearings((prev) =>
              prev.map((h) =>
                h.id === postHrgHearing.id ? { ...h, ...patch } : h,
              ),
            );
            setPostHrgHearing((prev) => (prev ? { ...prev, ...patch } : null));
          }}
        />
      )}

      {/* Action Modals */}
      {showAddHearing && (
        <AddHearingModal
          onClose={() => setShowAddHearing(false)}
          onSuccess={() => fetchPage(filters, page, pageSize, sortKey, sortDir)}
        />
      )}
      {showEmailAll && <EmailAllModal onClose={() => setShowEmailAll(false)} />}
      <AddToPostHrgModal
        open={addToPostHrgState.open}
        hearingIds={addToPostHrgState.hearingIds}
        userId={userId}
        onClose={() => setAddToPostHrgState({ open: false, hearingIds: [] })}
        onDone={(result) => {
          const skipMsg =
            result.skipped.length > 0
              ? ` (${result.skipped.length} skipped — already existed)`
              : "";
          alert(
            `Added ${result.created} record${result.created === 1 ? "" : "s"} to Post HRG${skipMsg}`,
          );
          clearSelection();
        }}
      />
      {showAutoAssign && (
        <AutoAssignModal
          representatives={representatives}
          onClose={() => setShowAutoAssign(false)}
          onSuccess={() => fetchPage(filters, page, pageSize, sortKey, sortDir)}
        />
      )}
      {showUnassignAll && (
        <UnassignAllModal
          onClose={() => setShowUnassignAll(false)}
          onSuccess={() => fetchPage(filters, page, pageSize, sortKey, sortDir)}
        />
      )}
      {showActivityLog && (
        <ActivityLogModal
          onClose={() => setShowActivityLog(false)}
          title="📋 Dashboard Activity Log"
          tabs={[
            {
              key: "all",
              label: "📋 All",
              actions: [...PAGE_ACTION_SCOPES.dashboard],
            },
            {
              key: "fields",
              label: "✏️ Field Edits",
              actions: ["field_updated"],
            },
            {
              key: "assignments",
              label: "👤 Assignments",
              actions: [
                "rep_assigned",
                "rep_unassigned",
                "rep_auto_assigned",
                "batch_auto_assign",
                "bulk_unassign",
                "status_assigned",
              ],
            },
            {
              key: "hearings",
              label: "📅 Hearings",
              actions: [
                "hearing_created",
                "hearing_updated",
                "hearing_deleted",
                "hearing_rescheduled",
                "hearing_archived",
                "hearing_unarchived",
                "bulk_delete",
                "bulk_migrate",
                "bulk_migrate_to_raw",
                "bulk_import",
                "bulk_update",
                "import_raw_hearings",
                "clear_raw_hearings",
              ],
            },
            {
              key: "post_hrg",
              label: "📝 Post HRG",
              actions: [
                "post_hrg_note_added",
                "post_hrg_note_deleted",
                "post_hrg_note_edited",
                "post_hrg_deadline_updated",
                "post_hrg_dev_phstatus_synced",
                "post_hrg_dev_status_synced",
              ],
            },
            {
              key: "emails",
              label: "📧 Emails",
              actions: [
                "email_sent",
                "email_failed",
                "bulk_email",
                "hearing_reminder_sent",
              ],
            },
            {
              key: "schedule",
              label: "🗓️ Schedule",
              actions: [
                "schedule_updated",
                "schedule_lock",
                "schedule_unlock",
                "schedule_save",
                "schedule_reset",
                "schedule_lock_override",
                "schedule_token_created",
                "schedule_token_revoked",
                "schedule_link_emailed",
              ],
            },
            {
              key: "archive",
              label: "📦 Archive",
              actions: ["archive_chronicles", "unarchive_chronicles"],
            },
          ]}
        />
      )}
      {showRepStats && <RepStatsModal onClose={() => setShowRepStats(false)} />}
      {showRescheduledHistory && (
        <RescheduledHistoryModal
          onClose={() => setShowRescheduledHistory(false)}
        />
      )}
      {showCsvCompare && (
        <CsvCompareModal
          onClose={() => {
            setShowCsvCompare(false);
            fetchPage(filters, page, pageSize, sortKey, sortDir);
          }}
          userName={userName}
        />
      )}
      {showCasewellCompare && (
        <CasewellCompareModal
          onClose={() => {
            setShowCasewellCompare(false);
            fetchPage(filters, page, pageSize, sortKey, sortDir);
          }}
        />
      )}
      {showCasewellCheck && (
        <CasewellCheckModal
          canApply={hasManageAccess}
          onClose={() => {
            setShowCasewellCheck(false);
            fetchPage(filters, page, pageSize, sortKey, sortDir);
          }}
        />
      )}

      {/* Edit hearing modal */}
      {editHearing &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            onClick={() => setEditHearing(null)}
          >
            <EscapeToClose onClose={() => setEditHearing(null)} />
            <div
              className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-xl border bg-card shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b bg-muted/50 px-5 py-4 shrink-0">
                <h2 className="text-sm font-semibold shrink-0">
                  {hasManageAccess ? "✏️ Edit Hearing" : "👁️ View Hearing"} #
                  {editHearing.id}
                </h2>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs gap-1.5"
                    onClick={() => setShowRepHistory(true)}
                    title="View representative assignment history for this hearing"
                  >
                    <History className="h-3.5 w-3.5" />
                    Rep History
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs gap-1.5"
                    onClick={() => setShowAuditTrail(true)}
                    title="View the full activity history for this hearing"
                  >
                    <History className="h-3.5 w-3.5" />
                    Audit Log
                  </Button>
                  <button
                    onClick={() => setEditHearing(null)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <XIcon className="h-5 w-5" />
                  </button>
                </div>
              </div>
              <form
                ref={editFormRef}
                className="flex-1 overflow-y-auto p-5 space-y-4"
              >
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Basic Info
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Claimant *
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="claimant"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.claimant ?? ""}
                      />
                    ) : (
                      <p className="text-sm font-medium">
                        {editHearing.claimant}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      SSN (Last 4)
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="ssn_last_4"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        maxLength={4}
                        defaultValue={editHearing.ssn_last_4 ?? ""}
                      />
                    ) : (
                      <p className="text-sm">{editHearing.ssn_last_4 || "-"}</p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Claim Type
                    </label>
                    {hasManageAccess ? (
                      <select
                        name="claim_type"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.claim_type ?? ""}
                      >
                        <option value="">Select</option>
                        {[
                          "Title II",
                          "Title XVI",
                          "Overpayment",
                          "Concurrent Title II",
                          "Concurrent",
                          "DIB",
                          "SSI",
                        ].map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="text-sm">{editHearing.claim_type || "-"}</p>
                    )}
                  </div>
                </div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground pt-2">
                  Hearing Details
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Date *
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="hearing_date"
                        type="date"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.hearing_date ?? ""}
                      />
                    ) : (
                      <p className="text-sm tabular-nums">
                        {editHearing.hearing_date}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Time *
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="hearing_time"
                        type="time"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.hearing_time ?? ""}
                      />
                    ) : (
                      <p className="text-sm tabular-nums">
                        {editHearing.hearing_time}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Timezone *
                    </label>
                    {hasManageAccess ? (
                      <select
                        name="time_zone"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.time_zone ?? ""}
                      >
                        <option value="">Select</option>
                        {[
                          ["ET", "Eastern"],
                          ["CT", "Central"],
                          ["MT", "Mountain"],
                          ["PT", "Pacific"],
                          ["HA", "Hawaii"],
                          ["MSTA", "AZ"],
                        ].map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="text-sm">{editHearing.time_zone}</p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      ALJ
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="alj"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.alj ?? ""}
                      />
                    ) : (
                      <p className="text-sm">{editHearing.alj || "-"}</p>
                    )}
                  </div>
                </div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground pt-2">
                  Location
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      City
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="city"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.city ?? ""}
                      />
                    ) : (
                      <p className="text-sm">{editHearing.city || "-"}</p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      State
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="state"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        maxLength={2}
                        defaultValue={editHearing.state ?? ""}
                      />
                    ) : (
                      <p className="text-sm">{editHearing.state || "-"}</p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Claimant Location
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="claimant_location"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.claimant_location ?? ""}
                      />
                    ) : (
                      <p className="text-sm">
                        {editHearing.claimant_location || "-"}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Rep Location
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="representative_location"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.representative_location ?? ""}
                      />
                    ) : (
                      <p className="text-sm">
                        {editHearing.representative_location || "-"}
                      </p>
                    )}
                  </div>
                </div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground pt-2">
                  Additional
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Medical Expert
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="medical_expert"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.medical_expert ?? ""}
                      />
                    ) : (
                      <p className="text-sm">
                        {editHearing.medical_expert || "-"}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Vocational Expert
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="vocational_expert"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.vocational_expert ?? ""}
                      />
                    ) : (
                      <p className="text-sm">
                        {editHearing.vocational_expert || "-"}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Status Date
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="status_date"
                        type="date"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.status_date ?? ""}
                      />
                    ) : (
                      <p className="text-sm">
                        {editHearing.status_date || "-"}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Entered Hearing Level
                    </label>
                    {hasManageAccess ? (
                      <input
                        name="entered_hearing_level_date"
                        type="date"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={
                          editHearing.entered_hearing_level_date ?? ""
                        }
                      />
                    ) : (
                      <p className="text-sm">
                        {editHearing.entered_hearing_level_date || "-"}
                      </p>
                    )}
                  </div>
                  <div className="col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      Download Type
                    </label>
                    {hasManageAccess ? (
                      <select
                        name="download_type"
                        className="h-9 w-full rounded border bg-card px-2 text-sm"
                        defaultValue={editHearing.download_type ?? ""}
                      >
                        <option value="">Select</option>
                        {[
                          "Exhibited",
                          "Exhibited & All",
                          "No Exhibited",
                          "No Exhibited & All",
                          "No SSN Match",
                          "Exhibited & No SSN Match",
                          "No SSN Match & All",
                          "OCR Pre-processing",
                          "Failed & All",
                          "All",
                          "In ERE Queue...",
                          "No Exhibited & Completed",
                          "No Exhibited & No SSN Match",
                        ].map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="text-sm">
                        {editHearing.download_type || "-"}
                      </p>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-5 gap-2 pt-2 border-t">
                  {(
                    [
                      "task_assigned",
                      "rep_docs_complete",
                      "fee_agreement_complete",
                      "five_day_notice",
                      "phi_sheet_complete",
                    ] as const
                  ).map((field) => {
                    const labels: Record<string, string> = {
                      task_assigned: "Task",
                      rep_docs_complete: "Docs",
                      fee_agreement_complete: "Fee",
                      five_day_notice: "5-Day",
                      phi_sheet_complete: "PHI",
                    };
                    return (
                      <label
                        key={field}
                        className="flex flex-col items-center gap-1 text-[10px] text-muted-foreground"
                      >
                        <input
                          type="checkbox"
                          name={field}
                          defaultChecked={editHearing[field]}
                          className="h-4 w-4 accent-green-600"
                          disabled={!hasManageAccess}
                        />
                        {labels[field]}
                      </label>
                    );
                  })}
                </div>
              </form>
              <div className="flex items-center justify-between border-t bg-muted/50 px-5 py-3 shrink-0">
                <div>
                  {hasManageAccess && canBulkDelete && (
                    <Button
                      variant="destructive"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => {
                        if (confirm(`Delete hearing #${editHearing.id}?`)) {
                          handleDelete(editHearing.id);
                          setEditHearing(null);
                        }
                      }}
                    >
                      🗑️ Delete
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => setEditHearing(null)}
                  >
                    Cancel
                  </Button>
                  {hasManageAccess && (
                    <Button
                      size="sm"
                      className="h-8 text-xs"
                      onClick={handleEditSave}
                      disabled={editSaving}
                    >
                      {editSaving ? "Saving..." : "💾 Save"}
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {showRepHistory && (
              <RepHistoryModal
                hearingId={editHearing.id}
                claimant={editHearing.claimant ?? ""}
                onClose={() => setShowRepHistory(false)}
              />
            )}
            {showAuditTrail && (
              <HearingAuditTrailModal
                hearingId={editHearing.id}
                claimant={editHearing.claimant ?? ""}
                onClose={() => setShowAuditTrail(false)}
              />
            )}
          </div>,
          document.body,
        )}

      {/* Bulk action bar — only after hydration to avoid SSR mismatch */}
      {mounted &&
        createPortal(
          <div
            ref={bulkBarRef}
            style={{ display: "none" }}
            className="fixed bottom-0 left-0 right-0 z-90 flex items-center justify-between gap-3 border-t bg-card px-6 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.1)]"
          >
            <div className="flex items-center gap-3">
              <span
                ref={bulkCountRef}
                className="flex h-7 items-center rounded-md bg-purple-100 px-3 text-xs font-bold text-purple-700 dark:bg-purple-900/40 dark:text-purple-300"
              >
                0 selected
              </span>
              {canBulkAutoAssign && (
                <Button
                  size="sm"
                  className={cn(
                    "h-7 gap-1.5 text-[11px] bg-purple-600 hover:bg-purple-700",
                    BTN_PRESS,
                  )}
                  onClick={async () => {
                    if (
                      !confirm(
                        `Auto-assign ${selectedIdsRef.current.size} selected hearings?`,
                      )
                    )
                      return;
                    const ids = Array.from(selectedIdsRef.current);
                    setAutoAssignStatus({
                      hearingId: 0,
                      state: "loading",
                      message: `Assigning ${ids.length} hearings...`,
                    });
                    try {
                      const result = await bulkAutoAssignSelected(ids);
                      setAutoAssignStatus({
                        hearingId: 0,
                        state: "success",
                        message: `${result.assigned} assigned, ${result.failed} failed`,
                      });
                      clearSelection();
                      fetchPage(filters, page, pageSize, sortKey, sortDir);
                    } catch (e: unknown) {
                      setAutoAssignStatus({
                        hearingId: 0,
                        state: "error",
                        message: e instanceof Error ? e.message : "Failed",
                      });
                    }
                    setTimeout(() => setAutoAssignStatus(null), 4000);
                  }}
                >
                  ⚡ Auto-Assign
                </Button>
              )}
              {canBulkAddToPostHrg && (
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    "h-7 gap-1.5 text-[11px] text-blue-600 border-blue-300 hover:bg-blue-50 dark:text-blue-400 dark:border-blue-800 dark:hover:bg-blue-950",
                    BTN_PRESS,
                  )}
                  onClick={() =>
                    setAddToPostHrgState({
                      open: true,
                      hearingIds: Array.from(selectedIdsRef.current),
                    })
                  }
                >
                  <ClipboardList className="h-3 w-3" /> Add to Post HRG
                </Button>
              )}
              {canBulkUnassign && (
                <Button
                  variant="outline"
                  size="sm"
                  className={cn("h-7 gap-1.5 text-[11px]", BTN_PRESS)}
                  onClick={handleBulkUnassign}
                >
                  🔄 Unassign
                </Button>
              )}
              {canBulkArchive && (
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    "h-7 gap-1.5 text-[11px] text-amber-600 border-amber-300 hover:bg-amber-50 dark:text-amber-400 dark:border-amber-800 dark:hover:bg-amber-950",
                    BTN_PRESS,
                  )}
                  onClick={handleBulkArchive}
                >
                  <Archive className="h-3 w-3" /> Archive
                </Button>
              )}
              {canBulkDelete && (
                <Button
                  variant="destructive"
                  size="sm"
                  className={cn("h-7 gap-1.5 text-[11px]", BTN_PRESS)}
                  onClick={handleBulkDelete}
                >
                  🗑️ Delete
                </Button>
              )}
              {canBulkEmailSelected && (
                <Button
                  variant="outline"
                  size="sm"
                  className={cn("h-7 gap-1.5 text-[11px]", BTN_PRESS)}
                  onClick={async () => {
                    if (
                      !confirm(
                        `Email reps for ${selectedIdsRef.current.size} selected hearings?`,
                      )
                    )
                      return;
                    const ids = Array.from(selectedIdsRef.current);
                    try {
                      const result = await bulkEmailSelected(ids);
                      alert(
                        `Emailed ${result.emailsSent} reps (${result.emailsFailed} failed${result.skippedNoRep > 0 ? `, ${result.skippedNoRep} unassigned` : ""})`,
                      );
                      clearSelection();
                    } catch (e: unknown) {
                      alert(e instanceof Error ? e.message : "Email failed");
                    }
                  }}
                >
                  📧 Email Selected
                </Button>
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-[11px]"
              onClick={clearSelection}
            >
              ✕ Clear
            </Button>
          </div>,
          document.body,
        )}

      {/* Archived hearings sheet */}
      {showArchivedSheet &&
        mounted &&
        createPortal(
          <div className="fixed inset-0 z-100">
            <div
              className="absolute inset-0 bg-black/50"
              onClick={() => setShowArchivedSheet(false)}
            />
            <div className="absolute right-0 top-0 bottom-0 w-full max-w-2xl bg-card border-l shadow-xl flex flex-col animate-in slide-in-from-right duration-200">
              <div className="flex items-center justify-between border-b px-6 py-4">
                <div>
                  <h2 className="text-lg font-semibold flex items-center gap-2">
                    <Archive className="h-5 w-5 text-amber-500" /> Archived
                    Hearings
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {archivedHearings.length} archived hearing
                    {archivedHearings.length !== 1 ? "s" : ""}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setShowArchivedSheet(false)}
                >
                  <XIcon className="h-4 w-4" />
                </Button>
              </div>
              <div className="px-4 pt-3 pb-2">
                <input
                  type="text"
                  placeholder="Search archived hearings…"
                  className="w-full rounded-md border bg-background px-3 py-1.5 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                  onChange={(e) => {
                    const q = e.target.value.toLowerCase();
                    const panel = e.target
                      .closest(".flex.flex-col")
                      ?.querySelector("[data-archive-panel]");
                    if (!panel) return;
                    panel
                      .querySelectorAll<HTMLElement>("[data-archive-row]")
                      .forEach((row) => {
                        const text = row.dataset.archiveRow || "";
                        row.style.display = text.includes(q) ? "" : "none";
                      });
                  }}
                />
              </div>
              <div
                className="flex-1 overflow-y-auto p-4 pt-0"
                data-archive-panel
              >
                {archiveLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <div className="h-6 w-6 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
                  </div>
                ) : archivedHearings.length === 0 ? (
                  <p className="text-center text-sm text-muted-foreground py-12">
                    No archived hearings
                  </p>
                ) : (
                  <div className="space-y-2">
                    {archivedHearings.map((ah) => (
                      <div
                        key={ah.id}
                        data-archive-row={[
                          ah.claimant,
                          ah.ssn_last_4,
                          ah.hearing_date,
                          ah.alj,
                          ah.rep_name,
                          ah.hearing_decision_status,
                          ah.archived_by,
                        ]
                          .filter(Boolean)
                          .join(" ")
                          .toLowerCase()}
                        className="flex items-center justify-between rounded-lg border bg-card p-3 hover:bg-muted/50 transition-colors"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium truncate">
                            {ah.claimant}
                            {ah.ssn_last_4 && (
                              <span className="ml-1.5 text-xs text-muted-foreground">
                                (***-**-{ah.ssn_last_4})
                              </span>
                            )}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                            <span className="text-xs text-muted-foreground">
                              {ah.hearing_date}
                            </span>
                            {ah.alj && (
                              <span className="text-xs text-muted-foreground">
                                ALJ: {ah.alj}
                              </span>
                            )}
                            {ah.rep_name && (
                              <span className="text-xs text-muted-foreground">
                                Rep: {ah.rep_name}
                              </span>
                            )}
                            {ah.hearing_decision_status && (
                              <span className="text-xs text-muted-foreground">
                                {ah.hearing_decision_status}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-muted-foreground/70 mt-0.5">
                            Archived by {ah.archived_by} on{" "}
                            {new Date(ah.archived_at).toLocaleDateString()}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className={cn(
                            "h-7 gap-1.5 text-[11px] ml-3 shrink-0",
                            BTN_PRESS,
                          )}
                          onClick={() => handleUnarchive(ah.id)}
                        >
                          <ArchiveRestore className="h-3 w-3" /> Restore
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Field update toast notification */}
      {updateToast &&
        mounted &&
        createPortal(
          <div className="fixed top-4 right-4 z-200 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 shadow-lg dark:border-emerald-800 dark:bg-emerald-950/80 animate-in fade-in slide-in-from-top-2 duration-200">
            <span className="text-emerald-600 dark:text-emerald-400 text-sm">
              ✓
            </span>
            <span className="text-sm font-medium text-emerald-800 dark:text-emerald-200">
              {updateToast}
            </span>
          </div>,
          document.body,
        )}

      {/* Auto-assign toast */}
      {autoAssignStatus &&
        createPortal(
          <div
            className={cn(
              "fixed bottom-6 right-6 z-200 flex items-center gap-3 rounded-lg border px-4 py-3 shadow-lg",
              autoAssignStatus.state === "loading" &&
                "bg-blue-50 border-blue-200 dark:bg-blue-950/50 dark:border-blue-800",
              autoAssignStatus.state === "success" &&
                "bg-emerald-50 border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-800",
              autoAssignStatus.state === "error" &&
                "bg-red-50 border-red-200 dark:bg-red-950/50 dark:border-red-800",
            )}
          >
            {autoAssignStatus.state === "loading" && (
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
            )}
            {autoAssignStatus.state === "success" && (
              <span className="text-lg text-emerald-600">✓</span>
            )}
            {autoAssignStatus.state === "error" && (
              <span className="text-lg text-red-600">✕</span>
            )}
            <div>
              <p
                className={cn(
                  "text-sm font-medium",
                  autoAssignStatus.state === "loading" &&
                    "text-blue-800 dark:text-blue-300",
                  autoAssignStatus.state === "success" &&
                    "text-emerald-800 dark:text-emerald-300",
                  autoAssignStatus.state === "error" &&
                    "text-red-800 dark:text-red-300",
                )}
              >
                {autoAssignStatus.state === "loading"
                  ? "⚡ Auto-Assigning..."
                  : autoAssignStatus.state === "success"
                    ? "⚡ Assigned!"
                    : "⚡ Failed"}
              </p>
              <p className="text-xs text-muted-foreground">
                {autoAssignStatus.message}
              </p>
            </div>
            <button
              onClick={() => setAutoAssignStatus(null)}
              className="ml-2 text-muted-foreground hover:text-foreground"
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
