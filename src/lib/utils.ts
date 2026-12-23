import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(date: string | null): string {
  if (!date) return "—";
  return new Date(date + "T00:00:00").toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  });
}

export function formatTime(time: string | null): string {
  if (!time) return "—";
  const [h, m] = time.split(":");
  const hour = parseInt(h);
  const ampm = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 || 12;
  return `${h12}:${m} ${ampm}`;
}

/**
 * Sheet data rows minus trailing blank rows. Interior blank rows stay, so a
 * row's position still matches its sheet row: the import servers find each
 * row's hyperlinks and cell comments by address (row index + 2). Filtering
 * them out shifted links and notes onto the next claimant. [HSLD-13-ST9]
 */
export function trimTrailingBlankRows(rows: unknown[][]): unknown[][] {
  let end = rows.length;
  while (end > 0 && !rows[end - 1].some((c) => c !== "")) end--;
  return rows.slice(0, end);
}

/** Rows with any value, for the row counts shown (interior blank rows are kept above). */
export function filledRowCount(rows: unknown[][]): number {
  return rows.filter((r) => r.some((c) => c !== "")).length;
}

export function truncate(str: string | null, len: number): string {
  if (!str) return "—";
  return str.length > len ? str.slice(0, len) + "…" : str;
}
