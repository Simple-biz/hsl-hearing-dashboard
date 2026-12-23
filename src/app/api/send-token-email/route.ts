import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { canUserAccessPage } from "@/lib/page-access";
import type { UserRole } from "@/lib/roles";

export async function POST(request: Request) {
  // [HSLD-13-ST5] Same users as the Representatives page. Recipient and link
  // come from the database, never the request, so this cannot mail anyone else.
  const session = await getServerSession(authOptions);
  if (!session?.user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (
    !(await canUserAccessPage(
      Number(session.user.id),
      session.user.role as UserRole,
      "representatives",
    ))
  )
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await request.json();
  // password is the one just set in the token modal; only its hash is stored.
  const { repId, password } = body;

  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  const webhookSecret = process.env.N8N_WEBHOOK_SECRET;

  if (!webhookUrl)
    return NextResponse.json(
      { error: "N8N_WEBHOOK_URL not configured" },
      { status: 500 },
    );

  const { rows } = await db.query(
    `SELECT r.name, r.email, t.token
     FROM representatives r
     JOIN rep_schedule_tokens t ON t.rep_id = r.id
     WHERE r.id = $1 AND t.is_active = true AND (t.expires_at IS NULL OR t.expires_at > NOW())
     ORDER BY t.created_at DESC LIMIT 1`,
    [Number(repId)],
  );
  if (!rows[0]?.email)
    return NextResponse.json(
      { error: "No active link or email for this rep" },
      { status: 400 },
    );
  const repName = rows[0].name;
  const repEmail = rows[0].email;
  const scheduleUrl = `${process.env.NEXT_PUBLIC_APP_URL || "https://hearings.hogansmith.com"}/schedule/${rows[0].token}`;

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (webhookSecret) headers["X-Webhook-Secret"] = webhookSecret;

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        email_type: "schedule_link",
        to_email: repEmail,
        to_name: repName,
        schedule_url: scheduleUrl,
        password,
        source: "hsl_hearing_system",
        sent_at: new Date().toISOString(),
      }),
    });

    if (response.ok) return NextResponse.json({ success: true });
    return NextResponse.json(
      { error: `HTTP ${response.status}` },
      { status: 500 },
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unknown" },
      { status: 500 },
    );
  }
}
