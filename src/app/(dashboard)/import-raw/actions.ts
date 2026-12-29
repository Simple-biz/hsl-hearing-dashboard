"use server";

import { db } from "@/lib/db";
import { logAction } from "@/lib/activity-log";
import { requireRole } from "@/lib/session";
import { formatSSN, rawHearingKey } from "@/lib/import-parse";

// [HSLD-13-ST6] Same users as the Import pages; every export checks itself.
const IMPORT_ROLES = ["system_admin", "admin"];

// ── Fetch raw_hearings for CSV compare ──
export async function fetchRawHearingsForCompare() {
  await requireRole(IMPORT_ROLES);
  const { rows } = await db.query(
    `SELECT id, claimant, ssn_last_4, hearing_date::text, hearing_time, converted_time, rep
     FROM raw_hearings ORDER BY hearing_date DESC`,
  );
  return { hearings: rows, totalCount: rows.length };
}

// ── Get raw_hearings stats ──
export async function getRawHearingsStats() {
  await requireRole(IMPORT_ROLES);
  const {
    rows: [stats],
  } = await db.query(`
    SELECT COUNT(*) as total,
           COUNT(DISTINCT rep) FILTER (WHERE rep IS NOT NULL AND rep != '') as reps,
           MIN(hearing_date)::text as min_date,
           MAX(hearing_date)::text as max_date
    FROM raw_hearings
  `);
  return stats;
}

// ── Import rows into raw_hearings ──
export async function importRawHearings(
  records: Record<string, string | null>[],
  mode: "skip" | "update" | "replace",
) {
  await requireRole(IMPORT_ROLES);
  if (mode === "replace") {
    await db.query("TRUNCATE TABLE raw_hearings RESTART IDENTITY");
  }

  let imported = 0;
  let updated = 0;
  let skipped = 0;

  const COLUMNS = [
    "claimant",
    "rep",
    "ssn_last_4",
    "claim_type",
    "hearing_date",
    "hearing_time",
    "time_zone",
    "claimant_location",
    "representative_location",
    "city",
    "state",
    "alj",
    "medical_expert",
    "vocational_expert",
    "status_date",
    "entered_hearing_level_date",
    "download_type",
    "time_adjustment",
    "converted_time",
    "month",
  ];

  // For skip/update modes, pre-fetch all existing records for matching
  let existingMap: Map<string, number> | null = null;
  const sharedKeys = new Set<string>();
  const clashes: string[] = [];
  const seen = new Set<string>(); // [HSLD-13-ST91] a repeat inside the sheet is a duplicate
  if (mode !== "replace") {
    const { rows: existing } = await db.query(
      `SELECT id, claimant, ssn_last_4, hearing_date::text AS hearing_date FROM raw_hearings`,
    );
    existingMap = new Map();
    // [HSLD-13-ST86] the same key the page's duplicate check builds
    for (const row of existing) {
      const key = rawHearingKey(row.claimant, row.ssn_last_4, row.hearing_date);
      // [HSLD-13-ST91] a key on two saved rows: Update cannot tell which is meant
      if (existingMap.has(key)) sharedKeys.add(key);
      existingMap.set(key, row.id);
    }
  }

  // Separate records into inserts and updates
  const toInsert: Record<string, string | null>[] = [];
  const toUpdate: { id: number; rec: Record<string, string | null> }[] = [];

  for (const rec of records) {
    const claimant = rec.claimant?.trim();
    if (!claimant) {
      skipped++;
      continue;
    }

    const key = rawHearingKey(claimant, rec.ssn_last_4, rec.hearing_date);
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);

    if (existingMap && existingMap.has(key)) {
      if (mode === "update" && sharedKeys.has(key)) {
        clashes.push(`${claimant}, ${rec.hearing_date ?? "no date"}: matches more than one saved row, none updated`);
        skipped++;
      } else if (mode === "update") {
        toUpdate.push({ id: existingMap.get(key)!, rec });
      } else {
        skipped++;
      }
    } else {
      toInsert.push(rec);
    }
  }

  // Batch INSERT new records
  const CHUNK = 100;
  for (let c = 0; c < toInsert.length; c += CHUNK) {
    const chunk = toInsert.slice(c, c + CHUNK);
    const values: unknown[] = [];
    const placeholders: string[] = [];
    let idx = 1;

    for (const rec of chunk) {
      const claimant = rec.claimant?.trim() || "";
      // [HSLD-03-PR33] the shared ST15 rule, the one rawHearingKey and the page use
      const ssn = formatSSN(rec.ssn_last_4);
      const vals = [
        claimant,
        rec.rep || null,
        ssn,
        rec.claim_type || null,
        rec.hearing_date || null,
        rec.hearing_time || null,
        rec.time_zone || null,
        rec.claimant_location || null,
        rec.representative_location || null,
        rec.city || null,
        rec.state || null,
        rec.alj || null,
        rec.medical_expert || null,
        rec.vocational_expert || null,
        rec.status_date || null,
        rec.entered_hearing_level_date || null,
        rec.download_type || null,
        rec.time_adjustment || null,
        rec.converted_time || null,
        rec.month || null,
      ];
      const ph: string[] = [];
      for (const v of vals) {
        ph.push(`$${idx++}`);
        values.push(v);
      }
      placeholders.push(`(${ph.join(", ")})`);
    }

    if (placeholders.length > 0) {
      await db.query(
        `INSERT INTO raw_hearings (${COLUMNS.join(", ")}) VALUES ${placeholders.join(", ")}`,
        values,
      );
      imported += chunk.length;
    }
  }

  // Batch UPDATE existing records (still one-by-one since each has different WHERE id)
  // But we skip the SELECT lookup — we already know the id
  for (let c = 0; c < toUpdate.length; c += CHUNK) {
    const chunk = toUpdate.slice(c, c + CHUNK);
    for (const { id, rec } of chunk) {
      await db.query(
        `UPDATE raw_hearings SET
          rep = $1, claim_type = $2, hearing_time = $3, time_zone = $4,
          claimant_location = $5, representative_location = $6,
          city = $7, state = $8, alj = $9, medical_expert = $10,
          vocational_expert = $11,
          status_date = CASE WHEN $19 THEN status_date ELSE $12::date END,
          entered_hearing_level_date = CASE WHEN $20 THEN entered_hearing_level_date ELSE $13::date END,
          download_type = $14,
          time_adjustment = $15, converted_time = $16, month = $17
         WHERE id = $18`,
        [
          rec.rep || null,
          rec.claim_type || null,
          rec.hearing_time || null,
          rec.time_zone || null,
          rec.claimant_location || null,
          rec.representative_location || null,
          rec.city || null,
          rec.state || null,
          rec.alj || null,
          rec.medical_expert || null,
          rec.vocational_expert || null,
          rec.status_date || null,
          rec.entered_hearing_level_date || null,
          rec.download_type || null,
          rec.time_adjustment || null,
          rec.converted_time || null,
          rec.month || null,
          id,
          // [HSLD-03-PR36] an unreadable date in the file keeps the stored one
          rec.keep_status_date === "1",
          rec.keep_entered_hearing_level_date === "1",
        ],
      );
      updated++;
    }
  }

  const msg =
    mode === "replace"
      ? `Replaced all RAW hearings: ${imported} imported`
      : `RAW import: ${imported} new, ${updated} updated, ${skipped} skipped (mode: ${mode})`;
  await logAction("import_raw_hearings", msg);

  return { imported, updated, skipped, clashes };
}

