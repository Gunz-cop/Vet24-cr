// LAB-06.0 · Pruebas funcionales del motor experimental de adquisición y normalización.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { toDirectoryEntries } from "../../src/laboratorio/directorio/catalog.ts";
import { getExperimentalProfiles } from "../../src/laboratorio/directorio/provider.ts";
import { displayMode, hoursState } from "../../src/laboratorio/fichas/schedule.ts";
import { AlmacenMemoria, ProveedorFixtures } from "../../scripts/laboratorio/adquisicion/adquisicion.ts";
import { CatalogoExperimental, construirCatalogo } from "../../scripts/laboratorio/adquisicion/catalogo.ts";
import { demostracion } from "../../scripts/laboratorio/adquisicion/cli.ts";
import { contrastar } from "../../scripts/laboratorio/adquisicion/contraste.ts";
import { tiposPropuesta } from "../../scripts/laboratorio/adquisicion/contratos.ts";
import { reglasTexto } from "../../scripts/laboratorio/adquisicion/extraccion/texto-libre.ts";
import { normalizarCanton } from "../../scripts/laboratorio/adquisicion/geografia.ts";
import { identificar, similitudNombres } from "../../scripts/laboratorio/adquisicion/identidad.ts";
import { ejecutar } from "../../scripts/laboratorio/adquisicion/motor.ts";
import {
  normalizarCorreo, normalizarRed, normalizarTelefono, normalizarUrl, semanaDesdeMapa, semanaDesdeSchemaOrg, semanaDesdeTexto,
} from "../../scripts/laboratorio/adquisicion/normalizacion.ts";
import { cargarPolitica, validarPolitica } from "../../scripts/laboratorio/adquisicion/politica.ts";
import { sha256 } from "../../scripts/laboratorio/adquisicion/texto.ts";

const raiz = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = join(raiz, "scripts/laboratorio/adquisicion/fixtures");
const ejemplo = join(raiz, "docs/laboratorio/lab-06-0/ejemplo");
const politica = cargarPolitica();
const { resultado, json, texto } = demostracion();
const propuestas = resultado.propuestas;
const buscar = (tipo, entidad, campo) => propuestas.filter((p) => p.tipo === tipo && p.entidad === entidad && (campo === undefined || p.campo === campo));
const unica = (...a) => {
  const lista = buscar(...a);
  assert.equal(lista.length, 1, `Se esperaba una propuesta ${a.join(" ")}; hay ${lista.length}`);
  return lista[0];
};
const deEntidad = (entidad, campo) => propuestas.filter((p) => p.entidad === entidad && p.campo === campo);

// ── Normalización ────────────────────────────────────────────────────────────

test("normaliza teléfonos, correos, URLs y cuentas sociales a una forma canónica", () => {
  for (const t of ["0201-0001", "+506 0201 0001", "(506) 0201-0001", "50602010001"]) assert.equal(normalizarTelefono(t), "+506 0201-0001");
  for (const t of ["1234", "2-0201-0001", "+1 555 0100 2000"]) assert.equal(normalizarTelefono(t), null);
  assert.equal(normalizarCorreo(" Sede@Cometa.Vet24-Demo.invalid "), "sede@cometa.vet24-demo.invalid");
  assert.equal(normalizarCorreo("sin-arroba"), null);
  assert.deepEqual(normalizarUrl("www.Albor.vet24-demo.invalid/"), { url: "https://albor.vet24-demo.invalid", dominio: "albor.vet24-demo.invalid" });
  assert.equal(normalizarUrl("javascript:alert(1)"), null);
  assert.equal(normalizarRed("instagram", "@Albor.Demo"), "instagram:albor.demo");
  assert.equal(normalizarRed("facebook", "https://www.facebook.com/cometa.demo/"), "facebook:cometa.demo");
});

