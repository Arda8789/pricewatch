import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL || "postgres://pricewatch:pricewatch_dev@localhost:5432/pricewatch_test",
      APP_URL: "http://localhost:3999",
      ENCRYPTION_KEY: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
      IDEASOFT_SCHEME: "http",
      ALLOW_PRIVATE_HOSTS: "1",
      IDEASOFT_MAX_RPM: "100000",
      ANTHROPIC_API_KEY: "",
      AI_BASE_URL: "",
    },
  },
});
