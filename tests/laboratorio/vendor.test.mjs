import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("el checkout conserva los recursos verificados y los hashes SRI publicados", () => {
  const files = execFileSync("git", ["ls-files", "-z", "public/_headers",
    "vendor/laboratorio/leaflet-1.9.4", "vendor/laboratorio/fonts/*.woff2"], { encoding: "utf8" })
    .split("\0").filter(Boolean);
  assert.equal(files.length, 13);
  for (const file of files) {
    const blob = execFileSync("git", ["cat-file", "blob", "HEAD:" + file]);
    assert(readFileSync(file).equals(blob), file);
  }
  for (const [file, hash] of [
    ["leaflet.js", "20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo="],
    ["leaflet.css", "p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY="],
  ]) {
    assert.equal(createHash("sha256").update(readFileSync("vendor/laboratorio/leaflet-1.9.4/" + file))
      .digest("base64"), hash, file);
  }
});