test("normaliza cantones por provincia sin deducir ubicaciones", () => {
  assert.equal(normalizarCanton("BELEN", "Heredia"), "Belén");
  assert.equal(normalizarCanton("Coronado", "San José"), "Vázquez de Coronado");
  assert.equal(normalizarCanton("Belén", "Cartago"), null, "un cantón de otra provincia no se acepta");
  assert.equal(normalizarCanton("Cartago Centro", "Cartago"), null);
  const centella = resultado.normalizacion.incidencias.filter((i) => i.registro === "directorio-guia#entrada-8").map((i) => i.codigo);
  assert.deepEqual(centella.sort(), ["canton-desconocido", "telefono-invalido"]);
});

test("normaliza horarios reutilizando el parser del sitio; un día no declarado queda por confirmar", () => {
  assert.deepEqual(semanaDesdeTexto("Lunes a viernes 8:00 a.m. - 6:00 p.m., sábado 9:00 a.m. - 1:00 p.m., domingo cerrado"),
    ["08:00–18:00", "08:00–18:00", "08:00–18:00", "08:00–18:00", "08:00–18:00", "09:00–13:00", "Cerrado"]);
  assert.deepEqual(semanaDesdeTexto("24 horas"), Array(7).fill("24 horas"));
  assert.deepEqual(semanaDesdeMapa({ lunes: "08:00-17:00", sabado: "Cerrado" }),
    ["08:00–17:00", "Por confirmar", "Por confirmar", "Por confirmar", "Por confirmar", "Cerrado", "Por confirmar"]);
  assert.deepEqual(semanaDesdeSchemaOrg([
    { dayOfWeek: ["Monday", "https://schema.org/Tuesday"], opens: "09:00", closes: "17:00" },
    { dayOfWeek: "Sunday", opens: "00:00", closes: "00:00" },
  ]), ["09:00–17:00", "09:00–17:00", "Por confirmar", "Por confirmar", "Por confirmar", "Por confirmar", "Cerrado"]);
  assert.equal(semanaDesdeTexto("abierto según demanda"), null);
});

// ── Reglas de texto: disponibilidad, negativas y futuro ──────────────────────

test("una referencia a emergencias o a 24 horas nunca se convierte en atención 24/7 confirmada", () => {
  const campos = (t) => reglasTexto(t).map((c) => `${c.campo}:${c.afirmacion}`).sort();
  assert.deepEqual(campos("Emergencias 24 horas."), ["operacion.atencion24h:menciona", "operacion.emergencias:afirma"]);
  assert.deepEqual(campos("Atención 24 horas."), ["operacion.atencion24h:menciona"]);
  assert.deepEqual(campos("Emergencias 24/7: llámenos antes de venir."),
    ["operacion.atencion24h:menciona", "operacion.bajoLlamada:afirma", "operacion.emergencias:afirma"]);
  assert.deepEqual(campos("Hospital abierto las 24 horas todos los días."), ["operacion.atencion24h:afirma"]);
  assert.deepEqual(campos("En caso de emergencia, comuníquese."), ["operacion.emergencias:menciona"]);
});

test("distingue negativas expresas, servicios futuros y ausencia de información", () => {
  const campos = (t) => reglasTexto(t).map((c) => `${c.campo}:${c.afirmacion}`).sort();
  assert.deepEqual(campos("No contamos con hospitalización."), ["servicio.hospitalizacion:niega"]);
  assert.deepEqual(campos("Próximamente: servicio de ultrasonido."), ["servicio.imagenes:menciona"]);
  assert.deepEqual(campos("Contamos con cirugía y rayos X."), ["servicio.cirugia:afirma", "servicio.imagenes:afirma"]);
  assert.deepEqual(campos("Atendemos aves y reptiles con cita previa."), ["servicio.exoticos:afirma"]);
  assert.deepEqual(campos("Consulta general de lunes a viernes."), [], "la falta de mención no produce observaciones");
  const [cierre] = reglasTexto("La clínica permanecerá cerrada del 24 de diciembre al 2 de enero.", { observadoEn: "2026-12-04" });
  assert.deepEqual(cierre.valor, { desde: "2026-12-24", hasta: "2027-01-02", tipo: "cierre", detalle: cierre.evidencia });
});

