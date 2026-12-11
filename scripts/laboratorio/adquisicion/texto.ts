import { createHash } from "node:crypto";

/** Minúsculas, sin tildes ni signos y con espacios simples. */
export function plano(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9@/:+.,;\-\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function sha256(texto: string): string {
  return createHash("sha256").update(texto).digest("hex");
}

export const corto = (texto: string, n = 10) => sha256(texto).slice(0, n);

/** JSON con claves ordenadas: la misma entrada produce los mismos bytes. */
export function jsonEstable(valor: unknown, sangria = 2): string {
  const ordenar = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(ordenar);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, ordenar((v as Record<string, unknown>)[k])]));
    }
    return v;
  };
  return JSON.stringify(ordenar(valor), null, sangria);
}

export const porTexto = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function diasEntre(desde: string, hasta: string): number {
  return Math.floor((Date.parse(`${hasta.slice(0, 10)}T00:00:00Z`) - Date.parse(`${desde.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

/** Distancia de edición acotada (Levenshtein) para variantes como «Helio»/«Helios». */
export function distancia(a: string, b: string): number {
  if (a === b) return 0;
  const fila = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previo = fila[0];
    fila[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const actual = fila[j];
      fila[j] = Math.min(fila[j] + 1, fila[j - 1] + 1, previo + (a[i - 1] === b[j - 1] ? 0 : 1));
      previo = actual;
    }
  }
  return fila[b.length];
}

/** Divide un texto libre en oraciones conservando el fragmento original como evidencia. */
export function oraciones(texto: string): string[] {
  return texto.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¡¿«"])|\n+/).map((s) => s.trim()).filter(Boolean);
}

const meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];
export function mes(nombre: string): number | null {
  const n = plano(nombre).replace("septiembre", "setiembre");
  const i = meses.indexOf(n);
  return i < 0 ? null : i + 1;
}
export const fechaIso = (anio: number, m: number, d: number) =>
  `${anio}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
