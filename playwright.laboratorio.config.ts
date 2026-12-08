import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:8797";
export default defineConfig({
  testDir: "./tests/laboratorio",
  testMatch: "**/*.spec.ts",
  reporter: "list",
  use: { baseURL, locale: "es-CR", timezoneId: "America/Costa_Rica" },
  projects: [
    { name: "escritorio", use: { ...devices["Desktop Chrome"] } },
    { name: "móvil", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "npx --no-install wrangler dev --config dist-laboratorio/server/wrangler.json --ip 127.0.0.1 --port 8797 --persist-to .wrangler-laboratorio",
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120000,
  },
});
