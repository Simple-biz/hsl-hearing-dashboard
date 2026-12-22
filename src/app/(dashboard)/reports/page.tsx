import { requireAuth } from "@/lib/session";
import { redirect } from "next/navigation";
import type { UserRole } from "@/lib/roles";
import { canUserAccessPage } from "@/lib/page-access";
import { getReportsData } from "./action";
import { ReportsClient } from "./reports";

export default async function ReportsPage() {
  const session = await requireAuth();
  // Server-side route protection, same as /mr-reports ([HSLD-13-ST7]).
  if (
    !(await canUserAccessPage(
      Number(session.user.id),
      session.user.role as UserRole,
      "reports",
    ))
  )
    redirect("/");
  const data = await getReportsData();

  return (
    <ReportsClient
      {...data}
      userRole={(session.user.role || "staff") as UserRole}
    />
  );
}
