// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "coverage/"] },
  js.configs.recommended,
  // Type-aware rules: they read the TypeScript program, so they can tell whether an
  // expression is a promise. This is the reliable version of the unhandled-rejection heuristic.
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
    },
  },
  {
    // Test doubles implement async interfaces without awaiting anything; that's fine there.
    files: ["**/*.test.ts", "**/test-helpers.ts"],
    rules: { "@typescript-eslint/require-await": "off" },
  },
  {
    // Plain JS config files aren't part of the TypeScript program.
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
