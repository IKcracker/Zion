import { defineConfig } from "vitest/config";

// Single root Vitest run across the monorepo. Unit tests live beside source as *.test.ts;
// cross-service suites live in tests/integration and tests/security.
export default defineConfig({
  test: {
    include: ["{apps,packages}/*/src/**/*.test.ts", "tests/{integration,security}/**/*.test.ts"],
    environment: "node",
    testTimeout: 20_000,
  },
});
