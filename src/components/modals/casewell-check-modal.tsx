"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X as XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  applyCasewellItems,
  confirmCasewellLink,
  dismissCasewellItems,
  getCasewellCheckData,
  importCasewellOnlyItems,
  type CasewellCheckData,
} from "@/app/(dashboard)/actions";
import { EscapeToClose } from "@/hooks/use-escape-key";

type CheckTab = "differs" | "unlinked" | "casewellOnly" | "dismissed";

// Rendering ~10k table rows at once freezes the browser; search narrows it.
// shortcut: first 500 rows only, add paging if reviewers need to scroll past that.
const ROW_LIMIT = 500;
// Applies go through updateHearing one field at a time; batches keep each
// server call well inside the function time limit and let the modal show progress.
const APPLY_BATCH = 100;

interface ActionOutcome {
  applied: number;
  dismissed: number;
  added: number;
  linked: number; // [HSLD-12a-ST4]
  skipped: Record<string, number>; // reason -> count
  failed: Record<string, number>;
  notes: Record<string, number>;
}

// Differs field filter. "office" = city and state together, the usual fill.
const FIELD_FILTERS: { value: string; label: string; fields: string[] }[] = [
  { value: "", label: "All fields", fields: [] },
  { value: "office", label: "City + State", fields: ["city", "state"] },
  { value: "time", label: "Time + Time Zone", fields: ["hearing_time", "time_zone"] },
  { value: "hearing_date", label: "Hearing Date", fields: ["hearing_date"] },
  { value: "ssn_last_4", label: "SSN", fields: ["ssn_last_4"] },
  { value: "claim_type", label: "Claim Type", fields: ["claim_type"] },
  { value: "claimant", label: "Claimant", fields: ["claimant"] },
];

const FIELD_LABELS: Record<string, string> = {
  claimant: "Claimant",
  ssn_last_4: "SSN",
  claim_type: "Claim Type",
  hearing_date: "Hearing Date",
  hearing_time: "Hearing Time",
  time_zone: "Time Zone",
  city: "City",
  state: "State",
};

const TAB_META: Record<
  CheckTab,
  { label: string; dotClass: string; activeClass: string; textClass: string }
> = {
  differs: {
    label: "Differs",
    dotClass: "bg-blue-500",
    activeClass:
      "border-blue-400 ring-1 ring-blue-400 bg-blue-50/50 dark:bg-blue-950/20",
    textClass: "text-blue-700 dark:text-blue-400",
  },
  unlinked: {
    label: "Unlinked",
    dotClass: "bg-amber-500",
    activeClass:
      "border-amber-400 ring-1 ring-amber-400 bg-amber-50/50 dark:bg-amber-950/20",
    textClass: "text-amber-700 dark:text-amber-400",
  },
  casewellOnly: {
    label: "In Casewell Only",
    dotClass: "bg-emerald-500",
    activeClass:
      "border-emerald-400 ring-1 ring-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/20",
    textClass: "text-emerald-700 dark:text-emerald-400",
  },
  dismissed: {
    label: "Dismissed",
    dotClass: "bg-slate-400",
    activeClass:
      "border-slate-400 ring-1 ring-slate-400 bg-slate-50/50 dark:bg-slate-900/40",
    textClass: "text-slate-600 dark:text-slate-400",
  },
};

function timeAgo(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return `${Math.round(hours / 24)} days ago`;
}

