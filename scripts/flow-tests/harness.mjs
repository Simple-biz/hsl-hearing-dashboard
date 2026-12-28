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

  const jar = {};
  const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
  const keep = (r) => {
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const i = kv.indexOf("=");
      jar[kv.slice(0, i)] = kv.slice(i + 1);
    }
  };
  const cleanup = async () => {
    await db.query("DELETE FROM activity_log WHERE user_id = $1", [id]);
    await db.query("DELETE FROM users WHERE id = $1", [id]); // user_page_access cascades
  };

  try {
    for (const [page, can] of Object.entries(pages)) // [HSLD-03-PR27] inside the try, so a failure still cleans up
      await db.query("INSERT INTO user_page_access(user_id,page_key,can_access) VALUES($1,$2,$3)", [id, page, can]);
    const csrf = await fetch(BASE + "/api/auth/csrf");
    keep(csrf);
    const { csrfToken } = await csrf.json();
    keep(await fetch(BASE + "/api/auth/callback/credentials", {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookie() },
      body: new URLSearchParams({ csrfToken, email, password, json: "true" }),
    }));
  } catch (e) {
    await cleanup();
    throw e;
  }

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
      text = await r.text();
      if (r.status !== 409) break;
    }
    for (const line of text.split("\n")) {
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

  return { id, email, call, get, post, cleanup };
}
