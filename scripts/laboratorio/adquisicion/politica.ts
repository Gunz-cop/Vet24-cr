// Política configurable: plazos de vigencia, capacidad de cada tipo de fuente y umbrales de identidad.
// Ninguna etapa declara plazos ni umbrales propios; todos salen de aquí.
import { readFileSync } from "node:fs";
import type { EstadoVigencia, Familia, TipoFuente } from "./contratos.ts";
import { tiposFuente } from "./contratos.ts";

export interface Politica {
  version: number;
  vigencia: Record<Familia, { vigenteDias: number; revisarDesdeDias: number }>;
  prioridad: {
    pesoFamilia: Record<Familia, number>;
    pesoEstado: Record<EstadoVigencia, number>;
    altaDesde: number;
    mediaDesde: number;
  };
  fuentes: Record<TipoFuente, { puedeConfirmar: boolean; puedeNegar: boolean; descripcion: string }>;
  confirmacion: { origenesParaPrioridadAlta: number };
  identidad: { umbralNombreSimilar: number; palabrasGenericas: string[]; dominiosCompartidos: string[] };
}

const familias: readonly Familia[] = ["identidad", "ubicacion", "contacto", "horario", "disponibilidad", "servicio"];
export const rutaPoliticaPredeterminada = new URL("./politica.json", import.meta.url);

function fallo(detalle: string): never {
  throw new Error(`Política inválida: ${detalle}`);
}

export function validarPolitica(entrada: unknown): Politica {
  const p = entrada as Politica;
  if (!p || typeof p !== "object" || p.version !== 1) fallo("versión no admitida");
  for (const f of familias) {
    const v = p.vigencia?.[f];
    if (!v || !(v.vigenteDias > 0) || !(v.revisarDesdeDias > 0) || v.revisarDesdeDias > v.vigenteDias) {
      fallo(`vigencia de ${f}: revisarDesdeDias debe ser positivo y no superar vigenteDias`);
    }
    if (typeof p.prioridad?.pesoFamilia?.[f] !== "number") fallo(`peso de ${f}`);
  }
  for (const t of tiposFuente) {
    const f = p.fuentes?.[t];
    if (!f || typeof f.puedeConfirmar !== "boolean" || typeof f.puedeNegar !== "boolean") fallo(`fuente ${t}`);
  }
  const u = p.identidad?.umbralNombreSimilar;
  if (!(u > 0 && u <= 1)) fallo("umbralNombreSimilar fuera de (0, 1]");
  if (!Array.isArray(p.identidad.palabrasGenericas) || !Array.isArray(p.identidad.dominiosCompartidos)) fallo("identidad");
  if (!(p.prioridad.altaDesde > p.prioridad.mediaDesde)) fallo("altaDesde debe superar mediaDesde");
  return p;
}

export function cargarPolitica(ruta: string | URL = rutaPoliticaPredeterminada): Politica {
  return validarPolitica(JSON.parse(readFileSync(ruta, "utf8")));
}
