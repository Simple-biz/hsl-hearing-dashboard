import type { CSSProperties } from "react";

// Shared helper for rendering config-driven status colours (config_options.option_color).
// Settings → status options store a hex like "#a855f7"; this turns it into an inline
// style with a readable text colour chosen by perceived brightness — the same formula
// the dashboard already uses for post-HRG / docs-assignee colours.
export function optionColorStyle(
  hex: string | null | undefined,
): CSSProperties | undefined {
  if (!hex) return undefined;
  const m = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(m)) return undefined;
  return { backgroundColor: `#${m}`, color: isLight(m) ? "#1f2937" : "#ffffff" };
}

// [HSLD-13-ST41] One copy of the team colours and the text-contrast test,
// in place of the local copies pages kept (some knew only 6 of the 10).
// Settings stores a team colour as one of these names (settings-client.tsx
// TEAM_COLORS); a hex is passed through.
export const TEAM_HEX: Record<string, string> = {
  blue: "#3b82f6",
  orange: "#f97316",
  green: "#22c55e",
  yellow: "#eab308",
  purple: "#a855f7",
  red: "#ef4444",
  pink: "#ec4899",
  teal: "#14b8a6",
  indigo: "#6366f1",
  cyan: "#06b6d4",
};

export function teamHex(
  color: string | null | undefined,
  fallback = "#9ca3af",
): string {
  if (!color) return fallback;
  if (Object.hasOwn(TEAM_HEX, color)) return TEAM_HEX[color];
  if (/^[0-9a-fA-F]{6}$/.test(color)) return `#${color}`;
  return color;
}

/** True when dark text reads better than white on this 6-digit hex.
 *  Anything else (a colour name, short hex) counts as dark. Most pages use
 *  128; a few lean towards white text with a higher threshold. */
export function isLight(hex: string, threshold = 128): boolean {
  const m = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(m)) return false;
  const r = parseInt(m.slice(0, 2), 16);
  const g = parseInt(m.slice(2, 4), 16);
  const b = parseInt(m.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > threshold;
}
