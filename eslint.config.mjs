import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // [HSLD-13-ST38] Neon sessions run in GMT, so "today" or a date taken from
  // the database turns over at 7-8 PM Eastern. Fixed four times (ST16, ST21,
  // ST22, PR9); this makes it fail lint instead.
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...[
          ["CURRENT_DATE", /CURRENT_DATE/],
          ["DATE(<column>_at)", /DATE\(\s*[\w.]*_at\s*\)/],
          ["<column>_at::date or timestamp::date", /(_at|timestamp)::date/],
        ].flatMap(([what, re]) => [
          { selector: `Literal[value=${re}]`, message: `${what} is GMT on Neon. Use SQL_TODAY_NY, sqlStartNY or sqlDateNY from src/lib/timezone.ts, or convert with AT TIME ZONE 'America/New_York'.` },
          { selector: `TemplateElement[value.raw=${re}]`, message: `${what} is GMT on Neon. Use SQL_TODAY_NY, sqlStartNY or sqlDateNY from src/lib/timezone.ts, or convert with AT TIME ZONE 'America/New_York'.` },
        ]),
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
