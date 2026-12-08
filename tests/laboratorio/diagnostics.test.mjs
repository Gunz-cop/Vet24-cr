import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

test("stdout y stderr omiten los valores y el contenido de excepciones", () => {
  const marker = "LAB04_7_DIAGNOSTIC_SYNTHETIC";
  const code = [
    'import { assertClean } from "./scripts/laboratorio/artifact.mjs";',
    'import { runLab } from "./scripts/laboratorio/diagnostics.mjs";',
    'runLab(() => assertClean([process.argv[1]], "LAB_TEST_DIAGNOSTIC"));',
    'runLab(() => { throw new Error(process.argv[1]); });',
  ].join("\n");
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code, marker], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.deepEqual(result.stderr.trim().split(/\r?\n/), ["LAB_TEST_DIAGNOSTIC (1)", "LAB_OPERATION_FAILED"]);
});
