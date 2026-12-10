/**
 * [HSLD-12] Casewell Check comparison rules: pure functions, no DB or API.
 *
 * compareHearing() says, per dash column, whether Casewell's value differs and
 * what to propose. It never proposes a blank: an empty Casewell value means
 * "Casewell doesn't know", not "clear it". Office parsing, claim type mapping
 * and the name suffix strip moved here from casewell-compare-modal.tsx
 * ([HSLD-08]) unchanged, so both checks read Casewell the same way.
 *
 * Self-test: node scripts/casewell-check-selftest.mjs
 */

const US_STATE_ABBR = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID",
  "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS",
  "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK",
  "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV",
  "WI", "WY", "PR", "DC",
]);

// "Hearing office" shows up in three shapes: "City, ST", "City, ST (Suffix)",
// and a comma-less "CITY ST" (e.g. "LAS VEGAS NV"), plus bare city names with
// no state at all (e.g. "Wichita"). Only split off a state when it's confirmed
// against the US state abbreviation list, never by position alone, otherwise
// keep the whole string as the city rather than guessing.
export function splitOffice(office: string): { city: string; state: string } {
  const commaMatch = office.match(/^(.*),\s*([A-Z]{2})(?:\s*\([^)]*\))?\s*$/);
  if (commaMatch && US_STATE_ABBR.has(commaMatch[2]))
    return { city: commaMatch[1].trim(), state: commaMatch[2] };
  const tokens = office.trim().split(/\s+/);
  const last = tokens[tokens.length - 1];
  if (tokens.length > 1 && US_STATE_ABBR.has(last))
    return { city: tokens.slice(0, -1).join(" "), state: last };
  return { city: office.trim(), state: "" };
}

// A hearing imported as "Name (Rescheduled)" keeps the suffix in the dash;
// strip it before comparing names so it never reads as a different person.
export const stripSuffix = (name: string) =>
  name.replace(/\s*\([^)]+\)\s*$/g, "").trim();

/** Casewell's "T2" / "T16" / "T2, T16" to the dash's stored claim_type values. */
export function mapClaimType(casewell: string): string {
  const ct = casewell.toUpperCase();
  const hasT2 = ct.includes("T2");
  const hasT16 = ct.includes("T16");
  if (hasT2 && hasT16) return "Concurrent";
  if (hasT2) return "Title II";
  if (hasT16) return "Title XVI";
  return casewell;
}

/** Lowercase letter tokens, order ignored: "Smith, John A." === "john a smith". */
export const nameKey = (s: string) =>
  stripSuffix(s || "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");

// Only codes both systems use. Dash MSTA/HA and Casewell AT/AKT/HT are not
// compared until Ems confirms how they map.
const SHARED_TIME_ZONES = new Set(["ET", "CT", "MT", "PT"]);

/** Casewell "9:30 AM ET" to { time: "09:30", zone: "ET" }; null if not that shape. */
export function parseCasewellTime(text: string): { time: string; zone: string } | null {
  const m = (text || "").trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)(?:\s+([A-Z]{1,4}))?$/i);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toUpperCase() === "PM") h += 12;
  return { time: `${String(h).padStart(2, "0")}:${m[2]}`, zone: (m[4] || "").toUpperCase() };
}

export interface DashHearingForCheck {
  id: number;
  claimant: string | null;
  ssn_last_4: string | null;
  claim_type: string | null;
  hearing_date: string | null; // YYYY-MM-DD
  hearing_time: string | null; // HH:MM or HH:MM:SS
  time_zone: string | null;
  city: string | null;
  state: string | null;
}

export interface CasewellClientForCheck {
  claimantName: string;
  ssnLast4: string;
  claimType: string;
  hearingScheduleDate: string | null;
  hearingTime: string;
  hearingTimezone: string | null;
  office: string;
}

/** One proposed change: set dash column `field` to `casewellValue`. */
export interface CheckProposal {
  field:
    | "claimant"
    | "ssn_last_4"
    | "claim_type"
    | "hearing_date"
    | "hearing_time"
    | "time_zone"
    | "city"
    | "state";
  casewellValue: string;
}

const clean = (v: string | null | undefined) => (v ?? "").trim();

/**
 * Compare one dash hearing with its Casewell client. `isLatest` is true only
 * for the client's latest dash hearing: Casewell holds one hearing date per
 * client, so date, time and office are only compared there (older hearings
 * are history).
 */
export function compareHearing(
  dash: DashHearingForCheck,
  cw: CasewellClientForCheck,
  isLatest: boolean,
): CheckProposal[] {
  const out: CheckProposal[] = [];
  const propose = (field: CheckProposal["field"], dashValue: string, cwValue: string) => {
    if (cwValue && cwValue !== dashValue) out.push({ field, casewellValue: cwValue });
  };

  // Name: compare tokens; propose Casewell's spelling, keeping the dash's suffix.
  const cwName = clean(cw.claimantName);
  if (cwName && nameKey(cwName) !== nameKey(clean(dash.claimant))) {
    const suffix = clean(dash.claimant).slice(stripSuffix(clean(dash.claimant)).length);
    out.push({ field: "claimant", casewellValue: cwName + suffix });
  }

  const ssn = (s: string) => (/^\d{1,4}$/.test(s) && Number(s) > 0 ? s.padStart(4, "0") : "");
  propose("ssn_last_4", ssn(clean(dash.ssn_last_4)), ssn(clean(cw.ssnLast4)));
  propose("claim_type", clean(dash.claim_type), clean(cw.claimType) ? mapClaimType(clean(cw.claimType)) : "");

  if (!isLatest) return out;

  propose("hearing_date", clean(dash.hearing_date), clean(cw.hearingScheduleDate));

  const t = parseCasewellTime(cw.hearingTime);
  if (t) {
    propose("hearing_time", clean(dash.hearing_time).slice(0, 5), t.time);
    const zone = clean(cw.hearingTimezone).toUpperCase() || t.zone;
    const dashZone = clean(dash.time_zone).toUpperCase();
    if (SHARED_TIME_ZONES.has(zone) && (!dashZone || SHARED_TIME_ZONES.has(dashZone))) {
      propose("time_zone", dashZone, zone);
    }
  }

  const office = clean(cw.office) ? splitOffice(clean(cw.office)) : null;
  if (office) {
    propose("city", clean(dash.city), office.city);
    propose("state", clean(dash.state), office.state);
  }
  return out;
}

/**
 * The latest dash hearing per Casewell client: the one with the latest
 * hearing_date, ties broken by the highest id. Hearings with no date never win
 * over one that has a date.
 */
export function latestHearingIds(
  hearings: { id: number; casewell_client_id: number | string | null; hearing_date: string | null }[],
): Set<number> {
  const best = new Map<string, { id: number; date: string }>();
  for (const h of hearings) {
    if (h.casewell_client_id == null) continue;
    const key = String(h.casewell_client_id);
    const date = h.hearing_date ?? "";
    const cur = best.get(key);
    if (!cur || date > cur.date || (date === cur.date && h.id > cur.id)) best.set(key, { id: h.id, date });
  }
  return new Set([...best.values()].map((b) => b.id));
}
