// [HSLD-13-ST13] One parser for stored Post-HRG note threads (hearings.post_hrg_notes
// and post_hrg_development.*_notes). The server copies used to rebuild each note
// from user/date/note only, so adding or deleting a note dropped every note's
// `edits` history, and plain text that is not JSON (some imports write it) was
// turned into an empty list and lost on the next save.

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
    // Same rule as the dashboard's client parser: keep the text as one note.
    return text.trim() ? [{ user: "System", date: "", note: text }] : [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
    .map((item) => ({
      ...item,
      user: String(item.user ?? item.author ?? item.author_name ?? "Unknown"),
      date: String(item.date ?? item.created_at ?? ""),
      note: String(item.note ?? item.content ?? ""),
    }));
}
