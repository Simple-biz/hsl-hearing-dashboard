// [HSLD-13-ST39] Every exported function in a "use server" file is a public
// endpoint, so it must check its caller before it touches the database. This
// fails when an exported async function calls no guard (a require*() helper)
// before its first db call. Run: node scripts/check-server-action-guards.mjs
// Exits 1 and names each file, function and line when one is missing.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// Functions that are public on purpose, each with the reason.
const EXCEPTIONS = {
  "src/app/change-password/actions.ts#changePassword":
    "checks getSession() itself and throws when signed out",
  "src/app/forgot-password/actions.ts#requestPasswordReset":
    "public sign-in flow; answers the same whether or not the email exists",
  "src/app/reset-password/[token]/action.ts#validateResetToken":
    "public reset flow; the single-use reset token is the check",
  "src/app/reset-password/[token]/action.ts#completePasswordReset":
    "public reset flow; the single-use reset token is the check",
  "src/app/schedule/reset-password/[resetToken]/action.ts#validateScheduleResetToken":
    "public reset flow; the single-use reset token is the check",
  "src/app/schedule/reset-password/[resetToken]/action.ts#completeScheduleTokenPasswordReset":
    "public reset flow; the single-use reset token is the check",
  "src/app/schedule/[token]/action.ts#validateToken":
    "is the schedule link check itself",
  "src/app/schedule/[token]/action.ts#authenticateToken":
    "is the schedule password sign-in itself",
  "src/app/schedule/[token]/action.ts#requestScheduleTokenPasswordReset":
    "public reset request; answers the same whether or not the email matches",
  "src/app/schedule/[token]/action.ts#getPublicHolidays":
    "returns federal holiday names only, no claimant or rep data",
};

// A guard is any call to a require*() helper (requireAuth, requireRole,
// requireDashboardRule, requireAnyPage, requireFieldAccess, requireHearingAccess,
// requireScheduleCaller and the project's other require* checks).
// sessionRepScope (dashboard) and repIdForToken (public schedule link plus
// its password session) call those checks themselves.
const GUARD = /^(require[A-Z]\w*|sessionRepScope|repIdForToken)$/;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

function isUseServer(sf) {
  const first = sf.statements[0];
  return (
    first &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === "use server"
  );
}

// Position of the first guard call and the first db call inside a body.
function scan(body) {
  let guard = Infinity;
  let db = Infinity;
  const visit = (n) => {
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : "";
      const obj = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
        ? callee.expression.text
        : "";
      if (GUARD.test(name)) guard = Math.min(guard, n.getStart());
      if (obj === "db" || obj === "sql") db = Math.min(db, n.getStart());
    }
    ts.forEachChild(n, visit);
  };
  visit(body);
  return { guard, db };
}

const root = path.resolve(process.argv[2] ?? "src");
const failures = [];
let checked = 0;
for (const file of walk(root)) {
  const text = fs.readFileSync(file, "utf8");
  if (!text.includes("use server")) continue;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  if (!isUseServer(sf)) continue;
  const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
  for (const st of sf.statements) {
    const exported = st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    let name, body;
    if (ts.isFunctionDeclaration(st) && st.body) {
      name = st.name?.text;
      body = st.body;
    } else if (ts.isVariableStatement(st)) {
      const d = st.declarationList.declarations[0];
      const init = d?.initializer;
      if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
        name = d.name.getText(sf);
        body = init.body;
      }
    }
    if (!name || !body) continue;
    checked++;
    const key = `${rel}#${name}`;
    if (EXCEPTIONS[key]) continue;
    const { guard, db } = scan(body);
    if (guard === Infinity || guard > db) {
      const line = sf.getLineAndCharacterOfPosition(st.getStart()).line + 1;
      failures.push(`${rel}:${line} ${name}: ${guard === Infinity ? "calls no guard" : "touches the database before its guard"}`);
    }
  }
}

if (failures.length) {
  console.error(`Server actions without a caller check (${failures.length} of ${checked}):`);
  for (const f of failures) console.error("  " + f);
  console.error("Call a require*() guard (requireAuth, requireRole, requireDashboardRule, requireAnyPage, requireFieldAccess, requireHearingAccess, ...) before any database access, or add the function to EXCEPTIONS in scripts/check-server-action-guards.mjs with the reason.");
  process.exit(1);
}
console.log(`Server action caller check: ${checked} exported functions, all guarded.`);
