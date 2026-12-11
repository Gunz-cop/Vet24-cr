// LAB-05.2 · Contrato de presentación ampliado: compatibilidad de las fichas, calendario y adaptador.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { toDirectoryEntries } from "../../src/laboratorio/directorio/catalog.ts";
import { filterBranches } from "../../src/laboratorio/directorio/filter.ts";
import { getExperimentalProfiles } from "../../src/laboratorio/directorio/provider.ts";
import { validityDays } from "../../src/laboratorio/fichas/data.ts";
import { contactLabels, sourceLabels, statuses } from "../../src/laboratorio/fichas/model.ts";
import { displayMode, hoursState, isPast } from "../../src/laboratorio/fichas/schedule.ts";
import { ProveedorFixtures } from "../../scripts/laboratorio/adquisicion/adquisicion.ts";
import { CatalogoExperimental } from "../../scripts/laboratorio/adquisicion/catalogo.ts";
import { campos, camposOrganizacion, tiposFuente } from "../../scripts/laboratorio/adquisicion/contratos.ts";
import { ejecutar } from "../../scripts/laboratorio/adquisicion/motor.ts";
import { cargarPolitica } from "../../scripts/laboratorio/adquisicion/politica.ts";
import { carenciasContrato, proyectar } from "../../scripts/laboratorio/adquisicion/presentacion.ts";

const fixtures = fileURLToPath(new URL("../../scripts/laboratorio/adquisicion/fixtures", import.meta.url));
const politica = cargarPolitica();
const profiles = getExperimentalProfiles();
const branches = profiles.flatMap((profile) => profile.branches);
const branch = (id) => branches.find((item) => item.id === id);
const at = (iso) => new Date(iso);

/** Todos los campos con estado de una lista de fichas. */
const claims = (list) => list.flatMap((profile) => [
  ...profile.aliases, ...profile.contacts.map(({ claim }) => claim),
  ...profile.branches.flatMap((b) => [b.location, b.district, b.address, b.coordinates, b.availability, b.hours,
    ...Object.values(b.attention), ...b.calendar, ...b.contacts.map(({ claim }) => claim), ...Object.values(b.services),
    ...b.additionalServices.map(({ claim }) => claim)]),
]);

function motor({ perfiles = profiles, decisiones } = {}) {
  return ejecutar({
    proveedores: [new ProveedorFixtures(join(fixtures, "manifiesto.json"))],
    catalogo: CatalogoExperimental.desdeArchivo(perfiles, join(fixtures, "catalogo/identificadores.json")),
    politica, fecha: "2026-12-11", decisiones,
  });
}

// ── Compatibilidad ───────────────────────────────────────────────────────────

test("las 21 organizaciones y 30 sucursales tienen identificadores estables, propios y distintos", () => {
  assert.equal(profiles.length, 21);
  assert.equal(branches.length, 30);
  const ids = [...profiles, ...branches].map(({ id }) => id);
  assert.equal(new Set(ids).size, 51);
  // Mismos identificadores que ya usaban las propuestas de LAB-06.0.
  for (const p of profiles) {
    assert.equal(p.id, `org:${p.slug}`);
    for (const b of p.branches) assert.equal(b.id, `suc:${p.slug}/${b.slug}`);
  }
  const [primero, ...resto] = profiles;
  const renombrado = { ...primero, slug: "otro-slug", name: "Otro nombre" };
  const catalogo = CatalogoExperimental.desdeArchivo([renombrado, ...resto], join(fixtures, "catalogo/identificadores.json"));
  assert.equal(catalogo.organizaciones()[0].id, primero.id, "cambiar el slug no cambia el identificador");
  assert.equal(catalogo.organizaciones()[0].sucursales[0].id, primero.branches[0].id);
});

test("conserva los cinco estados y las fichas usan los nueve tipos de fuente del motor", () => {
  assert.deepEqual(Object.keys(statuses).sort(), ["confirmed", "not-offered", "outdated", "unconfirmed", "unknown"]);
  assert.deepEqual(Object.keys(sourceLabels).sort(), [...tiposFuente].sort());
  const todos = claims(profiles);
  assert.deepEqual([...new Set(todos.map(({ state }) => state))].sort(), Object.keys(statuses).sort());
  assert.deepEqual([...new Set(todos.flatMap((c) => "source" in c ? [c.source.kind] : []))].sort(), [...tiposFuente].sort());
  for (const c of todos) {
    if (c.state === "confirmed") assert.ok(politica.fuentes[c.source.kind].puedeConfirmar, c.source.kind);
    if (c.state === "not-offered") assert.ok(politica.fuentes[c.source.kind].puedeNegar, c.source.kind);
  }
});

