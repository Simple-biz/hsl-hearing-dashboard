// Self-test for src/lib/csv.ts ([HSLD-13-ST36]). Run: node --experimental-strip-types scripts/csv-selftest.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
const { parseCsv, parseCsvRecords, isBlankLine } = await import(pathToFileURL(path.resolve("src/lib/csv.ts")).href);

// plain rows, LF and CRLF, trailing newline adds no row
assert.deepEqual(parseCsv("a,b\n1,2\n"), [["a", "b"], ["1", "2"]]);
assert.deepEqual(parseCsv("a,b\r\n1,2\r\n"), [["a", "b"], ["1", "2"]]);
assert.deepEqual(parseCsv("a,b\r1,2"), [["a", "b"], ["1", "2"]]);
// empty cells, and an empty quoted cell
assert.deepEqual(parseCsv("a,,c\n,\n\"\",x"), [["a", "", "c"], ["", ""], ["", "x"]]);
// a quoted line break stays in one cell, LF or CRLF
assert.deepEqual(parseCsv('n,note\n1,"line one\nline two"\n2,x'), [["n", "note"], ["1", "line one\nline two"], ["2", "x"]]);
assert.deepEqual(parseCsv('1,"a\r\nb",c\r\n'), [["1", "a\r\nb", "c"]]);
// an escaped quote is one quote; a quoted comma stays
assert.deepEqual(parseCsv('"say ""hi""","a,b"'), [['say "hi"', "a,b"]]);
// cells are not trimmed; callers trim as they did before
assert.deepEqual(parseCsv(' a , "b" '), [[" a ", " b "]]);
// blank lines come back as one empty cell, for callers to skip
assert.deepEqual(parseCsv("a\n\nb"), [["a"], [""], ["b"]]);
// a byte-order mark does not stick to the first header
assert.deepEqual(parseCsv("\uFEFFClaimant,SSN\nDoe,1234"), [["Claimant", "SSN"], ["Doe", "1234"]]);
assert.deepEqual(parseCsv(""), []);

// [HSLD-03-PR34] a stray quote mid-cell is a character and swallows nothing
assert.deepEqual(parseCsv("name,notes\nDoe,5'10\" tall\nRoe,x\nPoe,y\n"), [["name", "notes"], ["Doe", "5'10\" tall"], ["Roe", "x"], ["Poe", "y"]]);
assert.deepEqual(parseCsv('O"Brien,1\nRoe,2'), [['O"Brien', "1"], ["Roe", "2"]]);
// an opening quote that never closes is dropped, and every row survives
assert.deepEqual(parseCsv('"Doe,1\nRoe,2\nPoe,3\n'), [["Doe", "1"], ["Roe", "2"], ["Poe", "3"]]);
assert.deepEqual(parseCsv('a,"ok"\nb,"x\ny"\nc,"open'), [["a", "ok"], ["b", "x\ny"], ["c", "open"]]);
// a row of only commas is a row, not a blank line
assert.equal(isBlankLine(parseCsv(",,,")[0]), false);
assert.equal(isBlankLine(parseCsv("a\n\nb")[1]), true);

// [HSLD-13-ST89] each record has its Excel row: a blank line is a row, a multi-line cell is one row
assert.deepEqual(parseCsvRecords('h\n\n"a\nb"\nc\r\n"x\r\ny\r\nz"\r\nlast').map((r) => r.row), [1, 2, 3, 4, 5, 6]);
assert.deepEqual(parseCsvRecords('"a\r\nb",c').map((r) => r.cells), [["a\r\nb", "c"]]);

console.log("csv self-test passed");
