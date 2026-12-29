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

// [HSLD-13-ST58] Batches for /api/import/check-duplicates. Vercel refuses a
// request or a reply over 4.5 MB, and each request reloads both hearing
// tables, so send as few as fit. Each row counts its own UTF-8 size (with its
// lookups or comments) against a 3 MB request budget; the row cap keeps a
// typical reply small, and a batch Vercel still refuses (a reply full of
// stored Post-HRG notes) is split in half and sent again.

/** UTF-8 size of a value as it goes into the request JSON. */
export function utf8Bytes(v: unknown): number {
  return new TextEncoder().encode(JSON.stringify(v ?? null)).length;
}

/** [start, end) row ranges, each within the byte budget and the row cap. */
export function planBatches(
  rowBytes: number[],
  budget = 3_000_000,
  maxRows = 6000,
): [number, number][] {
  const out: [number, number][] = [];
  let start = 0;
  let bytes = 0;
  for (let i = 0; i < rowBytes.length; i++) {
    if (i > start && (bytes + rowBytes[i] > budget || i - start >= maxRows)) {
      out.push([start, i]);
      start = i;
      bytes = 0;
    }
    bytes += rowBytes[i];
  }
  if (rowBytes.length > start) out.push([start, rowBytes.length]);
  return out;
}

/** Sheet row number of a cell ref ("B12" -> 12); data row i is sheet row i + 2. */
function refRow(ref: string): number {
  return Number(ref.replace(/^[A-Za-z]+/, ""));
}

/** Comments for data rows [start, end) only, keyed as the route reads them. */
export function commentsForRows(
  comments: Record<string, string>,
  start: number,
  end: number,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [ref, text] of Object.entries(comments)) {
    const n = refRow(ref);
    if (n >= start + 2 && n <= end + 1) out[ref] = text;
  }
  return out;
}

/** Bytes of comments per data row index, for planBatches. */
export function commentBytesByRow(
  comments: Record<string, string>,
): Record<number, number> {
  const out: Record<number, number> = {};
  for (const [ref, text] of Object.entries(comments)) {
    const i = refRow(ref) - 2;
    out[i] = (out[i] ?? 0) + utf8Bytes(ref) + utf8Bytes(text) + 2;
  }
  return out;
}

/** True when Vercel refused the request or the reply as too large, or the
 *  batch ran out of time (504): either way a smaller batch should get through. */
export async function isTooBig(res: Response): Promise<boolean> {
  if (res.status === 413 || res.status === 504) return true;
  if (res.ok) return false;
  return (await res.clone().text()).includes("PAYLOAD_TOO_LARGE");
}

/** Sends each batch; `send` returns false when the batch was too large, and
 *  that batch is split in half and sent again, down to one row. */
export async function sendBatches(
  batches: [number, number][],
  send: (start: number, end: number) => Promise<boolean>,
): Promise<void> {
  const run = async (start: number, end: number): Promise<void> => {
    if (await send(start, end)) return;
    if (end - start <= 1)
      throw new Error(`Row ${start + 2} is too large to check`);
    const mid = start + Math.floor((end - start) / 2);
    await run(start, mid);
    await run(mid, end);
  };
  for (const [start, end] of batches) await run(start, end);
}

/** New rows that repeat an earlier new row (same claimant, SSN and date, the
 *  route's in-file key) in another batch: the route only sees repeats within
 *  one request. Keeps the first; returns the rest with a reason. */
export function splitRepeats<
  T extends { claimant: string; ssn: string | null; hearing_date: string; row: number },
>(records: T[]): { kept: T[]; repeats: (T & { reason: string })[] } {
  const firstRow = new Map<string, number>();
  const kept: T[] = [];
  const repeats: (T & { reason: string })[] = [];
  for (const r of records) {
    const key = `${r.claimant}|${r.ssn ?? ""}|${r.hearing_date}`.toLowerCase();
    const first = firstRow.get(key);
    if (first === undefined) {
      firstRow.set(key, r.row);
      kept.push(r);
    } else repeats.push({ ...r, reason: `Repeats row ${first} of this file` });
  }
  return { kept, repeats };
}

/** [HSLD-13-ST62] One line of a cell comment as the comment parser writes it:
 *  "[Author - Mon D, YYYY] text", "[Author] text", "[Mon D, YYYY] text" (no
 *  author) or plain text. The date is whatever follows the last " - ", so an
 *  author holding a dash or " - " stays whole; a bracket that is only a date
 *  is a date, not an author ([HSLD-03-PR20]). */
