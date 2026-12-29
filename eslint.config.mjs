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
        // [HSLD-13-ST40] Edit inputs save on blur, not on every keystroke
        // (fixed twice: ST30, ST35; CLAUDE.md's uncontrolled-input rule).
        // update{Pending,Filter,Form,Local,State} only set local state.
        {
          selector:
            "JSXOpeningElement[name.name='input']:not(:has(JSXAttribute[name.name='type'][value.value=/^(checkbox|radio)$/])) > JSXAttribute[name.name='onChange'] CallExpression[callee.name=/^(onUpdate|handleUpdate|update(?!Pending|Filter|Form|Local|State)[A-Z]\\w*)$/]",
          message:
            "Don't save on every keystroke. Use defaultValue (keyed on the saved value) and save in onBlur when the value changed, as rfc-client.tsx does.",
        },
        // [HSLD-13-ST70] Never paste a value after LIMIT or OFFSET (a browser
        // value reached SQL this way); bind it as $n. Second SQL injection after ST19.
        // Uppercase only, so UI text like "Over limit ${n}" is not caught. [HSLD-03-PR25]
        {
          selector: "TemplateElement[value.raw=/\\b(LIMIT|OFFSET)\\s+$/]",
          message:
            "Bind LIMIT and OFFSET as query parameters ($n), and force page values to numbers with pageInt from src/lib/utils.ts.",
        },
        // [HSLD-13-ST84] A column mapping holds column indexes, and column A is 0,
        // so `!mapping.x` calls a field in column A unmapped (Import Raw, Patient Portal).
        // shortcut: catches `!mapping.x` and `!autoMap[x]` only, not `if (mapping.x)`; widen if it recurs.
        {
          selector: "UnaryExpression[operator='!'] > MemberExpression[object.name=/^(mapping|autoMap)$/]",
          message: "A mapping value is a column index and column A is 0. Test `mapping.x === undefined` instead.",
        },
        // [HSLD-13-ST68] A date-only value parses at noon, not midnight
        // (CLAUDE.md "T12:00:00 suffix"). Explicit UTC or an offset ("...T00:00:00Z",
        // ".000Z", "+00:00") is fine. A bare "YYYY-MM-DD" string is not caught. [HSLD-03-PR23]
        ...[
          { selector: "Literal[value=/T00:00(?::00(?:\\.0+)?)?(?![0-9.:]|Z|[+-][0-9])/]" },
          { selector: "TemplateElement[value.raw=/T00:00(?::00(?:\\.0+)?)?(?![0-9.:]|Z|[+-][0-9])/]" },
        ].map((r) => ({
          ...r,
          message:
            'Parse a date-only value with "T12:00:00", not "T00:00:00" (CLAUDE.md). If midnight is really meant, disable this line with a one-line reason.',
        })),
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
