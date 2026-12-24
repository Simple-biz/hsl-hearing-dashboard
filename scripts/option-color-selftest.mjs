// Self-test for the team colour helpers in src/lib/option-color.ts ([HSLD-13-ST41]).
// Run: node scripts/option-color-selftest.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
const { teamHex, isLight, TEAM_HEX } = await import(pathToFileURL(path.resolve("src/lib/option-color.ts")).href);

// The 10 colours Settings offers (settings-client.tsx TEAM_COLORS)
const SETTINGS = ["blue", "orange", "green", "yellow", "purple", "red", "pink", "teal", "indigo", "cyan"];
assert.deepEqual(Object.keys(TEAM_HEX).sort(), [...SETTINGS].sort());

// WCAG contrast between two hexes
const lum = (h) => {
  const c = [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Every team colour is a real hex, and the text picked for it is readable (3:1, the WCAG bar for bold UI text)
for (const name of SETTINGS) {
  const bg = teamHex(name);
  assert.match(bg, /^#[0-9a-f]{6}$/i, name);
  for (const threshold of [128]) { // every team badge uses 128 (the MR detail panel used 155: orange failed at 2.80)
    const text = isLight(bg, threshold) ? "#1f2937" : "#ffffff";
    assert.ok(contrast(bg, text) >= 3, `${name} at ${threshold}: ${contrast(bg, text).toFixed(2)}`);
  }
}

// Fallbacks and pass-through
assert.equal(teamHex(null), "#9ca3af");
assert.equal(teamHex("", "#e5e7eb"), "#e5e7eb");
assert.equal(teamHex("#123456"), "#123456");
assert.equal(teamHex("abcdef"), "#abcdef");
assert.equal(teamHex("constructor"), "constructor"); // inherited names are not colours
assert.equal(isLight("pink"), false);
assert.equal(isLight("#ffffff"), true);

console.log("option-color self-test passed");