const plural = (n: number, word: string) =>
  `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
// Select all can reach rows past ROW_LIMIT; say so before anything runs.
const hiddenNote = (hidden: number) =>
  hidden ? ` ${hidden.toLocaleString()} of them are not shown in the table.` : "";

const Th = ({ children }: { children?: React.ReactNode }) => (
  <th className="px-3 py-1.5 text-left font-semibold">{children}</th>
);
const Td = ({ children, className }: { children?: React.ReactNode; className?: string }) => (
  <td className={cn("px-3 py-1.5", className)}>{children}</td>
);
const empty = (v: string | null | undefined) =>
  v ? v : <span className="text-muted-foreground italic">(blank)</span>;

// [HSLD-12a] Casewell Check: shows the review items the POC sync cron writes
// (casewell_check_items) next to the dashboard's live values. Never calls
// Casewell itself, which is why it opens fast and says how fresh its data is.
// Nothing changes without a reviewer's click: Apply writes Casewell's values
// through updateHearing ([HSLD-12-ST3]), Dismiss hides an item until
// Casewell's value changes, Link sets the hearing's Casewell id to one of its
// candidates. Buttons are disabled while an action runs.
// canApply: Apply and Add write hearings, which needs canManage; without it
// the reviewer can still Dismiss and Link.
export function CasewellCheckModal({ onClose, canApply }: { onClose: () => void; canApply: boolean }) {
  const [data, setData] = useState<CasewellCheckData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CheckTab>("differs");
  const [search, setSearch] = useState<Record<CheckTab, string>>({
    differs: "",
    unlinked: "",
    casewellOnly: "",
    dismissed: "",
  });
  const [fieldFilter, setFieldFilter] = useState("");
  const [blankOnly, setBlankOnly] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<string | null>(null); // progress text while an action runs
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null);

  const load = () =>
    getCasewellCheckData()
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load the Casewell Check"));

  useEffect(() => {
    load();
  }, []);

  const switchTab = (tab: CheckTab) => {
    setActiveTab(tab);
    setSelected(new Set());
  };

  const tally = (into: Record<string, number>, list: { reason: string }[]) => {
    for (const { reason } of list) into[reason] = (into[reason] ?? 0) + 1;
  };

  const runAction = async (work: (o: ActionOutcome) => Promise<void>) => {
    const o: ActionOutcome = { applied: 0, dismissed: 0, added: 0, linked: 0, skipped: {}, failed: {}, notes: {} };
    setOutcome(null);
    try {
      await work(o);
    } catch (e) {
      tally(o.failed, [{ reason: e instanceof Error ? e.message : "Unexpected error" }]);
    }
    setOutcome(o);
    setSelected(new Set());
    await load();
    setBusy(null);
  };

  const handleApply = (hidden: number) => {
    if (!data) return;
    const rows = data.differs.filter((r) => selected.has(r.itemId));
    if (!rows.length) return;
    const hearings = new Set(rows.map((r) => r.hearingId)).size;
    if (!confirm(`Apply Casewell's value to ${plural(rows.length, "field")} on ${plural(hearings, "hearing")}?${hiddenNote(hidden)} Each change is logged like a manual edit.`)) return;
    setBusy("Applying...");
    runAction(async (o) => {
      for (let i = 0, end = 0; i < rows.length; i = end) {
        // Rows come grouped by hearing; never split one across batches, so a
        // time and zone pair reaches the server together ([HSLD-12-ST5]).
        end = Math.min(i + APPLY_BATCH, rows.length);
        while (end < rows.length && rows[end].hearingId === rows[end - 1].hearingId) end++;
        setBusy(`Applying ${end.toLocaleString()} of ${rows.length.toLocaleString()}...`);
        const res = await applyCasewellItems(
          rows.slice(i, end).map((r) => ({ itemId: r.itemId, expected: r.dashValue })),
        );
        o.applied += res.applied;
        tally(o.skipped, res.skipped);
        tally(o.failed, res.failed);
      }
    });
  };

  const handleAdd = (hidden: number) => {
    const ids = [...selected];
    if (!ids.length) return;
    if (!confirm(`Add ${plural(ids.length, "hearing")} from Casewell to the dashboard?${hiddenNote(hidden)}`)) return;
    setBusy("Adding...");
    runAction(async (o) => {
      for (let i = 0; i < ids.length; i += APPLY_BATCH) {
        setBusy(`Adding ${Math.min(i + APPLY_BATCH, ids.length).toLocaleString()} of ${ids.length.toLocaleString()}...`);
        const res = await importCasewellOnlyItems(ids.slice(i, i + APPLY_BATCH));
        o.added += res.applied;
        tally(o.skipped, res.skipped);
        tally(o.failed, res.failed);
        tally(o.notes, res.notes ?? []);
      }
    });
  };

  const handleDismiss = (hidden: number) => {
    const ids = [...selected];
    if (!ids.length) return;
    if (!confirm(`Dismiss ${plural(ids.length, "item")}?${hiddenNote(hidden)} They stay hidden until Casewell's value changes.`)) return;
    setBusy("Dismissing...");
    runAction(async (o) => {
      o.dismissed = (await dismissCasewellItems(ids)).dismissed;
    });
  };

  const handleLink = (itemId: number, clientId: number, name: string) => {
    if (!confirm(`Link this hearing to Casewell client ${name} (#${clientId})?`)) return;
    setBusy("Linking...");
    runAction(async (o) => {
      const res = await confirmCasewellLink(itemId, clientId);
      if (res.ok) o.linked = 1;
      else tally(o.skipped, [{ reason: res.reason }]);
    });
  };

  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const box = (id: number) => (
    <Td className="w-6">
      <input type="checkbox" checked={selected.has(id)} disabled={!!busy} onChange={() => toggle(id)} />
    </Td>
  );

  const q = search[activeTab].toLowerCase();
  const has = (...vals: (string | number | null | undefined)[]) =>
    !q || vals.some((v) => String(v ?? "").toLowerCase().includes(q));

  const renderTable = () => {
    if (!data) return null;
    let total = 0;
    let filteredIds: number[] = [];
    let header: React.ReactNode = null;
    let rows: React.ReactNode[] = [];

    if (activeTab === "differs") {
      const fields = FIELD_FILTERS.find((f) => f.value === fieldFilter)?.fields ?? [];
      const list = data.differs.filter(
        (r) =>
          (!fields.length || fields.includes(r.field)) &&
          (!blankOnly || r.dashValue === "" || (r.field === "hearing_time" && r.dashValue === "00:00")) &&
          has(r.claimant, FIELD_LABELS[r.field] ?? r.field, r.dashValue, r.casewellValue, r.hearingDate),
      );
      total = list.length;
      filteredIds = list.map((r) => r.itemId);
      header = (
        <tr><Th /><Th>Claimant</Th><Th>Hearing Date</Th><Th>Field</Th><Th>Dashboard</Th><Th>Casewell</Th></tr>
      );
      rows = list.slice(0, ROW_LIMIT).map((r) => (
        <tr key={r.itemId} className="hover:bg-muted/30">
          {box(r.itemId)}
          <Td>{r.claimant}</Td>
          <Td>{r.hearingDate}</Td>
          <Td>{FIELD_LABELS[r.field] ?? r.field}</Td>
          <Td>{empty(r.dashValue)}</Td>
          <Td className="font-medium">{r.casewellValue}</Td>
        </tr>
      ));
    } else if (activeTab === "unlinked") {
      const list = data.unlinked.filter((r) =>
        has(r.claimant, r.ssnLast4, r.hearingDate, ...r.candidates.map((c) => c.claimantName)),
      );
      total = list.length;
      filteredIds = list.map((r) => r.itemId);
      header = (
        <tr><Th /><Th>Claimant</Th><Th>SSN</Th><Th>Hearing Date</Th><Th>Possible Casewell Matches</Th></tr>
      );
      rows = list.slice(0, ROW_LIMIT).map((r) => (
        <tr key={r.itemId} className="hover:bg-muted/30 align-top">
          {box(r.itemId)}
          <Td>{r.claimant}</Td>
          <Td>{r.ssnLast4}</Td>
          <Td>{r.hearingDate}</Td>
          <Td>
            <ul className="space-y-1">
              {r.candidates.map((c) => (
                <li key={c.id} className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-5 px-1.5 text-[10px]"
                    disabled={!!busy}
                    onClick={() => handleLink(r.itemId, c.id, c.claimantName)}
                  >
                    Link
                  </Button>
                  <span>
                    {c.claimantName} · {c.ssnLast4}
                    {c.hearingDate ? ` · ${c.hearingDate}` : ""}
                    <span className="text-muted-foreground">
                      {" "}({c.via === "chronicle" ? "Chronicle id" : c.via === "name_last4" ? "name + SSN" : "last name + SSN"})
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </Td>
        </tr>
      ));
    } else if (activeTab === "casewellOnly") {
      const list = data.casewellOnly.filter((r) =>
        has(r.claimantName, r.ssnLast4, r.hearingDate, r.office, r.claimType),
      );
      total = list.length;
      filteredIds = list.map((r) => r.itemId);
      header = (
        <tr><Th /><Th>Claimant</Th><Th>SSN</Th><Th>Claim Type</Th><Th>Hearing Date</Th><Th>Time</Th><Th>Office</Th></tr>
      );
      rows = list.slice(0, ROW_LIMIT).map((r) => (
        <tr key={r.itemId} className="hover:bg-muted/30">
          {box(r.itemId)}
          <Td>{r.claimantName}</Td>
          <Td>{r.ssnLast4}</Td>
          <Td>{r.claimType}</Td>
          <Td>{r.hearingDate}</Td>
          <Td>{empty(r.hearingTime)}</Td>
          <Td>{empty(r.office)}</Td>
        </tr>
      ));
    } else {
      const list = data.dismissed.filter((r) =>
        has(r.claimant, r.field ? FIELD_LABELS[r.field] ?? r.field : r.kind, r.casewellValue),
      );
      total = list.length;
      header = <tr><Th>Claimant</Th><Th>Type</Th><Th>Casewell</Th></tr>;
      rows = list.slice(0, ROW_LIMIT).map((r) => (
        <tr key={r.itemId} className="hover:bg-muted/30">
          <Td>{r.claimant}</Td>
          <Td>
            {r.kind === "differs"
              ? FIELD_LABELS[r.field ?? ""] ?? r.field
              : TAB_META[r.kind === "unlinked" ? "unlinked" : "casewellOnly"].label}
          </Td>
          <Td>{r.casewellValue ?? "—"}</Td>
        </tr>
      ));
    }

    const meta = TAB_META[activeTab];
    const all = data[activeTab].length;
    const allSelected = filteredIds.length > 0 && filteredIds.every((id) => selected.has(id));
    const shown = new Set(filteredIds.slice(0, ROW_LIMIT));
    const hidden = [...selected].filter((id) => !shown.has(id)).length;
    return (
      <div className="rounded-lg border overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-muted/30 border-b">
          <span className={cn("h-2 w-2 rounded-full", meta.dotClass)} />
          <p className={cn("text-xs font-semibold", meta.textClass)}>
            {meta.label} ({total !== all ? `${total}/${all}` : all})
          </p>
          {activeTab === "differs" && (
            <>
              <select
                value={fieldFilter}
                disabled={!!busy}
                onChange={(e) => {
                  setFieldFilter(e.target.value);
                  setSelected(new Set());
                }}
                className="h-6 rounded border bg-background px-1 text-[10px]"
              >
                {FIELD_FILTERS.map((f) => (
                  <option key={f.value} value={f.value}>{f.label}</option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={blankOnly}
                  disabled={!!busy}
                  onChange={(e) => {
                    setBlankOnly(e.target.checked);
                    setSelected(new Set());
                  }}
                />
                Dashboard blank only
              </label>
            </>
          )}
          {filteredIds.length > 0 && (
            <label className="ml-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <input
                type="checkbox"
                disabled={!!busy}
                checked={allSelected}
                onChange={(e) => setSelected(e.target.checked ? new Set(filteredIds) : new Set())}
              />
              Select all {filteredIds.length.toLocaleString()}
              {selected.size > 0 &&
                ` (${selected.size.toLocaleString()} selected${hidden ? `, ${hidden.toLocaleString()} not shown` : ""})`}
            </label>
          )}
          {canApply && activeTab === "differs" && (
            <Button size="sm" className="h-6 text-[10px]" disabled={!!busy || selected.size === 0} onClick={() => handleApply(hidden)}>
              Apply selected
            </Button>
          )}
          {canApply && activeTab === "casewellOnly" && (
            <Button size="sm" className="h-6 text-[10px]" disabled={!!busy || selected.size === 0} onClick={() => handleAdd(hidden)}>
              Add selected to dashboard
            </Button>
          )}
          {activeTab !== "dismissed" && (
            <Button size="sm" variant="outline" className="h-6 text-[10px]" disabled={!!busy || selected.size === 0} onClick={() => handleDismiss(hidden)}>
              Dismiss selected
            </Button>
          )}
          <div className="ml-auto relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search..."
              value={search[activeTab]}
              onChange={(e) => {
                setSearch((s) => ({ ...s, [activeTab]: e.target.value }));
                setSelected(new Set()); // Select all always matches what is shown
              }}
              className="h-6 w-36 rounded border bg-background pl-6 pr-2 text-[10px] focus:outline-none focus:ring-1"
            />
          </div>
        </div>
        {total > 0 ? (
          <div className="overflow-auto max-h-96">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted/90 backdrop-blur-sm z-10">{header}</thead>
              <tbody className="divide-y">{rows}</tbody>
            </table>
            {total > ROW_LIMIT && (
              <p className="text-[11px] text-muted-foreground px-3 py-2 text-center border-t">
                Showing the first {ROW_LIMIT} of {total.toLocaleString()}. Search to narrow the list.
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground px-3 py-4 text-center">
            No {meta.label.toLowerCase()} items.
          </p>
        )}
      </div>
    );
  };

  const order: CheckTab[] = ["differs", "unlinked", "casewellOnly", "dismissed"];

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => !busy && onClose()}
    >
      <EscapeToClose onClose={() => !busy && onClose()} />
      <div
        className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-xl border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b bg-muted/50 px-5 py-4 shrink-0">
          <div>
            <h2 className="text-sm font-semibold">🔎 Casewell Check</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Where the dashboard and Casewell disagree. Casewell data as of{" "}
              {data ? timeAgo(data.lastRunAt) : "..."}.
            </p>
          </div>
          <button
            onClick={onClose}
            disabled={!!busy}
            className="text-muted-foreground hover:text-foreground disabled:opacity-40"
          >
            <XIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="rounded-lg px-4 py-2.5 text-sm bg-red-50 text-red-800 border border-red-200 dark:bg-red-950/30 dark:text-red-300 dark:border-red-800">
              {error}
            </div>
          )}
          {!data && !error && (
            <div className="rounded-lg px-4 py-2.5 text-sm bg-blue-50 text-blue-800 border border-blue-200 dark:bg-blue-950/30 dark:text-blue-300 dark:border-blue-800">
              Loading...
            </div>
          )}
          {busy && (
            <div className="rounded-lg px-4 py-2.5 text-sm bg-blue-50 text-blue-800 border border-blue-200 dark:bg-blue-950/30 dark:text-blue-300 dark:border-blue-800">
              {busy}
            </div>
          )}
          {outcome && !busy && (
            <div
              className={cn(
                "rounded-lg px-4 py-2.5 text-sm border",
                Object.keys(outcome.failed).length
                  ? "bg-red-50 text-red-800 border-red-200 dark:bg-red-950/30 dark:text-red-300 dark:border-red-800"
                  : "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800",
              )}
            >
              {outcome.dismissed > 0
                ? `Dismissed ${outcome.dismissed.toLocaleString()}.`
                : outcome.added > 0
                  ? `Added ${outcome.added.toLocaleString()} to the dashboard.`
                  : outcome.linked > 0
                    ? `Linked ${outcome.linked.toLocaleString()}.`
                    : `Applied ${outcome.applied.toLocaleString()}.`}
              {Object.entries(outcome.notes).map(([reason, n]) => (
                <p key={`n${reason}`} className="text-xs mt-1">Note for {n.toLocaleString()}: {reason}</p>
              ))}
              {Object.entries(outcome.skipped).map(([reason, n]) => (
                <p key={`s${reason}`} className="text-xs mt-1">Skipped {n.toLocaleString()}: {reason}</p>
              ))}
              {Object.entries(outcome.failed).map(([reason, n]) => (
                <p key={`f${reason}`} className="text-xs mt-1">Failed {n.toLocaleString()}: {reason}</p>
              ))}
            </div>
          )}
          {data && (
            <>
              <div className="grid grid-cols-4 gap-3">
                {order.map((tab) => (
                  <button
                    key={tab}
                    onClick={() => switchTab(tab)}
                    disabled={!!busy}
                    className={cn(
                      "rounded-lg border p-3 text-center transition-all",
                      activeTab === tab ? TAB_META[tab].activeClass : "hover:bg-muted/40",
                    )}
                  >
                    <p className={cn("text-2xl font-bold tabular-nums", TAB_META[tab].textClass)}>
                      {data[tab].length.toLocaleString()}
                    </p>
                    <p className="text-xs text-muted-foreground font-medium">{TAB_META[tab].label}</p>
                  </button>
                ))}
              </div>
              {renderTable()}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
