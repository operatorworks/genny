import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  timeout: 60000,
  use: { baseURL: "http://127.0.0.1:4179" },
  projects: [
    { name: "desktop" },
    { name: "phone", use: { viewport: { width: 390, height: 840 } } },
  ],
  webServer: {
    command: "node --import tsx tests/fixtures/serve.ts",
    port: 4179,
  },
});
