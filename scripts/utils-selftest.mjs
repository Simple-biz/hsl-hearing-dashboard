// Self-test for pageInt ([HSLD-13-ST70]) and keyActivate / ariaSort ([HSLD-13-ST82]) in src/lib/utils.ts. Run: node scripts/utils-selftest.mjs
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
const { pageInt, keyActivate, ariaSort } = await import(pathToFileURL(path.resolve("src/lib/utils.ts")).href);

// A page value from the browser becomes a whole number in range, or the fallback
assert.equal(pageInt(25, 100, 5000), 25);
assert.equal(pageInt("40", 100, 5000), 40);
assert.equal(pageInt(2.9, 100, 5000), 2);
assert.equal(pageInt(99999, 100, 5000), 5000);
for (const bad of [0, -3, NaN, null, undefined, "", "abc", "(SELECT 1) --", {}, [], 0.4]) {
  assert.equal(pageInt(bad, 100, 5000), 100, String(bad));
}
// Enter or Space on the element itself runs the handler; keys typed in a field inside it do not
let runs = 0;
const { tabIndex, onKeyDown } = keyActivate(() => runs++);
assert.equal(tabIndex, 0);
const el = {};
const key = (k, target = el) => { let prevented = false; onKeyDown({ key: k, target, currentTarget: el, preventDefault: () => (prevented = true) }); return prevented; };
assert.equal(key("Enter"), true);
assert.equal(key(" "), true);
assert.equal(key("a"), false);
assert.equal(key("Enter", {}), false);
assert.equal(runs, 2);

assert.equal(ariaSort(true, "asc"), "ascending");
assert.equal(ariaSort(true, "desc"), "descending");
assert.equal(ariaSort(false, "asc"), "none");
console.log("utils self-test passed");
