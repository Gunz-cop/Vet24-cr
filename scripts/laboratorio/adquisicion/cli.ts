// Demostración local de LAB-06.0.
//   node scripts/laboratorio/adquisicion/cli.ts [--fixtures DIR] [--fecha AAAA-MM-DD] [--salida DIR]
//        [--politica ARCHIVO] [--decisiones ARCHIVO | --sin-decisiones] [--cache DIR] [--silencio]
// Sin red ni credenciales: lee fixtures, escribe resultado.json y resumen.txt y muestra el resumen.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { getExperimentalProfiles } from "../../../src/laboratorio/directorio/provider.ts";
import { AlmacenDirectorio, ProveedorFixtures } from "./adquisicion.ts";
import { CatalogoExperimental } from "./catalogo.ts";
import type { Decision } from "./contratos.ts";
import { exportarJson, resumen } from "./exportacion.ts";
import { ejecutar } from "./motor.ts";
import { cargarPolitica, rutaPoliticaPredeterminada } from "./politica.ts";

export const fixturesPredeterminados = new URL("./fixtures/", import.meta.url);

export function demostracion(opciones: { fixtures?: string; fecha?: string; politica?: string; decisiones?: string | null; cache?: string } = {}) {
  const fixtures = opciones.fixtures ?? fileURLToPath(fixturesPredeterminados);
  const proveedor = new ProveedorFixtures(join(fixtures, "manifiesto.json"));
  const catalogo = CatalogoExperimental.desdeArchivo(getExperimentalProfiles(), join(fixtures, "catalogo", "identificadores.json"));
  const decisiones = opciones.decisiones === null ? undefined
    : JSON.parse(readFileSync(opciones.decisiones ?? join(fixtures, "decisiones.json"), "utf8")).decisiones as Decision[];
  const resultado = ejecutar({
    proveedores: [proveedor], catalogo, politica: cargarPolitica(opciones.politica ?? rutaPoliticaPredeterminada),
    fecha: opciones.fecha ?? proveedor.manifiesto.fechaReferencia,
    almacen: opciones.cache ? new AlmacenDirectorio(opciones.cache) : undefined, decisiones,
  });
  return { resultado, json: exportarJson(resultado), texto: resumen(resultado, catalogo.organizaciones()) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    fixtures: { type: "string" }, fecha: { type: "string" }, salida: { type: "string" }, politica: { type: "string" },
    decisiones: { type: "string" }, "sin-decisiones": { type: "boolean" }, cache: { type: "string" }, silencio: { type: "boolean" },
  } });
  const { json, texto } = demostracion({
    fixtures: values.fixtures && resolve(values.fixtures), fecha: values.fecha, politica: values.politica && resolve(values.politica),
    decisiones: values["sin-decisiones"] ? null : values.decisiones && resolve(values.decisiones), cache: values.cache && resolve(values.cache),
  });
  const salida = resolve(values.salida ?? "salida-lab-06");
  mkdirSync(salida, { recursive: true });
  writeFileSync(join(salida, "resultado.json"), json);
  writeFileSync(join(salida, "resumen.txt"), texto);
  if (!values.silencio) process.stdout.write(texto);
  process.stdout.write(`\nResultados en ${salida}\n`);
}
