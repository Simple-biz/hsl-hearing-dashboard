// [HSLD-13-ST36] One CSV reader for the CSV Compare and Casewell Compare
// windows, Import Raw and the Rep Docs import. The four hand-written copies
// split the text into lines before reading quotes, so a quoted cell holding a
// line break became two broken rows, and they dropped the quote in `""`.
// Self-test: scripts/csv-selftest.mjs.

/** Records with the row number Excel shows for each ([HSLD-13-ST89],
 *  Benedict's choice): blank lines count as rows, and a cell holding a line
 *  break stays one row, so "Row N" labels match the sheet staff open.
 *  A quote at the start of a cell opens quoting; inside quotes `""` is one
 *  quote and commas and line breaks are kept. A quote anywhere else is an
 *  ordinary character (5'10" tall). A quoted cell that never closes is read
 *  again with that quote as an ordinary character, so one stray quote cannot
 *  swallow the rest of the file ([HSLD-03-PR34]). CRLF, LF and CR end a row;
 *  a trailing line break adds no empty row; a leading byte-order mark is
 *  dropped. Cells are not trimmed. */
export function parseCsvRecords(text: string): { cells: string[]; row: number }[] {
  let s = text.replace(/^\uFEFF/, "");
  for (;;) {
    const rows: { cells: string[]; row: number }[] = [];
    let row: string[] = [];
    let cell = "";
    let started = false; // the cell has non-space content or a quote already
    let quoteAt = -1; // where the open quoted cell began
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoteAt >= 0) {
        if (c !== '"') cell += c;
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
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && s[i + 1] === "\n") i++;
        row.push(cell);
        rows.push({ cells: row, row: rows.length + 1 });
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
      rows.push({ cells: row, row: rows.length + 1 });
    }
    return rows;
  }
}

/** Rows of raw (untrimmed) cells; see parseCsvRecords. */
export const parseCsv = (text: string): string[][] => parseCsvRecords(text).map((r) => r.cells);

/** A row that was a blank line: one empty cell. A row of only commas is not. */
export const isBlankLine = (row: string[]) => row.length === 1 && row[0].trim() === "";
