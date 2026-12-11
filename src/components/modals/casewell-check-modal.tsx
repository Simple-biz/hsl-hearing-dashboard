"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X as XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  getCasewellCheckData,
  type CasewellCheckData,
} from "@/app/(dashboard)/actions";

type CheckTab = "differs" | "unlinked" | "casewellOnly" | "dismissed";

// Rendering ~10k table rows at once freezes the browser; search narrows it.
// shortcut: first 500 rows only, add paging if reviewers need to scroll past that.
const ROW_LIMIT = 500;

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

const Th = ({ children }: { children?: React.ReactNode }) => (
  <th className="px-3 py-1.5 text-left font-semibold">{children}</th>
);
const Td = ({ children, className }: { children?: React.ReactNode; className?: string }) => (
  <td className={cn("px-3 py-1.5", className)}>{children}</td>
);
const empty = (v: string | null | undefined) =>
  v ? v : <span className="text-muted-foreground italic">(blank)</span>;

// [HSLD-12a] Casewell Check: shows the review items the POC sync cron writes
// (casewell_check_items) next to the dashboard's live values. Read-only in
// this step; apply / dismiss / link come in [HSLD-12a-ST2]. Never calls
// Casewell itself, which is why it opens fast and says how fresh its data is.
export function CasewellCheckModal({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<CasewellCheckData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CheckTab>("differs");
  const [search, setSearch] = useState<Record<CheckTab, string>>({
    differs: "",
    unlinked: "",
    casewellOnly: "",
    dismissed: "",
  });

  useEffect(() => {
    getCasewellCheckData()
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load the Casewell Check"));
  }, []);

  const q = search[activeTab].toLowerCase();
  const has = (...vals: (string | number | null | undefined)[]) =>
    !q || vals.some((v) => String(v ?? "").toLowerCase().includes(q));

  const renderTable = () => {
    if (!data) return null;
    let total = 0;
    let header: React.ReactNode = null;
    let rows: React.ReactNode[] = [];

    if (activeTab === "differs") {
      const list = data.differs.filter((r) =>
        has(r.claimant, FIELD_LABELS[r.field] ?? r.field, r.dashValue, r.casewellValue, r.hearingDate),
      );
      total = list.length;
      header = (
        <tr><Th>Claimant</Th><Th>Hearing Date</Th><Th>Field</Th><Th>Dashboard</Th><Th>Casewell</Th></tr>
      );
      rows = list.slice(0, ROW_LIMIT).map((r) => (
        <tr key={r.itemId} className="hover:bg-muted/30">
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
      header = (
        <tr><Th>Claimant</Th><Th>SSN</Th><Th>Hearing Date</Th><Th>Possible Casewell Matches</Th></tr>
      );
      rows = list.slice(0, ROW_LIMIT).map((r) => (
        <tr key={r.itemId} className="hover:bg-muted/30 align-top">
          <Td>{r.claimant}</Td>
          <Td>{r.ssnLast4}</Td>
          <Td>{r.hearingDate}</Td>
          <Td>
            <ul className="space-y-0.5">
              {r.candidates.map((c) => (
                <li key={c.id}>
                  {c.claimantName} · {c.ssnLast4}
                  {c.hearingDate ? ` · ${c.hearingDate}` : ""}
                  <span className="text-muted-foreground">
                    {" "}({c.via === "chronicle" ? "Chronicle id" : c.via === "name_last4" ? "name + SSN" : "last name + SSN"})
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
      header = (
        <tr><Th>Claimant</Th><Th>SSN</Th><Th>Claim Type</Th><Th>Hearing Date</Th><Th>Time</Th><Th>Office</Th></tr>
      );
      rows = list.slice(0, ROW_LIMIT).map((r) => (
        <tr key={r.itemId} className="hover:bg-muted/30">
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
    return (
      <div className="rounded-lg border overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 bg-muted/30 border-b">
          <span className={cn("h-2 w-2 rounded-full", meta.dotClass)} />
          <p className={cn("text-xs font-semibold", meta.textClass)}>
            {meta.label} ({q ? `${total}/${all}` : all})
          </p>
          <div className="ml-auto relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search..."
              value={search[activeTab]}
              onChange={(e) => setSearch((s) => ({ ...s, [activeTab]: e.target.value }))}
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
      onClick={onClose}
    >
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
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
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
          {data && (
            <>
              <div className="grid grid-cols-4 gap-3">
                {order.map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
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
