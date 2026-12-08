import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TextDecoder } from "node:util";

const [baseline, candidate] = process.argv.slice(2);
if (!baseline || !candidate) throw new Error("Indique las dos rutas a dist/client");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function list(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll("\\", "/"));
}

const before = new Set(list(baseline));
const after = new Set(list(candidate));
const added = [...after].filter((file) => !before.has(file)).sort();
const removed = [...before].filter((file) => !after.has(file)).sort();
const changes = [];
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function sameAfterEol(left, right) {
  try {
    return utf8.decode(left).replaceAll("\r\n", "\n") === utf8.decode(right).replaceAll("\r\n", "\n");
  } catch {
    return false;
  }
}

for (const file of [...before].sort()) {
  if (!after.has(file)) continue;
  const left = readFileSync(join(baseline, file));
  const right = readFileSync(join(candidate, file));
  if (left.equals(right)) continue;
  changes.push({
    file, baselineSha256: digest(left), candidateSha256: digest(right),
    sameAfterEolNormalization: sameAfterEol(left, right),
  });
}

const headers = (root) => readFileSync(join(root, "_headers"), "utf8").replaceAll("\r\n", "\n");
const sameHeadersAfterEolNormalization = before.has("_headers") && after.has("_headers")
  && headers(baseline) === headers(candidate);
const sameBinary = !added.length && !removed.length && !changes.length;
console.log(JSON.stringify({
  baselineFiles: before.size, candidateFiles: after.size, sameBinary,
  sameHeadersAfterEolNormalization, added, removed, changes,
}, null, 2));
if (added.length || removed.length || !sameHeadersAfterEolNormalization
    || changes.some((change) => !change.sameAfterEolNormalization)) process.exitCode = 1;
