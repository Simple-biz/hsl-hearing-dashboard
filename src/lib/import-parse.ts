// [HSLD-13-ST15] The spreadsheet import routes (check-duplicates, insert,
// update-duplicates, process-rescheduled) each kept their own copy of these
// rules, and the copies had drifted. One set, settled with Benedict 2026-12-24.
// Self-test: scripts/import-parse-selftest.mjs.

/** SSN last 4: the last 4 real digits. A digits-only cell shorter than 4 is
 *  a number that lost its leading zeros (CSV, or a General Excel cell), so
 *  42 is 0042. Other short input gives null rather than an invented digit. */
export function formatSSN(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  const digits = s.replace(/\D/g, "");
  if (digits.length >= 4) return digits.slice(-4);
  return /^\d{1,3}$/.test(s) ? s.padStart(4, "0") : null;
}

/** "M/D/YY", "M/D/YYYY", "YYYY-MM-DD" or an Excel serial day to "YYYY-MM-DD". */
export function parseDate(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slash) {
    const y = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    return `${y}-${slash[1].padStart(2, "0")}-${slash[2].padStart(2, "0")}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const n = Number(s);
  if (!isNaN(n) && n > 40000 && n < 60000) {
    return new Date((n - 25569) * 86400000).toISOString().split("T")[0];
  }
  return null;
}

/** "2:00 PM", "2:00:00 PM", "14:00", "14:00:00" or an Excel day fraction to
 *  "HH:MM"; anything else is returned trimmed, as before. */
export function parseTime(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const ap = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (ap) {
    let h = parseInt(ap[1], 10);
    if (ap[3].toUpperCase() === "PM" && h !== 12) h += 12;
    if (ap[3].toUpperCase() === "AM" && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${ap[2]}`;
  }
  const hm = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (hm) return `${hm[1].padStart(2, "0")}:${hm[2]}`;
  const d = Number(s);
  if (!isNaN(d) && d >= 0 && d < 1) {
    const m = Math.round(d * 1440);
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  }
  return s;
}

/** Yes/No columns: "1", "true", "yes", "y" or "✓" (any case) is checked. */
export function parseBool(raw: unknown): boolean {
  return ["1", "true", "yes", "y", "✓"].includes(String(raw ?? "").trim().toLowerCase());
}

/** A representative cell that is really an assignment status, or null. */
export function assignmentStatusFor(raw: unknown): "withdrawal" | "wd_never_assigned" | null {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "wd - never assigned" || v === "wd_never_assigned" || v === "never assigned")
    return "wd_never_assigned";
  if (v === "withdrawal" || v === "withdrawn" || v === "wd" || v.startsWith("withdrawal -") || v.startsWith("wd -"))
    return "withdrawal";
  return null;
}

/** [HSLD-13-ST50] Rows per /api/import/check-duplicates request. Vercel refuses
 *  a request or reply over 4.5 MB, and each request reloads both hearing
 *  tables, so send as few as fit. Measured on dev-env 2026-12-25 with a
 *  25-column sheet: about 350 B a row up and 320 B a row back. The budget
 *  follows this sheet's own width; the 8,000 cap keeps the reply near 2.6 MB. */
export function checkBatchSize(rows: unknown[], budget = 3_000_000): number {
  if (rows.length === 0) return 1;
  const perRow = JSON.stringify(rows).length / rows.length;
  return Math.max(1, Math.min(8000, Math.floor(budget / perRow)));
}
