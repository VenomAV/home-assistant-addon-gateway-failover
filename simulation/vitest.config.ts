import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["specs/**/*.test.ts"],
    globalSetup: ["specs/support/stack.ts"],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 600_000,
  },
})