test("cada campo confirmado tiene plazo de vigencia y los plazos coinciden con la política del motor", () => {
  const { identidad, ubicacion, contacto, horario, disponibilidad, servicio } = politica.vigencia;
  assert.deepEqual(Object.values(validityDays),
    [identidad, ubicacion, contacto, horario, disponibilidad, servicio].map(({ vigenteDias }) => vigenteDias));
  for (const c of claims(profiles)) {
    if (c.state === "confirmed" || c.state === "not-offered") assert.match(c.source.validUntil, /^\d{4}-\d{2}-\d{2}$/);
    if (c.state === "unconfirmed") assert.equal(c.source.validUntil, undefined);
  }
  assert.equal(branch("suc:hospital-cobalto/central").availability.source.validUntil, "2027-01-22");
  assert.equal(isPast("2027-01-22", at("2027-01-23T05:59:00Z")), false, "el último día cuenta, en hora de Costa Rica");
  assert.equal(isPast("2027-01-22", at("2027-01-23T06:00:00Z")), true);
});

test("representa los siete canales, separa organización y sucursal y solo usa contactos ficticios", () => {
  const canales = [...profiles, ...branches].flatMap(({ contacts }) => contacts);
  assert.deepEqual([...new Set(canales.map(({ channel }) => channel))].sort(), Object.keys(contactLabels).sort());
  for (const p of profiles) {
    assert.ok(p.contacts.every(({ channel }) => ["website", "facebook", "instagram"].includes(channel)), p.id);
    assert.ok(p.branches.every((b) => b.contacts.every(({ channel }) => !["website", "facebook", "instagram"].includes(channel))), p.id);
  }
  for (const { channel, claim } of canales) {
    if (!("value" in claim) || !claim.value) continue;
    if (channel === "phone" || channel === "whatsapp") assert.match(claim.value, /^(\+506 0\d{3}-\d{4}|Demo .+)$/);
    if (channel === "email" || channel === "website") assert.match(claim.value, /vet24-demo\.invalid$/);
  }
});

test("el directorio encuentra una organización por su nombre alternativo confirmado, no por uno sin confirmar", () => {
  const entries = toDirectoryEntries(profiles).map(({ filters, branch: { id } }) => ({ ...filters, id }));
  const find = (query) => filterBranches(entries, { query, province: "", canton: "", mode: "", services: [] }).map(({ id }) => id);
  assert.deepEqual(find("lumen mascotas"), ["suc:veterinaria-lumen/oeste"]);
  assert.deepEqual(find("clínicas prisma"), []);
});

// ── Horario, modalidad, disponibilidad efectiva y presencia ──────────────────

test("un cierre y un horario especial confirmados prevalecen sobre el horario semanal solo en sus fechas", () => {
  const lumen = branch("suc:veterinaria-lumen/oeste");
  assert.equal(hoursState(lumen, at("2026-12-23T16:00:00Z")), "open");
  assert.equal(hoursState(lumen, at("2026-12-24T14:30:00Z")), "closed", "08:30: el horario especial abre a las 09:00");
  assert.equal(hoursState(lumen, at("2026-12-24T16:00:00Z")), "open");
  assert.equal(hoursState(lumen, at("2026-12-24T20:00:00Z")), "closed", "14:00: el horario semanal seguiría abierto");
  assert.equal(hoursState(lumen, at("2026-12-25T16:00:00Z")), "closure");
  assert.equal(hoursState(lumen, at("2026-12-26T16:00:00Z")), "open");
});

test("un cierre rige desde medianoche aunque la jornada anterior termine de madrugada", () => {
  const source = { kind: "comunicado", date: "2026-12-10" };
  const nocturno = { ...branch("suc:veterinaria-lumen/oeste"), hours: { state: "confirmed", source, value: Array(7).fill("18:00–02:00") } };
  const con = (state) => ({ ...nocturno, calendar: [{ state, source, value: { kind: "closure", from: "2026-12-16", to: "2026-12-16", hours: null, detail: "" } }] });
  const madrugada = at("2026-12-16T07:00:00Z"); // 01:00 en Costa Rica
  assert.equal(hoursState({ ...nocturno, calendar: [] }, madrugada), "open");
  assert.equal(hoursState(con("confirmed"), madrugada), "closure");
  assert.equal(hoursState(con("unconfirmed"), madrugada), "pending");
  assert.equal(hoursState(con("confirmed"), at("2026-12-17T07:00:00Z")), "closed", "no hubo jornada que se extendiera");
});

test("una excepción temporal cambia el horario y un cierre sin confirmar impide afirmar que está abierto", () => {
  const este = branch("suc:red-prisma/este");
  assert.equal(hoursState(este, at("2026-12-15T16:00:00Z")), "open");
  assert.equal(hoursState(este, at("2026-12-15T19:00:00Z")), "closed", "13:00: media jornada");
  assert.equal(hoursState(este, at("2026-12-28T16:00:00Z")), "pending");
  assert.equal(hoursState(este, at("2026-12-30T16:00:00Z")), "open");
});