export function parseCommentLine(line: string): {
  user: string | null;
  date: string | null;
  note: string;
} {
  const t = line.trim();
  const m = t.match(/^\[([^\]]+)\]\s*(.*)$/);
  if (!m) return { user: null, date: null, note: t };
  const inside = m[1].trim();
  const note = (m[2] ?? "").trim();
  const cut = inside.lastIndexOf(" - ");
  // The tail is a date only if it looks like one; "[Jane Doe - Paralegal]" is
  // all author. [HSLD-03-PR21]
  if (cut > 0 && looksLikeDate(inside.slice(cut + 3).trim()))
    return { user: inside.slice(0, cut).trim(), date: inside.slice(cut + 3).trim(), note };
  if (looksLikeDate(inside)) return { user: null, date: inside, note };
  return { user: inside, date: null, note };
}

/** "Mar 5, 2026", "12/20/2026" or "2026-12-20" (the shapes comments carry). */
function looksLikeDate(s: string): boolean {
  return (
    /^[A-Za-z]{3,9}\s+\d{1,2},\s+\d{4}$/.test(s) ||
    /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(s) ||
    /^\d{4}-\d{2}-\d{2}/.test(s)
  );
}

/** [HSLD-13-ST64] A comment's date ("Mar 5, 2026", "12/20/2026", "2026-12-20")
 *  as noon New York time in ISO form, so the note viewers show that day with a
 *  time instead of midnight or the day before. Anything else is kept as is. */
export function commentDateIso(date: string): string {
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const t = date.trim();
  let y = 0, m = 0, d = 0;
  let r = t.match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{1,2}),\s+(\d{4})$/);
  if (r) [y, m, d] = [+r[3], MONTHS.indexOf(r[1].toLowerCase()) + 1, +r[2]];
  else if ((r = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/)))
    [y, m, d] = [r[3].length === 2 ? 2000 + +r[3] : +r[3], +r[1], +r[2]];
  else if ((r = t.match(/^(\d{4})-(\d{2})-(\d{2})$/))) [y, m, d] = [+r[1], +r[2], +r[3]];
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return date;
  // 17:00 UTC is noon in New York in winter and 1 PM in summer; step back to noon.
  const guess = new Date(Date.UTC(y, m - 1, d, 17));
  // A day that does not exist (2/30) would roll into the next month. [HSLD-03-PR21]
  if (guess.getUTCMonth() !== m - 1 || guess.getUTCDate() !== d) return date;
  const nyHour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(guess),
  );
  return new Date(guess.getTime() - (nyHour - 12) * 3_600_000).toISOString();
}

/** [HSLD-03-PR21] True when a new note's text is already stored, either as one
 *  note or as a run of consecutive notes (imports before [HSLD-13-ST64] split a
 *  multi-line reply into one note per line). Pass normalized texts. */
export function noteAlreadyStored(stored: string[], text: string): boolean {
  for (let i = 0; i < stored.length; i++) {
    let run = "";
    for (let j = i; j < stored.length && run.length < text.length; j++) {
      run = run ? `${run} ${stored[j]}` : stored[j];
      if (run === text) return true;
    }
  }
  return false;
}

/** [HSLD-13-ST71] The bad date in a row, if any: each value must be empty or a
 *  real "YYYY-MM-DD" day (Postgres rejects 2026-02-30 and stops the import). */
export function badDate(values: Record<string, string | null | undefined>): string | null {
  for (const [field, v] of Object.entries(values)) {
    if (!v) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
    if (!m || !d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return `${field} "${v}" is not a real date`;
  }
  return null;
}

/** [HSLD-13-ST86] Import Raw's duplicate key, one copy for the check and the
 *  import: name without a trailing "(...)", lowercased; the last 4 SSN digits,
 *  or "" when there are none; the date as given. */
export function rawHearingKey(claimant: unknown, ssn: unknown, date: unknown): string {
  const base = String(claimant ?? "").replace(/\s*\([^)]+\)\s*$/, "").trim().toLowerCase();
  const digits = String(ssn ?? "").replace(/\D/g, "").slice(-4);
  return `${base}|${digits && digits.padStart(4, "0")}|${String(date ?? "")}`;
}

/** [HSLD-03-PR32] parseDate, plus the forms Postgres DATE also read before
 *  Import Raw checked dates itself: a trailing time ("1/5/2026 0:00",
 *  "2026-01-05T00:00:00") and, when there is a 4-digit year, what Date.parse
 *  reads ("2026/01/05", "Jan 5 2026"). Anything else is null. */
export function parseDateLenient(raw: unknown): string | null {
  const s = String(raw ?? "").trim().replace(/[ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*(AM|PM)?Z?$/i, "");
  const d = parseDate(s);
  if (d || !/\b\d{4}\b/.test(s)) return d;
  const ms = Date.parse(s);
  if (isNaN(ms)) return null;
  const x = new Date(ms);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}
