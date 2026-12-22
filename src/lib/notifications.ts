// Notification bell type. The server actions that lived here had no callers
// and no caller check, so they were removed ([HSLD-13-ST7]); /api/notifications
// serves the bell.

export interface NotificationItem {
  id: number;
  notification_type: "withdrawal" | "status_change" | "mr_update" | "post_hrg";
  hearing_id: number | null;
  claimant_name: string | null;
  message: string;
  created_by: number | null;
  created_at: string;
  expires_at: string | null;
  created_by_name?: string;
}
