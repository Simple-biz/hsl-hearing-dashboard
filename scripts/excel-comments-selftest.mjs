// Self-test for the pure parts of src/lib/excel-comments.ts ([HSLD-13-ST45]).
// Run: node scripts/excel-comments-selftest.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
const { joinThreads, legacyCellNotes, sheetComments } = await import(pathToFileURL(path.resolve("src/lib/excel-comments.ts")).href);

// A comment with replies: one note, each on its own line, in order, with author and date
const threads = joinThreads([
  { ref: "B2", author: "Ann Lee", dT: "2026-03-05T14:00:00.00", text: " Needs MR " },
  { ref: "B2", author: "Bo Cruz", dT: "2026-03-06T09:00:00.00", text: "Requested" },
  { ref: "B2", author: "", dT: "", text: "Got it" },
  { ref: "C9", author: "Ann Lee", dT: "", text: "Only author" },
  { ref: "D1", author: "", dT: "", text: "   " },
]);
assert.equal(threads.B2, "[Ann Lee - Mar 5, 2026] Needs MR\n[Bo Cruz - Mar 6, 2026] Requested\nGot it");
assert.equal(threads.C9, "[Ann Lee] Only author");
assert.equal("D1" in threads, false);

// A plain (old-style) note, with and without an author; sheet metadata skipped
const ws = {
  "!ref": "A1:C3",
  A1: { v: "x", c: [{ a: "Cy", t: " Plain note " }] },
  A2: { v: "y", c: [{ t: "No author" }, { t: "" }] },
  A3: { v: "z" },
  B2: { v: "w", c: [{ a: "Excel", t: "[Threaded comment] placeholder" }] },
};
assert.deepEqual(legacyCellNotes(ws), {
  A1: "[Cy] Plain note",
  A2: "No author",
  B2: "[Excel] [Threaded comment] placeholder",
});

// A cell with both: the threaded comment wins; other notes stay
const merged = sheetComments(ws, threads);
assert.equal(merged.B2, threads.B2);
assert.equal(merged.A1, "[Cy] Plain note");
assert.equal(merged.C9, "[Ann Lee] Only author");
assert.deepEqual(sheetComments(ws), legacyCellNotes(ws));

// A reply written over several lines stays one line ([HSLD-13-ST64])
assert.equal(joinThreads([{ ref: "E5", author: "Jane", dT: "", text: "Requested MER\nFollow up  \r\n Friday" }]).E5, "[Jane] Requested MER Follow up Friday");

// [HSLD-03-PR21] a multi-line old-style note is one line; a bad time adds no date
const NL = String.fromCharCode(10);
assert.equal(legacyCellNotes({ F1: { c: [{ a: "Ann", t: "Sent EM" + NL + "waiting on reply" }] } }).F1, "[Ann] Sent EM waiting on reply");
assert.equal(joinThreads([{ ref: "G1", author: "Jane", dT: "not a time", text: "x" }]).G1, "[Jane] x");

console.log("excel-comments self-test passed");
