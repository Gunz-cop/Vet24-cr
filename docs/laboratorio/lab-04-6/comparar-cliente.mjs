import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

function fingerprint(root) {
  const files = new Map();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    files.set(full.slice(root.length + 1), createHash("sha256").update(readFileSync(full)).digest("hex"));
  }
  return files;
}

const [baseline, candidate] = process.argv.slice(2);
if (!baseline || !candidate) throw new Error("Indique las dos rutas absolutas a dist/client");
const before = fingerprint(baseline);
const after = fingerprint(candidate);
const added = [...after.keys()].filter((name) => !before.has(name));
const removed = [...before.keys()].filter((name) => !after.has(name));
const changed = [...before.keys()].filter((name) => after.has(name) && before.get(name) !== after.get(name));
console.log(JSON.stringify({ baseline: before.size, candidate: after.size, added, removed, changed: changed.length, sample: changed.slice(0, 12) }, null, 2));
if (added.length || removed.length || changed.length) process.exitCode = 1;
