// [HSLD-13-ST13] One parser for stored Post-HRG note threads (hearings.post_hrg_notes
// and post_hrg_development.*_notes). The server copies used to rebuild each note
// from user/date/note only, so adding or deleting a note dropped every note's
// `edits` history, and stored text that was not a JSON list (some imports write
// it) was turned into an empty list and lost on the next save. Indexes match the
// client parsers (post-hrg-review-modal.tsx, post-hrg-client.tsx), which delete
// and edit by position.

export type StoredNote = {
  user: string;
  date: string;
  note: string;
  edits?: { at: string; prev: string }[];
  [key: string]: unknown;
};

export function parseStoredNotes(raw: unknown): StoredNote[] {
  if (raw === null || raw === undefined || raw === "") return [];
  const text = typeof raw === "string" ? raw : JSON.stringify(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  // Same rule as the client parsers: anything that is not a list is one note.
  if (!Array.isArray(parsed)) return text.trim() ? [{ user: "System", date: "", note: text }] : [];
  return parsed.map((value) => {
    const item: Record<string, unknown> =
      value && typeof value === "object" ? (value as Record<string, unknown>) : { note: value };
    const edits = Array.isArray(item.edits)
      ? item.edits
          .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
          .map((e) => ({ at: String(e.at ?? ""), prev: String(e.prev ?? "") }))
      : undefined;
    return {
      ...item,
      user: String(item.user ?? item.author ?? item.author_name ?? "Unknown"),
      date: String(item.date ?? item.created_at ?? ""),
      note: String(item.note ?? item.content ?? ""),
      edits: edits && edits.length ? edits : undefined,
    };
  });
}

/** True when the note at `index` is still the one the caller loaded. */
export function sameNote(note: StoredNote | undefined, expected: { date: string; note: string }): boolean {
  return !!note && note.date === expected.date && note.note === expected.note;
}