test("los cambios con fecha también rigen en 24/7, bajo llamada y con horario desconocido", () => {
  const now = at("2026-12-15T16:00:00Z");
  const source = { kind: "comunicado", date: "2026-12-10" };
  const change = (kind, hours = null, state = "confirmed") =>
    [{ state, source, value: { kind, from: "2026-12-15", to: "2026-12-15", hours, detail: "" } }];
  const state = (id, calendar) => hoursState({ ...branch(id), calendar }, now);
  const [hospital, guardia, desconocido] = ["suc:hospital-cobalto/central", "suc:guardia-orbita/norte", "suc:veterinaria-ventisca/cumbre"];
  assert.deepEqual([hospital, guardia, desconocido].map((id) => state(id, [])), ["always", "on-call", "unknown"]);
  assert.deepEqual([hospital, guardia, desconocido].map((id) => state(id, change("closure"))), ["closure", "closure", "closure"]);
  assert.deepEqual([hospital, guardia, desconocido].map((id) => state(id, change("special-hours", "09:00–12:00"))), ["open", "pending", "open"]);
  assert.deepEqual([hospital, guardia].map((id) => state(id, change("closure", null, "unconfirmed"))), ["pending", "pending"]);
  assert.equal(state(hospital, change("temporary-exception")), "pending", "horario alterado sin precisar");
  assert.equal(state(hospital, change("closure", null, "outdated")), "always", "una referencia histórica no rige");
});

test("horario, modalidad, disponibilidad efectiva y presencia son datos distintos", () => {
  const orbita = branch("suc:guardia-orbita/norte");
  assert.deepEqual([orbita.hours, orbita.availability, orbita.attention.effective, orbita.attention.inPerson24h].map(({ state }) => state),
    ["confirmed", "confirmed", "unconfirmed", "unknown"]);
  const cobalto = branch("suc:hospital-cobalto/central");
  assert.equal(displayMode(cobalto), "always");
  const negado = { ...cobalto, attention: { ...cobalto.attention, inPerson24h: { state: "not-offered", source: { kind: "llamada", date: "2026-12-09" } } } };
  assert.equal(displayMode(negado), "incomplete", "una negativa de presencia impide mostrar 24/7");
  assert.equal(hoursState(negado), "pending");
});

// ── Adaptador de LAB-06.0 ────────────────────────────────────────────────────

const previo = motor();
const aceptar = (filtro) => previo.propuestas.filter(filtro).map(({ id, tipo }) =>
  ({ propuesta: id, decision: "aceptar", ...(tipo === "contradiccion" ? { opcion: 0 } : {}) }));

test("el adaptador no depende del sistema de archivos y puede ejecutarse en el navegador", () => {
  const vistos = new Set();
  const recorrer = (url) => {
    if (vistos.has(url.href)) return;
    vistos.add(url.href);
    // Los `import type` desaparecen al compilar.
    for (const [, origen] of readFileSync(url, "utf8").matchAll(/^import (?!type\b)[^;]*?from "([^"]+)";/gm)) {
      assert.ok(!/^node:(?!crypto$)/.test(origen), `${url.pathname} importa ${origen}`);
      if (origen.startsWith(".")) recorrer(new URL(origen, url));
    }
  };
  recorrer(new URL("../../scripts/laboratorio/adquisicion/presentacion.ts", import.meta.url));
  assert.ok(vistos.size > 3);
});

test("el adaptador da lugar a cada campo del motor salvo los que declara", () => {
  assert.deepEqual(Object.keys(carenciasContrato).sort(), ["operacion.horarioExtendido", "organizacion.nombre", "sucursal.nombre"]);
  const valores = {
    "ubicacion.coordenadas": { lat: 9.9, lng: -84 }, "operacion.horario": Array(7).fill("24 horas"), "operacion.modalidad": "daytime",
    "operacion.horarioEspecial": { fecha: "2026-12-24", horario: "09:00–12:00", motivo: "Prueba" },
    "operacion.excepcion": { desde: "2026-12-24", hasta: "2026-12-26", tipo: "horario", detalle: "Prueba" },
  };
  for (const campo of campos) {
    const propuesta = { id: campo, tipo: "actualizacion-contacto", campo, opciones: [],
      entidad: camposOrganizacion.includes(campo) ? "org:consulta-jade" : "suc:consulta-jade/brisa",
      propuesto: { estado: "confirmed", valor: valores[campo] ?? (/^(servicio|operacion)\./.test(campo) && campo !== "servicio.otros" ? true : "Dato de prueba") },
      procedencia: [{ observacion: "obs:1", tipoFuente: "sitio-web", observadoEn: "2026-12-10", adquiridoEn: "2026-12-11" }] };
    const r = proyectar(profiles, { aceptadas: [{ propuesta, opcion: null, nota: "" }] }, politica);
    const nuevos = claims(r.perfiles).filter((c) => c.source?.reference === "obs:1");
    assert.deepEqual([r.aplicadas.length, nuevos.length, r.sinRepresentacion.length], carenciasContrato[campo] ? [0, 0, 1] : [1, 1, 0], campo);
    for (const c of nuevos) assert.deepEqual([c.state, c.source.kind, c.source.acquired], ["confirmed", "sitio-web", "2026-12-11"]);
  }
});