// ── Clear raw_hearings ──
export async function clearRawHearings() {
  await requireRole(IMPORT_ROLES);
  await db.query("TRUNCATE TABLE raw_hearings RESTART IDENTITY");
  await logAction("clear_raw_hearings", "Cleared all RAW hearings data");
}

// ── Import Chronicle compare results into raw_hearings ──
// ── Fetch hearings (main table) for comparison ──
// [HSLD-13-ST31] Archived hearings count too, as in CSV Compare, so an archived
// match is not called new. Not the shared fetchAllHearingsForCompare: it checks
// canSeeCsvCompare, not the Import roles this page uses.
export async function fetchHearingsForCompare() {
  await requireRole(IMPORT_ROLES);
  const { rows } = await db.query(
    `SELECT h.id, h.claimant, h.ssn_last_4, h.hearing_date::text, h.hearing_time::text,
            h.converted_time_est::text as converted_time, COALESCE(r.name, '') as rep
       FROM hearings h LEFT JOIN representatives r ON r.id = h.assigned_rep_id
     UNION ALL
     SELECT a.hearing_id, a.claimant, a.ssn_last_4, a.hearing_date::text, a.hearing_time::text,
            a.converted_time_est::text, COALESCE(r.name, '')
       FROM archived_hearings a LEFT JOIN representatives r ON r.id = a.assigned_rep_id
     ORDER BY hearing_date DESC`,
  );
  return { hearings: rows, totalCount: rows.length };
}
