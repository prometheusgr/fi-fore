import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import { defineConfig } from "eslint/config";
import fs from "node:fs";
import singleLineComments from "./eslint-rules/single-line-comments.js";
import maxLinesPerLogicFunction from "./eslint-rules/max-lines-per-logic-function.js";

// Views that still call a service function at render time; #1754 empties this list.
const VIEW_SERVICE_IMPORT_BASELINE = [
  "src/views/components/IncomeBandPicker.ts",
  "src/views/reconciliation/sections/NeedsReviewSection.ts",
];

// Past 30 branches a function can't be held in one read; today's worst offenders sit at 35-50 (#1652).
const MAX_COMPLEXITY = 30;
// 150 lines is about three screens; longer logic functions hide several jobs (#1652).
const MAX_FUNCTION_LINES = 150;

// Files that predate the comment rule: warn until cleared, then drop them from the list.
const commentBaseline: string[] = JSON.parse(
  fs.readFileSync(new URL("./eslint-rules/comment-baseline.json", import.meta.url), "utf8"),
);

export default defineConfig([
  { files: ["**/*.{js,mjs,cjs,ts,mts,cts}"], plugins: { js }, extends: ["js/recommended"], languageOptions: { globals: globals.browser } },
  
  // ==================== IGNORE PATTERNS ====================
  // Exclude compiled output, third-party and minified files
  {
    ignores: ["dist/**", "public/chart.js", "public/htmx.min.js"],
  },

  // ==================== TYPESCRIPT CONFIGURATION ====================
  // TypeScript recommended rules (apply these first, then override per-directory)
  ...tseslint.configs.recommended,

  // ==================== GLOBAL TYPESCRIPT RULES ====================
  // Allow underscore-prefixed unused variables (common convention for intentionally unused params)
  {
    files: ["**/*.{ts,mts,cts,js,mjs,cjs}"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },

  // ==================== TEST FILES ====================
  // Mocha/Chai test files - disable false positives
  {
    files: ["test/**/*.js"],
    languageOptions: {
      sourceType: "commonjs",
      globals: {
        ...globals.node,
        describe: "readonly",
        it: "readonly",
        before: "readonly",
        after: "readonly",
        afterEach: "readonly",
        beforeEach: "readonly",
      },
    },
    rules: {
      "@typescript-eslint/no-require-imports": "off", // Legacy JS tests use require()
      "@typescript-eslint/no-unused-expressions": "off", // Chai assertions like expect().to.be.true
    },
  },

  // ==================== SCRIPT FILES ====================
  // Utility scripts and migrations
  {
    files: ["scripts/**/*.js"],
    languageOptions: {
      sourceType: "commonjs",
      globals: globals.node,
    },
    rules: {
      "@typescript-eslint/no-require-imports": "off", // Legacy JS scripts
    },
  },

  // ==================== PUBLIC BROWSER FILES ====================
  // Client-side JavaScript with browser globals
  {
    files: ["public/**/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: {
        ...globals.browser,
        htmx: "readonly",
        Chart: "readonly",
        fetchJson: "readonly",
        DesignTokens: "readonly",
        drillDownToRuleCategory: "readonly",
        drillDownToForecast: "readonly",
        findAllDescendants: "readonly",
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": "off", // Functions called from HTML onclick/htmx attributes
      "@typescript-eslint/no-require-imports": "off",
    },
  },

  // ==================== OTHER JS FILES ====================
  // Node.js CommonJS files
  {
    files: ["**/*.js"],
    ignores: ["test/**/*.js", "scripts/**/*.js", "public/**/*.js"],
    languageOptions: {
      sourceType: "commonjs",
      globals: globals.node,
    },
    rules: {
      "@typescript-eslint/no-require-imports": "off", // Legacy JS files
    },
  },
  
  // ==================== CUSTOM TYPESCRIPT RULES ====================
  // Custom rules to prevent common HTMX/service issues
  {
    files: ["src/**/*.ts"],
    ignores: ["src/core/ServiceContainer.ts"], // ServiceContainer is where DI happens
    rules: {
      "no-restricted-syntax": [
        "warn",
        {
          selector: "CallExpression[callee.property.name='toISOString']",
          message:
            "Avoid toISOString() for display - use dateUtils functions to prevent timezone issues. See AGENTS.md › Dates and timezones.",
        },
        {
          selector:
            "NewExpression[callee.name=/Service$/][arguments.length=0]",
          message:
            "Services must receive dependencies - resolve with servicesFor(req).get(...) in routes or inject them; never instantiate directly. See AGENTS.md › Resolving services in a route handler.",
        },
        {
          selector:
            "NewExpression[callee.name=/Repository$/][arguments.length=0]",
          message:
            "Repositories should be injected via ServiceContainer, not instantiated directly.",
        },
      ],
    },
  },

  // ==================== LAYERING ====================
  // Views depend on models and services, never the other way round (#1639).
  {
    files: ["src/services/**/*.ts", "src/repositories/**/*.ts", "src/models/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["**/views/**", "**/views"], message: "Move the shared type or constant into src/models/ (AGENTS.md › Clean Code Principles)." }] },
      ],
    },
  },

  // Views render data: a value from services (a rule, a constant) moves to src/models/ or into the view data (#1723).
  {
    files: ["src/views/**/*.ts"],
    ignores: VIEW_SERVICE_IMPORT_BASELINE,
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/services/**", "**/services"],
              allowTypeImports: true,
              message: "Views take values from src/models/ or from their view data; only `import type` from services (AGENTS.md › Clean Code Principles).",
            },
          ],
        },
      ],
    },
  },

  // Baseline: these views still call a service function; #1754 moves the results into their view data.
  {
    files: VIEW_SERVICE_IMPORT_BASELINE,
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "warn",
        { patterns: [{ group: ["**/services/**", "**/services"], allowTypeImports: true, message: "Pass this into the view data instead (#1723)." }] },
      ],
    },
  },

  // ==================== BROWSER CONSOLE ====================
  // Debug logs ship to every user's DevTools; inline view scripts are covered by test/no-debug-console.test.js.
  {
    files: ["public/*.js", "src/views/**/*.ts"],
    ignores: ["public/chart.js", "public/htmx.min.js"],
    rules: { "no-console": ["error", { allow: ["warn", "error"] }] },
  },

  // ==================== E2E SLEEPS ====================
  // A fixed sleep is either too short (flake) or too long (slow suite); wait on a signal instead (#1722).
  {
    files: ["test/e2e/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name='waitForTimeout']",
          message:
            "No waitForTimeout in e2e specs: use an auto-waiting expect(locator), or arm page.waitForResponse() before the action. See AGENTS.md › TDD with Playwright (UI).",
        },
      ],
    },
  },

  // ==================== FUNCTION SIZE ====================
  // Warnings only: today's offenders are listed in eslint-rules/function-size-baseline.json and shrink as they are touched.
  {
    files: ["src/**/*.ts", "public/*.js"],
    ignores: ["public/chart.js", "public/htmx.min.js"],
    plugins: { size: { rules: { "max-lines-per-logic-function": maxLinesPerLogicFunction } } },
    rules: {
      complexity: ["warn", MAX_COMPLEXITY],
      "size/max-lines-per-logic-function": ["warn", { max: MAX_FUNCTION_LINES, skipBlankLines: true, skipComments: true }],
    },
  },

  // ==================== COMMENT RULE ====================
  {
    files: ["src/**/*.ts", "public/*.js"],
    ignores: ["public/chart.js", "public/htmx.min.js"],
    plugins: { local: { rules: { "single-line-comments": singleLineComments } } },
    rules: { "local/single-line-comments": "error" },
  },
  ...(commentBaseline.length
    ? [{ files: commentBaseline, rules: { "local/single-line-comments": "warn" as const } }]
    : []),
]);
