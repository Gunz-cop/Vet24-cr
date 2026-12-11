import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { demostracion } from "../../scripts/laboratorio/adquisicion/cli.ts";
import { cargarPolitica } from "../../scripts/laboratorio/adquisicion/politica.ts";
import { proyectar } from "../../scripts/laboratorio/adquisicion/presentacion.ts";
import { revisar } from "../../scripts/laboratorio/adquisicion/revision.ts";
import { getExperimentalProfiles } from "../../src/laboratorio/directorio/provider.ts";
import { evaluateSchedule } from "../../experimental/editorial/preview.ts";

const snapshot = new URL("../../docs/laboratorio/lab-06-0/ejemplo/resultado.json", import.meta.url);
const fixtures = new URL("../../scripts/laboratorio/adquisicion/fixtures/", import.meta.url);

test("los fixtures locales regeneran los mismos 37 identificadores de LAB-07.0 y del ejemplo ampliado", () => {
  const { resultado } = demostracion({ decisiones: null });
  const ids = (data) => data.propuestas.map(({ id }) => id);
  assert.equal(resultado.propuestas.length, 37);
  assert.equal(createHash("sha256").update(JSON.stringify(ids(resultado))).digest("hex"),
    "1153f20b608ad2b8dfe3e5b6dd21f1c6c9e9bf1360bca8de6addc7ff8677a5fd");
  assert.deepEqual(ids(resultado), ids(JSON.parse(readFileSync(snapshot, "utf8"))));
});

test("comunicado sintético → adquisición → revisión → cierre de Faro y conservación del horario semanal", () => {
  const { resultado } = demostracion({ decisiones: null });
  const source = readFileSync(new URL("fuentes/comunicado-faro.txt", fixtures), "utf8");
  const b = "suc:clinica-faro/caribe";
  const find = (campo) => resultado.propuestas.find((p) => p.entidad === b && p.campo === campo);
  const closure = find("operacion.excepcion");
  const special = find("operacion.horarioEspecial");
  const weekly = find("operacion.horario");
  const [evidence] = closure.procedencia;
  assert.ok(source.includes(evidence.evidencia));
  assert.equal(evidence.archivo, "fuentes/comunicado-faro.txt");
  assert.ok(resultado.adquisicion.documentos.some(({ hash }) => hash === evidence.documento));
  const profiles = getExperimentalProfiles();
  const before = JSON.stringify(profiles);
  const revision = revisar(resultado.propuestas, [weekly, special, closure].map(({ id }) => ({ propuesta: id, decision: "aceptar" })));
  assert.deepEqual(revision.errores, []);
  const { perfiles } = proyectar(profiles, revision, cargarPolitica());
  const projected = perfiles.flatMap((profile) => profile.branches).find(({ id }) => id === b);
  assert.deepEqual(projected.hours.value, weekly.propuesto.valor);
  const applied = projected.calendar.find((claim) => claim.value?.kind === "closure");
  assert.equal(applied.source.reference, evidence.observacion);
  assert.equal(applied.source.acquired, evidence.adquiridoEn);
  assert.equal(applied.source.validUntil, "2027-01-02");
  assert.equal(evaluateSchedule(projected, "2026-12-23", "11:59").state, "open");
  assert.equal(evaluateSchedule(projected, "2026-12-23", "12:00").state, "closed");
  assert.equal(evaluateSchedule(projected, "2026-12-24", "12:00").state, "closure");
  assert.equal(evaluateSchedule(projected, "2027-01-02", "09:00").state, "closure");
  assert.equal(evaluateSchedule(projected, "2027-01-04", "12:00").state, "open");
  assert.equal(JSON.stringify(profiles), before);
});