test("proyecta contactos, ubicación, cambios con fecha y nombres con su propia procedencia", () => {
  const { proyeccion, revision } = motor({ decisiones: aceptar(({ entidad }) => /hospital-solsticio|clinica-faro/.test(entidad)) });
  assert.deepEqual(revision.errores, []);
  assert.deepEqual(proyeccion.sinRepresentacion, []);
  const perfil = (slug) => proyeccion.perfiles.find((p) => p.slug === slug);

  const solsticio = perfil("hospital-solsticio");
  assert.deepEqual(solsticio.aliases.map(({ value }) => value), ["Solsticio Vet"]);
  assert.deepEqual(solsticio.contacts.map(({ channel, claim }) => [channel, claim.value]), [["instagram", "@solsticio.demo"]]);
  const humedal = solsticio.branches.find(({ slug }) => slug === "humedal");
  assert.equal(humedal.district.value, "Guápiles");
  assert.deepEqual(humedal.coordinates.value, { lat: 10.2153, lng: -83.7871 });
  assert.equal(humedal.contacts.find(({ channel }) => channel === "whatsapp").claim.value, "+506 0210-0099");
  assert.deepEqual([humedal.address.source.kind, humedal.address.source.validUntil], ["organizacion", "2027-12-03"]);
  assert.equal(humedal.location.source.kind, "llamada", "una dirección nueva no cambia la procedencia de provincia y cantón");
  assert.equal(humedal.contacts.filter(({ channel }) => channel === "email").length, 2, "un correo nuevo no borra el anterior");

  const [faro] = perfil("clinica-faro").branches;
  assert.deepEqual(faro.calendar.map(({ value, source }) => [value.kind, value.from, value.to, value.hours, source.validUntil]).sort(), [
    ["closure", "2026-12-24", "2027-01-02", null, "2027-01-02"], ["special-hours", "2026-12-23", "2026-12-23", "08:00–12:00", "2026-12-23"],
  ]);
  assert.equal(hoursState(faro, at("2026-12-28T16:00:00Z")), "closure");
  assert.deepEqual(faro.contacts.map(({ channel, claim }) => [channel, claim.state]), [["email", "outdated"], ["phone", "confirmed"]]);
});

test("el catálogo lee del contrato lo que el adaptador proyecta y no vuelve a proponerlo", () => {
  const aceptables = aceptar(({ tipo, campo, propuesto }) => campo && tipo !== "contradiccion" && propuesto?.estado === "confirmed");
  assert.ok(aceptables.length >= 15);
  const { proyeccion } = motor({ decisiones: aceptables });
  assert.equal(proyeccion.aplicadas.length, aceptables.length);
  const cambiados = new Map(proyeccion.perfiles.map((p) => [p.id, p]));
  const siguiente = motor({ perfiles: profiles.map((p) => cambiados.get(p.id) ?? p) });
  const repetidas = siguiente.propuestas.map(({ id }) => id).filter((id) => aceptables.some(({ propuesta }) => propuesta === id));
  assert.deepEqual(repetidas, []);
});

test("un dato confirmado cita una fuente capaz de confirmarlo aunque otra más reciente lo repita", () => {
  const procedencia = [["llamada", "2026-12-01"], ["facebook", "2026-12-09"]].map(([tipoFuente, fecha]) =>
    ({ observacion: `obs:${tipoFuente}`, tipoFuente, observadoEn: fecha, adquiridoEn: "2026-12-10" }));
  const propuesta = { id: "x", tipo: "actualizacion-contacto", entidad: "suc:consulta-jade/brisa", campo: "contacto.whatsapp", opciones: [], procedencia,
    propuesto: { estado: "confirmed", valor: "+506 0299-0001" } };
  const { perfiles } = proyectar(profiles, { aceptadas: [{ propuesta, opcion: null, nota: "" }] }, politica);
  assert.equal(perfiles[0].branches[0].contacts.at(-1).claim.source.kind, "llamada");
});
