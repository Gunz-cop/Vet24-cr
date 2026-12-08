import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
import lab from "../../../playwright.laboratorio.config";

export default defineConfig({
  ...lab,
  testDir: "../../..",
  testMatch: ["tests/laboratorio/site.spec.ts", "docs/laboratorio/lab-04-6/browser.spec.ts"],
  outputDir: "../../../test-results/lab-04-6",
  webServer: lab.webServer && !Array.isArray(lab.webServer)
    ? {
        ...lab.webServer,
        cwd: fileURLToPath(new URL("../../../", import.meta.url)),
        command: lab.webServer.command.replace("npx --no-install wrangler", `"${process.execPath}" node_modules/wrangler/bin/wrangler.js`),
      }
    : lab.webServer,
});
