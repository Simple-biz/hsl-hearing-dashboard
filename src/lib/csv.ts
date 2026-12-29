// [HSLD-13-ST36] One CSV reader for the CSV Compare and Casewell Compare
// windows, Import Raw and the Rep Docs import. The four hand-written copies
// split the text into lines before reading quotes, so a quoted cell holding a
// line break became two broken rows, and they dropped the quote in `""`.
// Self-test: scripts/csv-selftest.mjs.

/** Records with the 1-based file line each starts on ([HSLD-13-ST89]), so
 *  "Row N" labels stay right after blank lines and multi-line cells.
 *  A quote at the start of a cell opens quoting; inside quotes `""` is one
 *  quote and commas and line breaks are kept. A quote anywhere else is an
 *  ordinary character (5'10" tall). A quoted cell that never closes is read
 *  again with that quote as an ordinary character, so one stray quote cannot
 *  swallow the rest of the file ([HSLD-03-PR34]). CRLF, LF and CR end a row;
 *  a trailing line break adds no empty row; a leading byte-order mark is
 *  dropped. Cells are not trimmed. */
export function parseCsvLines(text: string): { cells: string[]; line: number }[] {
  let s = text.replace(/^﻿/, "");
  for (;;) {
    const rows: { cells: string[]; line: number }[] = [];
    let row: string[] = [];
    let cell = "";
    let started = false; // the cell has non-space content or a quote already
    let quoteAt = -1; // where the open quoted cell began
    let line = 1; // the file line we are on
    let rowLine = 1; // the line the current record began on
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      const isBreak = c === "\n" || c === "\r";
      if (isBreak && c === "\r" && s[i + 1] === "\n") i++;
      if (quoteAt >= 0) {
        if (isBreak) {
          cell += c === "\r" && s[i] === "\n" ? "\r\n" : c;
          line++;
        } else if (c !== '"') cell += c;
        else if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoteAt = -1;
      } else if (c === '"' && !started) {
        quoteAt = i;
        started = true;
      } else if (c === ",") {
        row.push(cell);
        cell = "";
        started = false;
      } else if (isBreak) {
        row.push(cell);
        rows.push({ cells: row, line: rowLine });
        line++;
        rowLine = line;
        row = [];
        cell = "";
        started = false;
      } else {
        cell += c;
        if (c !== " " && c !== "\t") started = true; // `a, "b"` still opens quoting
      }
    }
    if (quoteAt >= 0) {
      // unclosed: drop that one quote and read again, as the old copies did
      s = s.slice(0, quoteAt) + s.slice(quoteAt + 1);
      continue;
    }
    if (cell !== "" || row.length > 0) {
      row.push(cell);
      rows.push({ cells: row, line: rowLine });
    }
    return rows;
  }
}

/** Rows of raw (untrimmed) cells; see parseCsvLines. */
export const parseCsv = (text: string): string[][] => parseCsvLines(text).map((r) => r.cells);

/** A row that was a blank line: one empty cell. A row of only commas is not. */
export const isBlankLine = (row: string[]) => row.length === 1 && row[0].trim() === "";
