import { defineConfig, configDefaults } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  test: {
    include: ["apps/desktop/src/**/*.test.{ts,tsx}", "packages/*/src/**/*.test.{ts,tsx}"],
    environment: "node",
    environmentMatchGlobs: [["apps/desktop/src/renderer/**", "jsdom"]],
    globals: true,
    exclude: [...configDefaults.exclude, "**/.worktrees/**"]
  }
});
