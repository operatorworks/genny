import { origin, port } from "./tests/fixtureOrigin.js";
import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  timeout: 60000,
  use: { baseURL: origin },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    {
      name: "phone",
      use: { hasTouch: true, viewport: { width: 390, height: 840 } },
    },
  ],
  webServer: {
    command: "node --import tsx tests/fixtures/serve.ts",
    port,
  },
});