// ── Adquisición y fuentes ────────────────────────────────────────────────────

test("adquiere los nueve tipos de fuente desde fixtures locales y rechaza rutas externas", () => {
  assert.equal(new Set(resultado.adquisicion.documentos.map((d) => d.tipo)).size, 9);
  for (const d of resultado.adquisicion.documentos) {
    assert.equal(d.hash, sha256(readFileSync(join(fixtures, d.archivo), "utf8").replace(/\r\n/g, "\n")));
  }
  const dir = mkdtempSync(join(tmpdir(), "lab06-"));
  try {
    const malo = join(dir, "manifiesto.json");
    const base = { id: "x", tipo: "directorio", proveedor: "p", archivo: "a.json", adquiridoEn: "2026-12-10", observadoEn: "2026-12-01" };
    const probar = (fuente, error) => {
      writeFileSync(malo, JSON.stringify({ version: 1, fechaReferencia: "2026-12-11", fuentes: [{ ...base, ...fuente }] }));
      assert.throws(() => new ProveedorFixtures(malo), error);
    };
    probar({ archivo: "../fuera.json" }, /fuera del directorio/);
    probar({ tipo: "scraper" }, /desconocido/);
    probar({ observadoEn: "2026-12-20" }, /posterior/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reutiliza extracciones previas por huella de documento", () => {
  const almacen = new AlmacenMemoria();
  const opciones = {
    proveedores: [new ProveedorFixtures(join(fixtures, "manifiesto.json"))],
    catalogo: CatalogoExperimental.desdeArchivo(getExperimentalProfiles(), join(fixtures, "catalogo/identificadores.json")),
    politica, fecha: "2026-12-11", almacen,
  };
  const primera = ejecutar(opciones);
  const segunda = ejecutar(opciones);
  assert.equal(primera.adquisicion.reutilizados, 0);
  assert.equal(segunda.adquisicion.reutilizados, 15);
  assert.deepEqual(segunda.propuestas, primera.propuestas);
});

test("una llamada «no sabe» y un campo nulo del formulario no generan observaciones", () => {
  const nube = resultado.observaciones.filter((o) => o.fuenteId === "llamadas-diciembre" && o.registroRef === "llamada-0").map((o) => o.campo);
  assert.deepEqual(nube.sort(), ["contacto.telefono", "operacion.emergencias"]);
  const humedal = resultado.observaciones.filter((o) => o.fuenteId === "organizacion-solsticio").map((o) => o.campo);
  assert.ok(!humedal.includes("servicio.imagenes"));
  const presencia = resultado.observaciones.find((o) => o.fuenteId === "organizacion-solsticio" && o.campo === "operacion.presenciaNocturna");
  assert.equal(presencia.afirmacion, "niega");
});

// ── Identificación ───────────────────────────────────────────────────────────

const vinculo = (registro) => resultado.identidad.vinculos.find((v) => v.registro === registro);

test("vincula variantes de nombre por identificador fuerte y relaciona cada sucursal de una cadena", () => {
  assert.deepEqual([vinculo("directorio-guia#entrada-0").sucursalId, vinculo("directorio-guia#entrada-0").confianza], ["suc:red-vet-cometa/llanura", "alta"]);
  assert.equal(vinculo("directorio-guia#entrada-1").sucursalId, "suc:hospital-nexo/central");
  assert.equal(vinculo("directorio-guia#entrada-2").sucursalId, "suc:hospital-nexo/central", "un listado duplicado apunta a la misma sede");
  assert.equal(vinculo("google-vega#perfil-0").sucursalId, "suc:red-vega/muelle");
  assert.equal(vinculo("google-vega#perfil-1").sucursalId, "suc:red-vega/bahia");
  assert.equal(vinculo("sitio-cometa#jsonld-0-sede-1").sucursalId, "suc:red-vet-cometa/estacion");
  assert.ok(unica("pendiente-confirmar", "org:red-vet-cometa", "organizacion.alias").opciones.some((o) => o.valor === "Cometa Vet"));
});

test("un nombre equivalente sin identificadores en conflicto vincula con confianza media y por cantón", () => {
  const v = vinculo("directorio-guia#entrada-6");
  assert.deepEqual([v.organizacionId, v.sucursalId, v.confianza], ["org:veterinaria-ventisca", "suc:veterinaria-ventisca/meseta", "media"]);
  assert.equal(vinculo("reportes-usuarios#reporte-0").sucursalId, "suc:guardia-orbita/norte");
});

test("diferencia organizaciones de nombre parecido y deja las dudas para revisión humana", () => {
  assert.ok(similitudNombres(["helio"], ["helios"]) >= politica.identidad.umbralNombreSimilar);
  const siquirres = resultado.identidad.candidatos.find((c) => c.id === "cand:org:helios@siquirres");
  assert.match(siquirres.similares[0].motivo, /organización distinta/);
  assert.ok(!resultado.identidad.coincidencias.some((c) => c.entidades.includes("cand:org:helios@siquirres")));
  const [coincidencia] = resultado.identidad.coincidencias;
  assert.deepEqual(coincidencia.entidades, ["cand:org:helios@santa-ana", "org:clinica-helio"]);
  assert.equal(propuestas.filter((p) => p.tipo === "posible-duplicidad").length, 1);
  assert.ok(!resultado.identidad.vinculos.some((v) => v.registro.startsWith("reportes-usuarios#reporte-1")), "no se fusiona");
});

test("agrupa registros de una organización nueva y detecta una sucursal nueva de una cadena", () => {
  const aurora = resultado.identidad.candidatos.find((c) => c.id === "cand:org:aurora@nicoya");
  assert.deepEqual(aurora.registros, ["directorio-guia#entrada-5", "directorio-portal#entrada-1", "reportes-usuarios#reporte-2"]);
  const esparza = unica("nueva-sucursal", "cand:suc:red-vet-cometa/esparza");
  assert.equal(esparza.detalle.organizacion, "org:red-vet-cometa");
  assert.equal(esparza.detalle.provincia, "Puntarenas");
  const centella = resultado.identidad.sinAsignar.find((s) => s.registro === "directorio-guia#entrada-8");
  assert.match(centella.motivo, /sin datos/);
});

test("señala duplicados dentro del catálogo sin fusionarlos", () => {
  const perfiles = getExperimentalProfiles().filter((p) => ["hospital-nexo", "clinica-cenit"].includes(p.slug));
  const orgs = construirCatalogo(perfiles, { verificadoEn: "2026-12-08", organizaciones: {
    "hospital-nexo": { sucursales: { central: { telefonos: ["0999-0001"] } } },
    "clinica-cenit": { sucursales: { viento: { telefonos: ["0999-0001"] } } },
  } });
  const r = identificar([], orgs, politica);
  assert.equal(r.coincidencias.length, 1);
  assert.match(r.coincidencias[0].motivos[0], /teléfono compartido/);
  assert.equal(orgs.length, 2);
});

// ── Contraste y contradicciones ──────────────────────────────────────────────

test("una contradicción entre fuentes no elige la más reciente ni modifica la ficha", () => {
  const p = unica("contradiccion", "suc:hospital-albor/cordillera", "operacion.horario");
  assert.equal(p.propuesto, null);
  assert.equal(p.opciones.length, 3);
  assert.deepEqual(p.procedencia.map((x) => x.tipoFuente), ["google-business", "sitio-web", "instagram"]);
  assert.equal(p.estado, "pendiente");
  assert.match(p.motivo, /No se elige la fuente más reciente/);
});

test("las copias de una fuente no cuentan como confirmaciones independientes", () => {
  const p = unica("contradiccion", "suc:veterinaria-opalo/playa", "servicio.hospitalizacion");
  assert.equal(p.opciones[0].origenes, 1);
  assert.equal(p.procedencia.length, 2);
  assert.equal(p.actual.estado, "not-offered");
  const textoCopiado = [
    { id: "a", fuenteId: "f1", tipoFuente: "directorio", campo: "servicio.cirugia", clave: "si", valor: true, afirmacion: "afirma", evidencia: "Cirugía.", origen: "f1", observadoEn: "2026-12-01", entidad: "e" },
    { id: "b", fuenteId: "f2", tipoFuente: "facebook", campo: "servicio.cirugia", clave: "si", valor: true, afirmacion: "afirma", evidencia: "CIRUGÍA.", origen: "f2", observadoEn: "2026-12-02", entidad: "e" },
  ];
  assert.equal(contrastar(textoCopiado, () => null, politica).campos[0].valores[0].origenes, 1, "texto idéntico = mismo origen");
});

test("una fuente se actualiza a sí misma; dos fuentes distintas se contradicen", () => {
  const obs = (id, origen, fecha, clave) => ({ id, fuenteId: origen, tipoFuente: "directorio", campo: "ubicacion.direccion", clave, valor: clave,
    afirmacion: "afirma", evidencia: `${clave} ${id}`, origen, observadoEn: fecha, entidad: "e" });
  const misma = contrastar([obs("a", "f1", "2026-10-01", "calle uno"), obs("b", "f1", "2026-12-01", "calle dos")], () => null, politica);
  assert.equal(misma.campos[0].contradiccion, false);
  assert.deepEqual(misma.reemplazadas, [{ observacion: "a", por: "b" }]);
  const distintas = contrastar([obs("a", "f1", "2026-10-01", "calle uno"), obs("b", "f2", "2026-12-01", "calle dos")], () => null, politica);
  assert.equal(distintas.campos[0].contradiccion, true);
  const contenida = contrastar([obs("a", "f1", "2026-10-01", "modulo llanura"), obs("b", "f2", "2026-12-01", "modulo llanura ubicacion ficticia")], () => null, politica);
  assert.equal(contenida.campos[0].contradiccion, false, "una dirección contenida en otra no es contradictoria");
});

// ── Desconocido y negativo ───────────────────────────────────────────────────

test("solo una fuente capaz de negar produce «No ofrecido»", () => {
  const nube = unica("actualizacion-servicio", "suc:consulta-nube/pacifico", "operacion.emergencias");
  assert.equal(nube.propuesto.estado, "not-offered");
  assert.equal(nube.procedencia[0].tipoFuente, "llamada");
  for (const p of propuestas.filter((x) => x.propuesto?.estado === "not-offered")) {
    assert.ok(p.procedencia.every((x) => politica.fuentes[x.tipoFuente].puedeNegar), p.id);
  }
  const orbita = unica("pendiente-confirmar", "suc:guardia-orbita/norte", "operacion.atencion24h");
  assert.equal(orbita.propuesto.estado, "unconfirmed");
  assert.match(orbita.motivo, /no se registra «No ofrecido»/);
});

test("ninguna propuesta confirma atención 24/7 a partir de referencias ambiguas", () => {
  for (const p of propuestas.filter((x) => x.campo === "operacion.atencion24h" || x.propuesto?.valor === "always")) {
    assert.notEqual(p.propuesto?.estado, "confirmed", p.id);
  }
  assert.equal(deEntidad("suc:guardia-orbita/norte", "operacion.modalidad").length, 0);
});

test("un servicio anunciado a futuro queda pendiente y un campo desconocido no se vuelve negativo", () => {
  const ultrasonido = unica("pendiente-confirmar", "suc:clinica-eclipse/puerto", "servicio.imagenes");
  assert.deepEqual(ultrasonido.propuesto, { estado: "unconfirmed", valor: null });
  assert.equal(deEntidad("suc:consulta-nube/pacifico", "servicio.hospitalizacion").length, 0);
});

// ── Vigencia ─────────────────────────────────────────────────────────────────

const vigencia = (fecha, p = politica) => ejecutar({
  proveedores: [new ProveedorFixtures(join(fixtures, "manifiesto.json"))],
  catalogo: CatalogoExperimental.desdeArchivo(getExperimentalProfiles(), join(fixtures, "catalogo/identificadores.json")),
  politica: p, fecha,
}).vigencia;
const elemento = (v, entidad, campo) => v.cola.find((x) => x.entidad === entidad && x.campo === campo)?.estado ?? "vigente";

test("clasifica vigencia por familia según la política y prioriza disponibilidad", () => {
  assert.deepEqual(resultado.vigencia.resumen, { vigente: 280, "proxima-revision": 0, desactualizada: 8, "sin-verificar": 72 });
  assert.equal(elemento(resultado.vigencia, "suc:clinica-faro/caribe", "operacion.horario"), "desactualizada");
  assert.equal(elemento(resultado.vigencia, "suc:veterinaria-trazo/rio", "operacion.horario"), "sin-verificar");
  const enero = vigencia("2027-01-15");
  assert.equal(elemento(enero, "suc:hospital-cobalto/central", "operacion.emergencias"), "proxima-revision");
  assert.equal(elemento(enero, "suc:hospital-cobalto/central", "operacion.horario"), "vigente");
  const febrero = vigencia("2027-02-01");
  assert.equal(elemento(febrero, "suc:hospital-cobalto/central", "operacion.emergencias"), "desactualizada");
  assert.equal(elemento(febrero, "suc:hospital-cobalto/central", "ubicacion.direccion"), "vigente");
  assert.ok(febrero.cola[0].puntuacion >= febrero.cola.at(-1).puntuacion);
});

test("una confirmación nueva renueva la vigencia y la política se configura sin tocar el código", () => {
  const estricta = structuredClone(politica);
  estricta.vigencia.horario = { vigenteDias: 2, revisarDesdeDias: 1 };
  const v = vigencia("2026-12-11", validarPolitica(estricta));
  assert.equal(elemento(v, "suc:hospital-cobalto/central", "operacion.horario"), "desactualizada");
  // El sitio de Cometa repite el horario 24 h de Llanura el 2026-12-01: es anterior a la ficha (2026-12-08), no la renueva.
  assert.equal(elemento(v, "suc:red-vet-cometa/llanura", "operacion.horario"), "desactualizada");
  assert.throws(() => validarPolitica({ ...politica, vigencia: { ...politica.vigencia, horario: { vigenteDias: 10, revisarDesdeDias: 20 } } }), /revisarDesdeDias/);
});

// ── Propuestas y trazabilidad ────────────────────────────────────────────────

test("genera los once tipos de propuesta, todos pendientes y explicados", () => {
  assert.deepEqual([...new Set(propuestas.map((p) => p.tipo))].sort(), [...tiposPropuesta].sort());
  assert.equal(new Set(propuestas.map((p) => p.id)).size, propuestas.length);
  for (const p of propuestas) {
    assert.equal(p.estado, "pendiente");
    assert.ok(p.motivo.length > 20, p.id);
    if (p.tipo !== "informacion-desactualizada") assert.ok(p.procedencia.length > 0, p.id);
  }
  const lumen = unica("actualizacion-horario", "suc:veterinaria-lumen/oeste", "operacion.horario");
  assert.equal(lumen.propuesto.valor[0], "08:00–20:00");
  assert.equal(lumen.actual.valor[0], "08:00–22:00");
  const excepcion = unica("actualizacion-horario", "suc:clinica-faro/caribe", "operacion.excepcion");
  assert.equal(excepcion.prioridad, "alta");
});

test("cada propuesta conserva la evidencia literal y el documento del que procede", () => {
  const observaciones = new Map(resultado.observaciones.map((o) => [o.id, o]));
  const documentos = new Map(resultado.adquisicion.documentos.map((d) => [d.hash, d]));
  for (const p of propuestas) {
    for (const x of p.procedencia) {
      const o = observaciones.get(x.observacion);
      assert.ok(o, `${p.id}: observación inexistente`);
      const d = documentos.get(x.documento);
      assert.equal(d.archivo, x.archivo);
      if (/publicacion|comunicado|description|html\.texto|reporte-usuario\.(?!formulario)|directorio\.descripcion/.test(x.regla)) {
        assert.ok(readFileSync(join(fixtures, d.archivo), "utf8").includes(x.evidencia), `${x.observacion}: evidencia no literal`);
      }
    }
  }
});

// ── Exportación, repetibilidad y presentación ────────────────────────────────

test("la exportación es reproducible, estable y coincide con el ejemplo publicado", () => {
  assert.equal(demostracion().json, json);
  assert.equal(json, readFileSync(join(ejemplo, "resultado.json"), "utf8"));
  assert.equal(texto, readFileSync(join(ejemplo, "resumen.txt"), "utf8"));
  assert.ok(!json.includes(raiz), "sin rutas absolutas");
  const exportado = JSON.parse(json);
  assert.deepEqual(Object.keys(exportado), [...Object.keys(exportado)].sort());
  assert.equal(exportado.meta.fecha, "2026-12-11");
});

test("la proyección respeta el contrato de presentación de LAB-05 y no altera el catálogo", () => {
  const antes = JSON.stringify(getExperimentalProfiles());
  const { perfiles, sinRepresentacion } = resultado.proyeccion;
  const fuentes = new Set(["Simulación de llamada", "Directorio ficticio", "Aviso ficticio de la sucursal"]);
  const entradas = toDirectoryEntries(perfiles);
  assert.ok(entradas.length >= perfiles.length);
  for (const p of perfiles) for (const b of p.branches) {
    displayMode(b);
    hoursState(b, new Date("2026-12-11T15:00:00Z"));
    for (const c of [b.location, b.availability, b.hours, b.contacts, ...Object.values(b.services)]) {
      if (c.state !== "unknown") assert.ok(fuentes.has(c.source.kind));
    }
  }
  const nube = perfiles.find((p) => p.slug === "consulta-nube").branches[0];
  assert.equal(nube.services.emergency.state, "not-offered");
  const faro = perfiles.find((p) => p.slug === "clinica-faro").branches[0];
  assert.deepEqual([faro.hours.state, faro.location.state], ["confirmed", "outdated"]);
  const cometa = perfiles.find((p) => p.slug === "red-vet-cometa");
  assert.equal(cometa.branches.at(-1).slug, "esparza");
  assert.equal(cometa.branches.at(-1).location.state, "unconfirmed");
  assert.ok(sinRepresentacion.some((x) => /fusiones no se automatizan/.test(x.motivo)));
  assert.ok(sinRepresentacion.some((x) => x.campo === "contacto.whatsapp"));
  assert.equal(JSON.stringify(getExperimentalProfiles()), antes);
  assert.equal(resultado.revision.errores.length, 0);
});

// ── Fronteras ────────────────────────────────────────────────────────────────

test("el motor no hace red, no entra en el Worker ni guarda datos personales en los reportes", () => {
  const dir = join(raiz, "scripts/laboratorio/adquisicion");
  const ts = readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith(".ts")).map((f) => readFileSync(join(dir, String(f)), "utf8"));
  assert.ok(ts.every((c) => !/\bfetch\(|node:https?|node:net|node:dns|child_process/.test(c)));
  const src = readdirSync(join(raiz, "src"), { recursive: true }).filter((f) => /\.(ts|astro|mjs)$/.test(String(f)));
  assert.ok(src.every((f) => !readFileSync(join(raiz, "src", String(f)), "utf8").includes("laboratorio/adquisicion")));
  const { reportes } = JSON.parse(readFileSync(join(fixtures, "fuentes/reportes-usuarios.json"), "utf8"));
  for (const r of reportes) assert.deepEqual(Object.keys(r).filter((k) => !["fecha", "organizacion", "sucursal", "provincia", "canton", "texto"].includes(k)), []);
});
