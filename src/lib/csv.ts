// [HSLD-13-ST36] One CSV reader for the CSV Compare and Casewell Compare
// windows, Import Raw and the Rep Docs import. The four hand-written copies
// split the text into lines before reading quotes, so a quoted cell holding a
// line break became two broken rows, and they dropped the quote in `""`.
// Self-test: scripts/csv-selftest.mjs.

/** Rows of raw (untrimmed) cells. A quote opens or closes quoting anywhere in
 *  a cell, as the old copies did; inside quotes `""` is one quote and commas
 *  and line breaks are kept. CRLF, LF and CR end a row; a trailing line break
 *  adds no empty row; a leading byte-order mark is dropped. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
