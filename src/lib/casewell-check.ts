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
// Minutes behind ET. Exact all year: these four change for DST on the same day.
const MINUTES_BEHIND_ET: Record<string, number> = { ET: 0, CT: 60, MT: 120, PT: 180 };
const etMinutes = (hhmm: string, zone: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h * 60 + m + MINUTES_BEHIND_ET[zone] + 1440) % 1440;
};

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
    const dashTime = clean(dash.hearing_time).slice(0, 5);
    const zone = clean(cw.hearingTimezone).toUpperCase() || t.zone;
    const dashZone = clean(dash.time_zone).toUpperCase();
    // Casewell keeps local time + local zone; many dash rows keep the same
    // moment in ET ("10:30 ET" vs "9:30 CT"). Same moment is not a difference.
    const sameMoment =
      dashTime !== "00:00" && SHARED_TIME_ZONES.has(zone) && SHARED_TIME_ZONES.has(dashZone) &&
      etMinutes(dashTime, dashZone) === etMinutes(t.time, zone);
    // [HSLD-12-ST5] Time and zone go together: if either zone is outside the
    // shared set (AKT, HT, AT in Casewell; MSTA, HA in the dash), the zone
    // can't be proposed, and a time alone would be read in the wrong zone.
    const zonesShared = SHARED_TIME_ZONES.has(zone) && (!dashZone || SHARED_TIME_ZONES.has(dashZone));
    if (zonesShared && !sameMoment) {
      propose("hearing_time", dashTime, t.time);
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

/** A dash hearing as the sweep reads it: the compared columns plus its link. */
export interface DashHearingForPlan extends DashHearingForCheck {
  casewell_client_id: number | string | null;
  legacy_id: number | string | null; // Chronicle id from chronicle_link
}

/** A Casewell client from the sweep, with what the unlinked search needs. */
export interface CasewellClientForPlan extends CasewellClientForCheck {
  id: number;
  legacyClientId: number | null;
  lastName: string;
}

export interface CheckPlan {
  /** Hearings whose client was in the sweep: their differs items are authoritative. */
  comparedHearingIds: number[];
  differs: { hearingId: number; casewellClientId: number; field: string; casewellValue: string }[];
  /** Unlinked hearings with at least one candidate client. */
  unlinked: { hearingId: number; casewellValue: string }[];
  /** Unlinked hearings with no candidate in the sweep (counted only). */
  unlinkedNoCandidate: number;
  casewellOnly: { casewellClientId: number; casewellValue: string }[];
}

const last4 = (s: string | null | undefined) => {
  const v = clean(s);
  return /^\d{1,4}$/.test(v) && Number(v) > 0 ? v.padStart(4, "0") : "";
};

/**
 * Turn one complete sweep into Casewell Check items. `archivedClientIds` are
 * clients linked only through archived hearings, which never count as
 * Casewell-only (the old Compare's "archived" tab).
 *
 * - differs: every linked hearing whose client was swept, via compareHearing.
 * - unlinked: up to three candidates, by Chronicle id, then full name + last 4,
 *   then last name + last 4 (the backfill's tiers, plus a looser third).
 * - casewell_only: a swept client with a hearing date that no dash hearing
 *   (active or archived) is linked to and no unlinked hearing names as a
 *   candidate, the old Compare's "new" tab.
 */
export function planCheckItems(
  clients: CasewellClientForPlan[],
  hearings: DashHearingForPlan[],
  archivedClientIds: Set<number>,
): CheckPlan {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const plan: CheckPlan = { comparedHearingIds: [], differs: [], unlinked: [], unlinkedNoCandidate: 0, casewellOnly: [] };

  const latest = latestHearingIds(hearings);
  const linkedClients = new Set<number>(archivedClientIds);
  const unlinked: DashHearingForPlan[] = [];
  for (const h of hearings) {
    if (h.casewell_client_id == null) {
      unlinked.push(h);
      continue;
    }
    const cid = Number(h.casewell_client_id);
    linkedClients.add(cid);
    const cw = byId.get(cid);
    if (!cw) continue; // client not at Hearing level now: nothing to compare against
    plan.comparedHearingIds.push(h.id);
    for (const p of compareHearing(h, cw, latest.has(h.id))) {
      plan.differs.push({ hearingId: h.id, casewellClientId: cid, field: p.field, casewellValue: p.casewellValue });
    }
  }

  if (unlinked.length) {
    const byLegacy = new Map<number, CasewellClientForPlan>();
    const byName = new Map<string, CasewellClientForPlan[]>();
    const byLast = new Map<string, CasewellClientForPlan[]>();
    const push = (m: Map<string, CasewellClientForPlan[]>, k: string, c: CasewellClientForPlan) => {
      if (!k) return;
      const list = m.get(k);
      if (list) list.push(c);
      else m.set(k, [c]);
    };
    for (const c of clients) {
      if (c.legacyClientId) byLegacy.set(c.legacyClientId, c);
      const s = last4(c.ssnLast4);
      if (!s) continue;
      push(byName, `${nameKey(c.claimantName)}|${s}`, c);
      // Casewell's last name, as letters only; matched against every dash name token
      // below, so "First Last" and "Last, First" both match.
      if (nameKey(c.lastName)) push(byLast, `${nameKey(c.lastName)}|${s}`, c);
    }
    const claimed = new Set<number>();
    for (const h of unlinked) {
      const found: { c: CasewellClientForPlan; via: string }[] = [];
      const add = (c: CasewellClientForPlan | undefined, via: string) => {
        if (c && found.length < 3 && !found.some((f) => f.c.id === c.id)) found.push({ c, via });
      };
      if (h.legacy_id != null) add(byLegacy.get(Number(h.legacy_id)), "chronicle");
      const s = last4(h.ssn_last_4);
      if (s) {
        for (const c of byName.get(`${nameKey(clean(h.claimant))}|${s}`) ?? []) add(c, "name_last4");
        for (const token of nameKey(clean(h.claimant)).split(" ")) {
          for (const c of byLast.get(`${token}|${s}`) ?? []) add(c, "last_name_last4");
        }
      }
      if (!found.length) {
        plan.unlinkedNoCandidate++;
        continue;
      }
      for (const f of found) claimed.add(f.c.id);
      plan.unlinked.push({
        hearingId: h.id,
        casewellValue: JSON.stringify(found.map(({ c, via }) => ({
          id: c.id, via, claimantName: c.claimantName, ssnLast4: c.ssnLast4, hearingDate: c.hearingScheduleDate,
        }))),
      });
    }
    for (const id of claimed) linkedClients.add(id);
  }

  for (const c of clients) {
    if (!c.hearingScheduleDate || linkedClients.has(c.id)) continue;
    plan.casewellOnly.push({
      casewellClientId: c.id,
      casewellValue: JSON.stringify({
        claimantName: c.claimantName, ssnLast4: c.ssnLast4, claimType: c.claimType,
        hearingDate: c.hearingScheduleDate, hearingTime: c.hearingTime, hearingTimezone: c.hearingTimezone, office: c.office,
      }),
    });
  }
  return plan;
}

/**
 * [HSLD-12-ST3] Decide whether one differs item can be applied now.
 * `expected` is the dash value the reviewer saw; `current` is the dash value
 * now. If the dash changed in between, the item is skipped rather than
 * overwriting someone's edit (same spirit as the brief_assigned_to guard).
 */
export function applyDecision(
  current: string | null,
  expected: string | null,
  casewellValue: string,
): "apply" | "already_matches" | "changed_since_review" {
  const cur = clean(current);
  if (cur === clean(casewellValue)) return "already_matches";
  if (cur !== clean(expected)) return "changed_since_review";
  return "apply";
}

/**
 * [HSLD-11-ST5] Unlinked hearings the sweep links on its own, as
 * [hearingId, casewellClientId]: exactly one swept client with the same full
 * name and SSN last 4 (the backfill's rule). No last 4, more than one match,
 * or a Chronicle id that points at a different client leaves the hearing for
 * the Unlinked tab. `clients` must be a complete sweep, or "exactly one" is
 * not known.
 */
export function planAutoLinks(
  clients: CasewellClientForPlan[],
  hearings: { id: number; claimant: string | null; ssn_last_4: string | null; legacy_id: number | string | null }[],
): [number, number][] {
  const byName = new Map<string, number[]>();
  const byLegacy = new Map<number, number>();
  for (const c of clients) {
    if (c.legacyClientId) byLegacy.set(Number(c.legacyClientId), c.id);
    const s = last4(c.ssnLast4);
    const n = nameKey(clean(c.claimantName));
    if (!s || !n) continue;
    const list = byName.get(`${n}|${s}`);
    if (list) list.push(c.id);
    else byName.set(`${n}|${s}`, [c.id]);
  }
  const links: [number, number][] = [];
  for (const h of hearings) {
    const s = last4(h.ssn_last_4);
    const n = nameKey(clean(h.claimant));
    const match = s && n ? byName.get(`${n}|${s}`) : undefined;
    if (match?.length !== 1) continue;
    const legacy = h.legacy_id != null ? byLegacy.get(Number(h.legacy_id)) : undefined;
    if (legacy !== undefined && legacy !== match[0]) continue;
    links.push([h.id, match[0]]);
  }
  return links;
}

/** Casewell client ids an unlinked item offers (its candidates). */
export function candidateIds(casewellValue: string | null): number[] {
  try {
    const list = JSON.parse(casewellValue || "[]");
    return Array.isArray(list) ? list.map((c) => Number(c?.id)).filter((n) => Number.isSafeInteger(n) && n > 0) : [];
  } catch {
    return [];
  }
}

/**
 * [HSLD-12-ST4] The hearings row for a Casewell-only item (its stored JSON).
 * Uses Casewell's real time and zone when the dash knows the zone (ET/CT/MT/PT);
 * otherwise the 00:00 / ET placeholder [HSLD-08-ST4] used, since hearing_time
 * and time_zone are NOT NULL. Returns null when name or date is missing.
 */
export function casewellOnlyToHearing(casewellValue: string | null): {
  fields: {
    claimant: string;
    ssn_last_4: string | null;
    claim_type: string | null;
    hearing_date: string;
    hearing_time: string;
    time_zone: string;
    city: string | null;
    state: string | null;
  };
  placeholderTime: boolean;
} | null {
  let v: Record<string, string | null>;
  try {
    v = JSON.parse(casewellValue || "{}");
  } catch {
    return null;
  }
  const claimant = clean(v.claimantName);
  const date = clean(v.hearingDate);
  if (!claimant || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const t = parseCasewellTime(clean(v.hearingTime));
  const zone = (clean(v.hearingTimezone) || t?.zone || "").toUpperCase();
  const known = !!t && SHARED_TIME_ZONES.has(zone);
  const time = known ? t.time : "00:00";
  const tz = known ? zone : "ET";
  const office = clean(v.office) ? splitOffice(clean(v.office)) : null;
  return {
    fields: {
      claimant,
      ssn_last_4: last4(v.ssnLast4) || null,
      claim_type: clean(v.claimType) ? mapClaimType(clean(v.claimType)) : null,
      hearing_date: date,
      hearing_time: time,
      time_zone: tz,
      city: office?.city || null,
      state: office?.state || null,
    },
    placeholderTime: !known,
  };
}
