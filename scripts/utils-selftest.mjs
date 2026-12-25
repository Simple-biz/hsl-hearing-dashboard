// Self-test for pageInt in src/lib/utils.ts ([HSLD-13-ST70]). Run: node scripts/utils-selftest.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
const { pageInt } = await import(pathToFileURL(path.resolve("src/lib/utils.ts")).href);

// A page value from the browser becomes a whole number in range, or the fallback
assert.equal(pageInt(25, 100, 5000), 25);
assert.equal(pageInt("40", 100, 5000), 40);
assert.equal(pageInt(2.9, 100, 5000), 2);
assert.equal(pageInt(99999, 100, 5000), 5000);
for (const bad of [0, -3, NaN, null, undefined, "", "abc", "(SELECT 1) --", {}, [], 0.4]) {
  assert.equal(pageInt(bad, 100, 5000), 100, String(bad));
}
console.log("utils self-test passed");
