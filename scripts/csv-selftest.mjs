// Self-test for src/lib/csv.ts ([HSLD-13-ST36]). Run: node --experimental-strip-types scripts/csv-selftest.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
const { parseCsv } = await import(pathToFileURL(path.resolve("src/lib/csv.ts")).href);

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
assert.deepEqual(parseCsv("﻿Claimant,SSN\nDoe,1234"), [["Claimant", "SSN"], ["Doe", "1234"]]);
assert.deepEqual(parseCsv(""), []);

console.log("csv self-test passed");
