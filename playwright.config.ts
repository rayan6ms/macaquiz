import { defineConfig, devices } from "@playwright/test";

const port = 31001;
const baseURL = `http://127.0.0.1:${port}`;
const quizDbPath = "artifacts/e2e/quizzes.sqlite";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
      },
    },
  ],
  webServer: {
    command: `npm run build && npm run start -- --hostname 127.0.0.1 --port ${port}`,
    url: baseURL,
    timeout: 240_000,
    reuseExistingServer: false,
    env: {
      ...process.env,
      REDIS_URL: process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
      OPS_ADMIN_TOKEN: process.env.OPS_ADMIN_TOKEN ?? "phase07-ops-token",
      ADMIN_VIEWER_TOKEN: process.env.ADMIN_VIEWER_TOKEN ?? "phase07-viewer-token",
      ADMIN_EDITOR_TOKEN: process.env.ADMIN_EDITOR_TOKEN ?? "phase07-editor-token",
      ADMIN_ADMIN_TOKEN: process.env.ADMIN_ADMIN_TOKEN ?? "phase07-admin-token",
      ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET ?? "phase07-session-secret",
      QUIZ_DB_PATH: process.env.QUIZ_DB_PATH ?? quizDbPath,
    },
  },
});
