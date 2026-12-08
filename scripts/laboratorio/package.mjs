import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "smol-toml";
import { LabDiagnostic, runLab } from "./diagnostics.mjs";
import { listFiles, assertSafeRelative } from "./manifest.mjs";
import { validateBundle, validateSource } from "./guard.mjs";
import { checkServerEnv, expectedEnvBlocks } from "./server-env.mjs";

const folders = ["dist-laboratorio", "migrations"];
const source = "wrangler.laboratorio.toml";
const rootFiles = [source];
const entry = "dist-laboratorio/server/entry.mjs";
const effective = "dist-laboratorio/server/wrangler.json";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const gitSha = /^[a-f0-9]{40}$/;
const sha256 = /^[a-f0-9]{64}$/;
const requireCheck = (condition, code) => { if (!condition) throw new LabDiagnostic(code); };

function snapshot(base) {
  return listFiles(base, [...folders, ...rootFiles], rootFiles)
    .map((file) => [file, readFileSync(join(base, file))]);
}

function manifest(files) {
  return files.map(([file, bytes]) => digest(bytes) + "  " + file).join("\n") + "\n";
}

export function preparePackage(base, commit) {
  requireCheck(typeof commit === "string" && gitSha.test(commit), "LAB_PACKAGE_COMMIT");
  const files = snapshot(base);
  const payload = Buffer.from(JSON.stringify({
    version: 1,
    commit,
    manifest: manifest(files),
    files: files.map(([file, bytes]) => [file, bytes.toString("base64")]),
  }));
  return { payload, approval: { commit, digest: digest(payload) } };
}

function decodePackage(payload, approval) {
  requireCheck(typeof approval?.digest === "string" && sha256.test(approval.digest)
    && digest(payload) === approval.digest, "LAB_PACKAGE_DIGEST");
  const { version, commit, manifest: expectedManifest, files } = JSON.parse(payload.toString("utf8"));
  requireCheck(version === 1 && typeof commit === "string" && gitSha.test(commit)
    && commit === approval.commit && Array.isArray(files), "LAB_PACKAGE_IDENTITY");
  requireCheck(payload.equals(Buffer.from(JSON.stringify({
    version, commit, manifest: expectedManifest, files,
  }))), "LAB_PACKAGE_FORMAT");
  const seen = new Map();
  let previous = "";
  const decoded = files.map((record) => {
    requireCheck(Array.isArray(record) && record.length === 2, "LAB_PACKAGE_RECORD");
    const [file, encoded] = record;
    requireCheck(typeof file === "string" && typeof encoded === "string", "LAB_PACKAGE_RECORD");
    try {
      assertSafeRelative(file);
    } catch {
      throw new LabDiagnostic("LAB_PACKAGE_PATH");
    }
    requireCheck(file > previous && (rootFiles.includes(file)
      || folders.some((folder) => file.startsWith(folder + "/"))), "LAB_PACKAGE_PATH");
    previous = file;
    const segments = file.split("/");
    for (let index = 0; index < segments.length; index++) {
      const part = segments[index];
      requireCheck(!/[<>:"|?*]|[ .]$|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part),
        "LAB_PACKAGE_PATH");
      const prefix = segments.slice(0, index + 1).join("/");
      const normalized = prefix.normalize("NFC").toLowerCase();
      const isFile = index === segments.length - 1;
      const prior = seen.get(normalized);
      requireCheck(!prior || (prior.prefix === prefix && !prior.isFile && !isFile), "LAB_PACKAGE_DUPLICATE");
      seen.set(normalized, { prefix, isFile });
    }
    const bytes = Buffer.from(encoded, "base64");
    requireCheck(bytes.toString("base64") === encoded, "LAB_PACKAGE_ENCODING");
    return [file, bytes];
  });
  requireCheck(manifest(decoded) === expectedManifest, "LAB_PACKAGE_MANIFEST");
  return { files: decoded, expectedManifest };
}

export function verifyMaterialized(base, expectedManifest, commit) {
  let files;
  try {
    files = snapshot(base);
  } catch {
    throw new LabDiagnostic("LAB_PACKAGE_MATERIALIZED_FILES");
  }
  requireCheck(manifest(files) === expectedManifest, "LAB_PACKAGE_MATERIALIZED_DIGEST");
  const verified = new Map(files);
  requireCheck(verified.has(entry) && verified.has(effective) && files.some(([file]) =>
    file.startsWith("dist-laboratorio/client/")), "LAB_PACKAGE_INCOMPLETE");
  try {
    const config = parse(verified.get(source).toString("utf8"));
    validateSource(config);
    validateBundle(JSON.parse(verified.get(effective).toString("utf8")), config, join(base, "dist-laboratorio/server"));
  } catch {
    throw new LabDiagnostic("LAB_PACKAGE_CONFIG");
  }
  const env = checkServerEnv(join(base, "dist-laboratorio/server"), commit);
  requireCheck(env.blocks === expectedEnvBlocks && env.problems.length === 0, "LAB_PACKAGE_ENV");
  return verified;
}

function simulatedPublish(files, approval) {
  // El simulador recibe únicamente los buffers verificados. No abre rutas ni usa la red.
  return {
    result: "LAB_SIMULATED_PUBLISH_OK",
    commit: approval.commit,
    digest: approval.digest,
    files: files.size,
    entryDigest: digest(files.get(entry)),
  };
}

export function consumePackage(payload, approval) {
  const { files, expectedManifest } = decodePackage(payload, approval);
  const base = mkdtempSync(join(tmpdir(), "vet24-verified-"));
  try {
    for (const [file, bytes] of files) {
      const target = join(base, file);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
    }
    return simulatedPublish(verifyMaterialized(base, expectedManifest, approval.commit), approval);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runLab(() => {
    const [action, path, commit, approvedDigest] = process.argv.slice(2);
    requireCheck(path && ["prepare", "consume"].includes(action), "LAB_PACKAGE_USAGE");
    if (action === "prepare") {
      const status = spawnSync("git", ["status", "--porcelain"], { encoding: "utf8" });
      requireCheck(status.status === 0 && !status.stdout.trim(), "LAB_PACKAGE_DIRTY");
      const head = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });
      requireCheck(head.status === 0, "LAB_PACKAGE_COMMIT");
      const { payload, approval } = preparePackage(".", head.stdout.trim());
      const { expectedManifest } = decodePackage(payload, approval);
      verifyMaterialized(".", expectedManifest, approval.commit);
      writeFileSync(path, payload, { flag: "wx", mode: 0o600 });
      console.log(JSON.stringify(approval));
    } else {
      console.log(JSON.stringify(consumePackage(readFileSync(path), { commit, digest: approvedDigest })));
    }
  });
}
