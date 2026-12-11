import { defineConfig, devices } from "@playwright/test";

const baseURL = `http://127.0.0.1:${process.env.VET24_LAB_TEST_PORT ?? 8797}`;
// En entornos con Chromium preinstalado fuera de Playwright (p. ej. contenedores de
// agentes), PW_CHROMIUM apunta al ejecutable; en CI se usa el navegador instalado.
const chromium = process.env.PW_CHROMIUM ? { launchOptions: { executablePath: process.env.PW_CHROMIUM } } : {};

export default defineConfig({
  testDir: "./tests/laboratorio",
  testMatch: "**/*.spec.ts",
  reporter: "list",
  timeout: 60000,
  use: { baseURL, locale: "es-CR", timezoneId: "America/Costa_Rica" },
  projects: [
    { name: "escritorio", use: { ...devices["Desktop Chrome"], ...chromium } },
    { name: "móvil", use: { ...devices["Pixel 7"], ...chromium } },
    // WebKit es el motor de Safari; en Linux es una aproximación, no Safari real en iOS.
    { name: "webkit-escritorio", use: { ...devices["Desktop Safari"] } },
    { name: "webkit-iphone", use: { ...devices["iPhone 15 Pro"] } },
  ],
  webServer: {
    command: "node scripts/laboratorio/test-server.mjs",
    stderr: "ignore",
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120000,
  },
});
