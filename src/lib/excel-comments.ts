// [HSLD-13-ST45] Cell comments from an uploaded .xlsx, once for the Import,
// Import-Compare and Post-HRG Dev pages (each kept its own copy).
// Self-test: scripts/excel-comments-selftest.mjs (the pure parts).

const TC_NS =
  "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments";

export interface ThreadEntry {
  ref: string;
  author: string;
  dT: string;
  text: string;
}

/** One note per cell: each comment and reply on its own line, in file order,
 *  prefixed with "[author - Mon D, YYYY]" when known. */
export function joinThreads(entries: ThreadEntry[]): Record<string, string> {
  const byRef: Record<string, string[]> = {};
  for (const e of entries) {
    // One line per reply, so a multi-line reply stays one note. [HSLD-13-ST64]
    const text = e.text.replace(/\s*\r?\n\s*/g, " ").trim();
    if (!e.ref || !text) continue;
    let datePart = "";
    const when = e.dT ? new Date(e.dT) : null;
    // A malformed time would print "Invalid Date". [HSLD-03-PR21]
    if (when && !isNaN(when.getTime()))
      datePart = when.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    const prefix =
      e.author && datePart
        ? `[${e.author} - ${datePart}] `
        : e.author
          ? `[${e.author}] `
          : datePart
            ? `[${datePart}] `
            : "";
    (byRef[e.ref] ??= []).push(prefix + text);
  }
  const out: Record<string, string> = {};
  for (const [ref, texts] of Object.entries(byRef)) out[ref] = texts.join("\n");
  return out;
}

/** Old-style notes SheetJS puts on each cell as `c`. */
export function legacyCellNotes(
  ws: Record<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [cell, val] of Object.entries(ws)) {
    if (cell.startsWith("!")) continue;
    const c = (val as { c?: { t?: string; a?: string }[] } | null)?.c;
    if (!Array.isArray(c) || c.length === 0) continue;
    const parts = c
      .map((n) => {
        // One line per note, as threaded replies. [HSLD-03-PR21]
        const text = (n.t || "").replace(/\s*\r?\n\s*/g, " ").trim();
        if (!text) return "";
        return n.a ? `[${n.a}] ${text}` : text;
      })
      .filter(Boolean);
    if (parts.length > 0) out[cell] = parts.join("\n");
  }
  return out;
}

/** A sheet's notes: old-style notes, with a threaded comment winning on the
 *  same cell (Excel keeps a placeholder note beside every threaded one). */
export function sheetComments(
  ws: Record<string, unknown>,
  threaded?: Record<string, string>,
): Record<string, string> {
  return { ...legacyCellNotes(ws), ...(threaded ?? {}) };
}

/** Threaded comments per sheet index, read from the .xlsx zip in the browser
 *  (needs DOMParser). Not an .xlsx, or anything unreadable: what was read so far. */
export async function extractThreadedComments(
  data: Uint8Array,
  sheetCount: number,
): Promise<Record<number, Record<string, string>>> {
  const result: Record<number, Record<string, string>> = {};
  try {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(data);
    const parse = (xml: string) =>
      new DOMParser().parseFromString(xml, "text/xml");
    const byTag = (doc: Document | Element, tag: string) => {
      const els = doc.getElementsByTagNameNS(TC_NS, tag);
      return els.length > 0 ? els : doc.getElementsByTagName(tag);
    };
    const people: Record<string, string> = {};
    const personFile = zip.file("xl/persons/person.xml");
    if (personFile) {
      for (const p of Array.from(byTag(parse(await personFile.async("text")), "person"))) {
        const id = p.getAttribute("id") || "";
        const name = p.getAttribute("displayName") || "";
        if (id && name) people[id] = name;
      }
    }
    for (let si = 0; si < sheetCount; si++) {
      const relsFile = zip.file(`xl/worksheets/_rels/sheet${si + 1}.xml.rels`);
      if (!relsFile) continue;
      const rels = parse(await relsFile.async("text")).getElementsByTagName("Relationship");
      for (const rel of Array.from(rels)) {
        if (!(rel.getAttribute("Type") || "").includes("threadedComment")) continue;
        const tcFile = zip.file((rel.getAttribute("Target") || "").replace(/^\.\.\//, "xl/"));
        if (!tcFile) continue;
        const entries: ThreadEntry[] = [];
        for (const tc of Array.from(byTag(parse(await tcFile.async("text")), "threadedComment"))) {
          const textEl = byTag(tc, "text")[0];
          entries.push({
            ref: tc.getAttribute("ref") || "",
            author: people[tc.getAttribute("personId") || ""] || "",
            dT: tc.getAttribute("dT") || "",
            text: textEl?.textContent || "",
          });
        }
        result[si] = { ...(result[si] ?? {}), ...joinThreads(entries) };
      }
    }
  } catch {
    /* not an .xlsx, or JSZip unavailable: keep what was read */
  }
  return result;
}
