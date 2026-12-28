import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { daysUntilScheduleDeadline } from "@/lib/schedule-deadline";
import { todayInNewYork } from "@/lib/timezone";

/**
 * Auto-Lock Schedules Cron
 * Port of cron_auto_lock_schedule.php
 *
 * Automatically locks schedules for reps who didn't lock by the 20th (2 months prior to scheduling month).
 * Default availability by rep type:
 *   - internal_advocates / in-house → AVAILABLE
 *   - external_advocates / contract → UNAVAILABLE
 *
 * Inserts default records for missing business days (skips weekends, holidays, past dates).
 *
 * Schedule: Daily at midnight via Vercel Cron
 * GET /api/cron/auto-lock?cron_key=SECRET
 */

function isDeadlinePassed(yearMonth: string): boolean {
  // Strictly greater-than, matching the rep-facing pages' "the deadline day
  // itself still counts as open" convention ([token]/action.ts). Before
  // this PR the cron and the rep pages computed different deadline dates
  // from different formulas, so a >= vs > mismatch here was invisible --
  // now that both reference the same day, >= would auto-lock a rep's
  // schedule hours before the UI itself considers the day closed.
  return daysUntilScheduleDeadline(yearMonth, todayInNewYork()) < 0;
}

function getDefaultAvailable(repType: string): boolean {
  return repType === "internal_advocates" || repType === "in-house";
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const cronSecret =
    searchParams.get("cron_key") ||
    request.headers.get("authorization")?.replace("Bearer ", "");

  if (!process.env.CRON_SECRET) {
    return NextResponse.json(
      { error: "CRON_SECRET not configured" },
      { status: 500 },
    );
  }
  if (cronSecret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET;
  const dashboardUrl =
    process.env.NEXT_PUBLIC_APP_URL || "https://hearings.hogansmith.com";
  const testEmail = process.env.CRON_TEST_EMAIL || null;

  let autoLocked = 0;
  let alreadyLocked = 0;
  let exceptionSkipped = 0;
  let emailsSent = 0;
  let failed = 0;
  const errors: string[] = [];

  try {
    const today = new Date();
    const todayStr = today.toISOString().split("T")[0];

    // Check current month + next 3 months
    const monthsToCheck: string[] = [];
    for (let i = 0; i <= 3; i++) {
      const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
      monthsToCheck.push(
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      );
    }

    // Get all active reps
    const { rows: reps } = await db.query(
      `SELECT id, name, email, rep_type FROM representatives WHERE is_active = true${testEmail ? " LIMIT 1" : ""}`,
    );

    // Get federal holidays for relevant years
    const years = [...new Set(monthsToCheck.map((m) => m.split("-")[0]))];
    const { rows: holidayRows } = await db.query(
      "SELECT holiday_date::text FROM federal_holidays WHERE EXTRACT(YEAR FROM holiday_date) = ANY($1::int[])",
      [years.map(Number)],
    );
    const holidays = new Set(holidayRows.map((r) => r.holiday_date));

    for (const targetMonth of monthsToCheck) {
      if (!isDeadlinePassed(targetMonth)) continue;

      const monthName = new Date(
        parseInt(targetMonth.split("-")[0]),
        parseInt(targetMonth.split("-")[1]) - 1,
        1,
      ).toLocaleDateString("en-US", { month: "long", year: "numeric" });

      const firstDay = `${targetMonth}-01`;
      const lastDayDate = new Date(
        parseInt(targetMonth.split("-")[0]),
        parseInt(targetMonth.split("-")[1]),
        0,
      );
      const lastDay = `${targetMonth}-${String(lastDayDate.getDate()).padStart(2, "0")}`;
      const daysInMonth = lastDayDate.getDate();

      for (const rep of reps) {
        try {
          // Check if already locked
          const { rows: lockCheck } = await db.query(
            `SELECT COUNT(*)::int AS total,
                    COALESCE(SUM(CASE WHEN schedule_locked = true THEN 1 ELSE 0 END), 0)::int AS locked_count
             FROM rep_availability
             WHERE rep_id = $1 AND availability_date BETWEEN $2 AND $3`,
            [rep.id, firstDay, lastDay],
          );

          if (lockCheck[0]?.locked_count > 0) {
            alreadyLocked++;
            continue;
          }

          // Don't auto-lock a rep who's been granted a late-submission
          // exception for this month -- otherwise the very next nightly
          // run after staff grants one silently wipes it out, since an
          // exception is only ever granted once the deadline has already
          // passed (the same condition that makes isDeadlinePassed true).
          const { rows: exceptionRows } = await db.query(
            "SELECT 1 FROM rep_schedule_deadline_exceptions WHERE rep_id = $1 AND year_month = $2",
            [rep.id, targetMonth],
          );
          if (exceptionRows.length > 0) {
            exceptionSkipped++;
            continue;
          }

          const defaultAvailable = getDefaultAvailable(rep.rep_type);
          const defaultStatus = defaultAvailable ? "AVAILABLE" : "UNAVAILABLE";

          // Business days still to come; the statement below skips the ones
          // the rep already has.
          const candidateDates: string[] = [];
          for (let day = 1; day <= daysInMonth; day++) {
            const dateStr = `${targetMonth}-${String(day).padStart(2, "0")}`;
            const dateObj = new Date(
              parseInt(targetMonth.split("-")[0]),
              parseInt(targetMonth.split("-")[1]) - 1,
              day,
            );

            // Skip past dates
            if (dateStr < todayStr) continue;
            // Skip federal holidays
            if (holidays.has(dateStr)) continue;
            // Skip weekends (0=Sun, 6=Sat)
            const dayOfWeek = dateObj.getDay();
            if (dayOfWeek === 0 || dayOfWeek === 6) continue;

            candidateDates.push(dateStr);
          }

          // Lock the rep's days and add the missing ones in one statement, so
          // a failure leaves nothing half done and the next run finishes it.
          // A run that locks and adds nothing lost the race to a run at the
          // same moment, so it sends no second email. [HSLD-13-ST74]
          const { rows: done } = await db.query(
            `WITH locked AS (
               UPDATE rep_availability SET schedule_locked = true
                WHERE rep_id = $1 AND availability_date BETWEEN $2 AND $3
                  AND schedule_locked IS NOT TRUE
               RETURNING 1
             ), added AS (
               INSERT INTO rep_availability (rep_id, availability_date, is_available, availability_type, schedule_locked, notes)
               SELECT $1, d, $5, 'full_day', true, 'Auto-locked by system (deadline passed)'
                 FROM unnest($4::date[]) AS d
               ON CONFLICT (rep_id, availability_date) DO NOTHING
               RETURNING 1
             )
             SELECT (SELECT COUNT(*) FROM locked)::int AS locked,
                    (SELECT COUNT(*) FROM added)::int AS added`,
            [rep.id, firstDay, lastDay, candidateDates, defaultAvailable],
          );
          const datesAdded = done[0].added as number;
          if ((done[0].locked as number) + datesAdded === 0) {
            alreadyLocked++;
            continue;
          }

          autoLocked++;

          await db.query(
            "INSERT INTO activity_log (user_id, action, description) VALUES (NULL, $1, $2)",
            [
              "schedule_auto_locked",
              `Auto-locked schedule for ${rep.name} (${rep.rep_type}) for ${monthName}. Default: ${defaultStatus}. Added ${datesAdded} records.`,
            ],
          );

          // Send notification email (minimal — no PHI, just tells them their schedule was locked)
          if (rep.email && webhookUrl) {
            try {
              // Get or find existing token for schedule URL
              const { rows: tokenRows } = await db.query(
                `SELECT token FROM rep_schedule_tokens
                 WHERE rep_id = $1 AND is_active = true AND (expires_at IS NULL OR expires_at > NOW())
                 ORDER BY created_at DESC LIMIT 1`,
                [rep.id],
              );
              const scheduleUrl =
                tokenRows.length > 0
                  ? `${dashboardUrl}/schedule/${tokenRows[0].token}`
                  : `${dashboardUrl}/schedule`;

              const headers: Record<string, string> = {
                "Content-Type": "application/json",
              };
              if (webhookSecret) headers["X-Webhook-Secret"] = webhookSecret;

              const response = await fetch(webhookUrl, {
                method: "POST",
                headers,
                body: JSON.stringify({
                  email_type: "auto_lock_minimal",
                  to_email: testEmail || rep.email,
                  to_name: rep.name,
                  rep_type: rep.rep_type,
                  month_name: monthName,
                  default_status: defaultStatus,
                  schedule_url: scheduleUrl,
                  source: "hsl_hearing_system",
                  sent_at: new Date().toISOString(),
                }),
              });

              if (response.ok) emailsSent++;
            } catch {
              // Don't fail the lock if email fails
            }
          }
        } catch (e) {
          failed++;
          errors.push(
            `${rep.name} (${targetMonth}): ${e instanceof Error ? e.message : "Unknown"}`,
          );
        }
      }
    }

    await db.query(
      "INSERT INTO activity_log (user_id, action, description) VALUES (NULL, $1, $2)",
      [
        "auto_lock_cron",
        `Auto-lock cron: ${autoLocked} locked, ${alreadyLocked} already locked, ${exceptionSkipped} skipped (exception), ${emailsSent} emails, ${failed} failed`,
      ],
    );

    return NextResponse.json({
      success: true,
      autoLocked,
      alreadyLocked,
      exceptionSkipped,
      emailsSent,
      failed,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Unknown error";
    console.error("Auto-lock cron error:", msg);
    return NextResponse.json(
      { error: "Internal error", details: msg },
      { status: 500 },
    );
  }
}
