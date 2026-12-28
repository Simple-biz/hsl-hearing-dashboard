// Flow-test harness: a temporary user signs in to a running app and calls
// server actions by their manifest IDs, as the browser does. [HSLD-13-ST75]
// Needs DATABASE_URL (the same database the app uses) and the app running at
// FLOW_BASE_URL (default http://localhost:3000). Never point it at production.
import { readFileSync, existsSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Pool } from "@neondatabase/serverless";
import bcrypt from "bcryptjs";

export const BASE = process.env.FLOW_BASE_URL || "http://localhost:3000";
export const db = new Pool({ connectionString: process.env.DATABASE_URL });

// `next build` writes .next/server; `next dev` writes .next/dev/server. Both can
// exist locally, so take the newer one (a stale build's IDs answer 409).
function manifest() {
  const file = [".next/server/server-reference-manifest.json", ".next/dev/server/server-reference-manifest.json"]
    .filter((f) => existsSync(f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  if (!file) throw new Error("No server action manifest: build or start the app first.");
  return JSON.parse(readFileSync(file, "utf8")).node || {};
}

function actionId(name) {
  for (const [id, v] of Object.entries(manifest()))
    if (v.exportedName === name)
      return { id, paths: Object.keys(v.workers || {}).map((w) => "/" + w.replace(/^app\/|\/?page$/g, "").replace(/\([^)]*\)\/?/g, "")) };
  throw new Error(`Server action ${name} not found in the manifest.`);
}

/** Waits until the app answers, up to `seconds`. */
export async function waitForApp(seconds = 120) {
  for (let t = 0; t < seconds / 2; t++) {
    try { if ((await fetch(BASE + "/api/auth/csrf")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`App not reachable at ${BASE}`);
}

/**
 * A cookie jar with { call, get, post }, signed in to nothing: for the public
 * schedule link, and the base of tempUser. [HSLD-13-ST77]
 */
export function client() {
  const jar = {};
  const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
  const keep = (r) => {
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const i = kv.indexOf("=");
      jar[kv.slice(0, i)] = kv.slice(i + 1);
    }
  };
  /** Calls a server action; returns its value, or { error } when it throws. */
  const call = async (name, args = []) => {
    const { id: action, paths } = actionId(name);
    // A page that imports the action can still answer 409 "Server Action unavailable"; try the next one.
    let r, text;
    for (const path of paths) {
      r = await fetch(BASE + path, {
        method: "POST",
        headers: { "next-action": action, accept: "text/x-component", "content-type": "text/plain;charset=UTF-8", cookie: cookie() },
        body: JSON.stringify(args),
      });
      keep(r); // [HSLD-13-ST77] the schedule login sets its session cookie from an action
      text = await r.text();
      if (r.status !== 409) break;
    }
    // [HSLD-13-ST77] requireRole refuses by redirect(), which sends no error
    const to = r.headers.get("x-action-redirect");
    if (to) return { redirect: to.split(";")[0] };
    // [HSLD-13-ST77] An action that sets a cookie also sends the page tree; row 0's "a" names the result row.
    const lines = text.split("\n");
    const ref = /^0:\{"a":"\$@(\w+)"/m.exec(text)?.[1];
    const result = ref ? lines.filter((l) => l.startsWith(ref + ":")) : [];
    for (const line of [...result, ...lines]) {
      if (line.startsWith("0:")) continue;
      let body = line.slice(line.indexOf(":") + 1);
      const thrown = body.startsWith("E{"); // a thrown error arrives as `1:E{...}`
      if (thrown) body = body.slice(1);
      if (!/^[[{"\dnft]/.test(body)) continue;
      try {
        const v = JSON.parse(body);
        if (thrown || (v && typeof v === "object" && v.digest)) return { error: v.message || v.digest || "error" };
        return v;
      } catch {}
    }
    // no body in the message: a reply can hold hearing data, and CI logs must not
    return { error: `Unreadable reply (${r.status})` };
  };
  const get = (path) => fetch(BASE + path, { headers: { cookie: cookie() }, redirect: "manual" });
  // [HSLD-13-ST76] The import API routes take a signed-in JSON POST.
  const post = (path, json) => fetch(BASE + path, {
    method: "POST", redirect: "manual",
    headers: { "content-type": "application/json", cookie: cookie() },
    body: JSON.stringify(json),
  });

  return { cookie, keep, call, get, post };
}

/**
 * Creates a temporary user with `role` (and page grants, e.g. { import_rfc: true }),
 * signs it in and returns { id, email, call, get, post, cleanup }. Always call cleanup in finally.
 */
export async function tempUser(role, pages = {}) {
  const tag = randomBytes(4).toString("hex");
  const email = `flow-${tag}@example.test`;
  const password = `Flow-${randomBytes(12).toString("hex")}!`; // [HSLD-03-PR27] not guessable from the email
  const { rows } = await db.query(
    "INSERT INTO users(email,password_hash,full_name,role,is_active) VALUES($1,$2,$3,$4,true) RETURNING id",
    [email, await bcrypt.hash(password, 10), `Flow Test ${tag}`, role],
  );
  const id = rows[0].id;
  const c = client();
  const cleanup = async () => {
    await db.query("DELETE FROM activity_log WHERE user_id = $1", [id]);
    await db.query("DELETE FROM users WHERE id = $1", [id]); // user_page_access cascades
  };

  try {
    for (const [page, can] of Object.entries(pages)) // [HSLD-03-PR27] inside the try, so a failure still cleans up
      await db.query("INSERT INTO user_page_access(user_id,page_key,can_access) VALUES($1,$2,$3)", [id, page, can]);
    const csrf = await fetch(BASE + "/api/auth/csrf");
    c.keep(csrf);
    const { csrfToken } = await csrf.json();
    c.keep(await fetch(BASE + "/api/auth/callback/credentials", {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: c.cookie() },
      body: new URLSearchParams({ csrfToken, email, password, json: "true" }),
    }));
  } catch (e) {
    await cleanup();
    throw e;
  }

  return { id, email, call: c.call, get: c.get, post: c.post, cleanup };
}
