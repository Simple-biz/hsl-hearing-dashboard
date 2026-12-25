// Timezone conversion — replaces PHP convertToEST() from config.php

// Hearing zone codes as stored in hearings.time_zone (plus the spellings the
// import sheets use). MSTA is Arizona and HA is Hawaii: neither observes DST,
// so their gap to Eastern changes with the season (MSTA +2 winter / +3 summer).
const TIMEZONE_MAP: Record<string, string> = {
  ET: "America/New_York",
  EST: "America/New_York",
  EDT: "America/New_York",
  CT: "America/Chicago",
  CST: "America/Chicago",
  CDT: "America/Chicago",
  MT: "America/Denver",
  MST: "America/Denver",
  MDT: "America/Denver",
  PT: "America/Los_Angeles",
  PST: "America/Los_Angeles",
  PDT: "America/Los_Angeles",
  MSTA: "America/Phoenix",
  AKT: "America/Anchorage",
  AKST: "America/Anchorage",
  HA: "Pacific/Honolulu",
  HT: "Pacific/Honolulu",
  HST: "Pacific/Honolulu",
};

/** Minutes a zone is ahead of UTC at noon UTC on the given YYYY-MM-DD. */
function utcOffsetMinutes(ianaZone: string, isoDate: string): number {
  const at = new Date(`${isoDate}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ianaZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(at);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return (wall - at.getTime()) / 60_000;
}

/**
 * The one local-time to Eastern conversion for converted_time_est
 * ([HSLD-13-ST8]; replaces the copies in the import routes, the add and edit
 * forms and the Casewell Check, whose fixed offsets were wrong for MSTA and HA
 * half the year and, in two import routes, subtracted instead of adding).
 *
 * time: "HH:MM" or "HH:MM:SS" local wall clock. hearingDate: "YYYY-MM-DD"
 * or a pg DATE (a Date at local midnight), used for the season; without it,
 * today's date is used. An unknown zone is treated as Eastern (same as
 * before). Returns "HH:MM:00".
 */
export function convertToEST(
  time: string,
  timezone: string,
  hearingDate?: string | Date | null,
): string {
  const [h, m] = time.split(":").map(Number);
  const local = (h || 0) * 60 + (m || 0);
  const zone = TIMEZONE_MAP[(timezone || "").trim().toUpperCase()];
  let shift = 0;
  if (zone) {
    const pad = (n: number) => String(n).padStart(2, "0");
    const given =
      hearingDate instanceof Date && !Number.isNaN(hearingDate.getTime())
        ? `${hearingDate.getFullYear()}-${pad(hearingDate.getMonth() + 1)}-${pad(hearingDate.getDate())}`
        : String(hearingDate ?? "");
    const date = /^\d{4}-\d{2}-\d{2}/.test(given)
      ? given.slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    shift =
      utcOffsetMinutes("America/New_York", date) - utcOffsetMinutes(zone, date);
  }
  const total = (((local + shift) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}:00`;
}

/**
 * Convert a stored Eastern-Time wall-clock time (`converted_time_est`) into
 * the rep's selected timezone for display. Pure formatter — does not mutate
 * any DB column.
 *
 * The system stores hearings as `converted_time_est` (EST/EDT wall clock) for
 * historical reasons. The schedule view lets reps in other zones see the
 * same hearings translated into their local time, e.g. a 10:00 ET hearing
 * shown as 07:00 PT. Uses the hearing's actual date so DST transitions
 * resolve correctly.
 *
 * Returns "HH:MM" (24-hour). Returns the input untouched if anything fails.
 */
export function convertTimeFromEST(
  estTime: string | null | undefined,
  hearingDate: string | null | undefined,
  targetTz: string,
): string {
  if (!estTime) return "";
  const fallback = estTime.slice(0, 5);
  if (!hearingDate || !targetTz || targetTz === "America/New_York") {
    return fallback;
  }

  const [hStr, mStr] = estTime.split(":");
  const hh = Number(hStr);
  const mm = Number(mStr);
  if (Number.isNaN(hh) || Number.isNaN(mm)) return fallback;

  try {
    // Anchor the wall-clock time as if it were UTC, then walk it back to find
    // the actual UTC instant that Eastern would call hh:mm on hearingDate.
    const anchor = new Date(
      `${hearingDate}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00Z`,
    );
    if (Number.isNaN(anchor.getTime())) return fallback;

    const easternParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(anchor);
    const [eH, eM] = easternParts.split(":").map(Number);
    if (Number.isNaN(eH) || Number.isNaN(eM)) return fallback;

    const offsetMin = (hh * 60 + mm) - (eH * 60 + eM);
    const realUtc = new Date(anchor.getTime() + offsetMin * 60_000);

    return new Intl.DateTimeFormat("en-US", {
      timeZone: targetTz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(realUtc);
  } catch {
    return fallback;
  }
}

/** Today's date where the firm works (New York), as "YYYY-MM-DD" ([HSLD-13-ST16]).
 *  Server clocks run in UTC, so `new Date().toISOString()` turns over at 7-8 PM ET. */
export function todayInNewYork(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** [HSLD-13-ST69] The New York calendar day of a value, as YYYY-MM-DD. A
 *  date-only value is that day: a "YYYY-MM-DD" string, or a Date at exactly
 *  UTC midnight, which is how the driver returns DATE columns. A timestamp
 *  takes its New York day. shortcut: a timestamp at exactly UTC midnight reads
 *  as a date (the UTC day); fine for the date columns this formats. */
export function nyDateOf(v: string | Date | null | undefined): string | null {
  if (!v) return null;
  let d: Date;
  if (typeof v === "string") {
    const t = v.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    // Postgres timestamptz::text ("2026-05-02 01:30:00.123456+00") is not ISO,
    // and Safari will not parse it; make it ISO first. [HSLD-03-PR24]
    const iso = t
      .replace(/^(\d{4}-\d{2}-\d{2}) /, "$1T")
      .replace(/(\.\d{3})\d+/, "$1")
      .replace(/([+-]\d{2})$/, "$1:00");
    d = new Date(iso);
  } else d = v;
  if (!(d instanceof Date) || isNaN(d.getTime())) return null;
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0)
    return d.toISOString().slice(0, 10);
  return todayInNewYork(d);
}

/** [HSLD-13-ST21] New York's "today" for SQL against date columns. Neon
 *  sessions run in GMT, so a bare CURRENT_DATE turns over at 7-8 PM ET. */
export const SQL_TODAY_NY = "(NOW() AT TIME ZONE 'America/New_York')::date";

/** [HSLD-13-ST21] The start of New York's current day, week or month as an
 *  instant, for timestamptz columns; `plus` is added in New York wall time
 *  (e.g. "+ INTERVAL '7 days'"), so DST weeks keep their midnight. */
export function sqlStartNY(unit: "day" | "week" | "month", plus = ""): string {
  return `((date_trunc('${unit}', NOW() AT TIME ZONE 'America/New_York') ${plus}) AT TIME ZONE 'America/New_York')`;
}

/** [HSLD-13-ST22] A picked "YYYY-MM-DD" in query parameter $n as New York
 *  midnight, for timestamptz columns; a bare `$n::date` would mean GMT
 *  midnight. `plus` is added to the date first (e.g. "+ INTERVAL '1 day'"). */
export function sqlDateNY(n: number, plus = ""): string {
  return `(($${n}::date ${plus})::timestamp AT TIME ZONE 'America/New_York')`;
}

/** "YYYY-MM-DD" from a Date's own calendar fields (no UTC shift). */
export function ymdLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
