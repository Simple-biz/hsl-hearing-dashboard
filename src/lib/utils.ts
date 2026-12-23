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

/** Download rows as a CSV file (quoted cells). Shared by the MR, Patient
 *  Portal and RFC exports. [HSLD-13-ST29] */
export function exportToCsv(filename: string, rows: unknown[][]): void {
  const csv = rows
    .map((r) => r.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Every page of a paged server fetch (the servers cap a page at 500 rows),
 *  for exports that must hold all filtered rows. [HSLD-13-ST29] */
export async function fetchAllPages<R extends { total_pages: number }, T>(
  fetchPage: (page: number) => Promise<R>,
  items: (r: R) => T[],
): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page++) {
    const r = await fetchPage(page);
    all.push(...items(r));
    if (page >= r.total_pages) break;
  }
  return all;
}
