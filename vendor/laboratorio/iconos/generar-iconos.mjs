// Regenera favicon-lab.ico (16, 32 y 48 px) y apple-touch-icon-lab.png (180 px) a partir de
// favicon-lab.svg con el Chromium de Playwright. Los binarios resultantes se versionan; el build
// del laboratorio solo los copia. Uso: node vendor/laboratorio/iconos/generar-iconos.mjs
import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const svg = readFileSync(join(here, "favicon-lab.svg"), "utf8");
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const page = await browser.newPage();
async function png(size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
const sizes = [16, 32, 48];
const images = [];
for (const size of sizes) images.push(await png(size));
writeFileSync(join(here, "apple-touch-icon-lab.png"), await png(180));
await browser.close();

// ICO con entradas PNG (admitido desde Windows Vista y por todos los navegadores actuales).
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4);
let offset = 6 + 16 * images.length;
const entries = images.map((data, i) => {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(sizes[i] % 256, 0); entry.writeUInt8(sizes[i] % 256, 1);
  entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(data.length, 8); entry.writeUInt32LE(offset, 12);
  offset += data.length;
  return entry;
});
writeFileSync(join(here, "favicon-lab.ico"), Buffer.concat([header, ...entries, ...images]));
console.log("Iconos del laboratorio regenerados.");
