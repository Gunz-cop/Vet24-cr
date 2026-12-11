import type { Afirmacion, Campo, CampoExtraido } from "../contratos.ts";
import { campos } from "../contratos.ts";

/** Construye campos solo para valores presentes: un dato ausente no genera observación. */
export class Recolector {
  readonly campos: CampoExtraido[] = [];
  private readonly prefijo: string;
  private readonly observadoEn?: string;
  constructor(prefijo: string, observadoEn?: string) {
    this.prefijo = prefijo;
    this.observadoEn = observadoEn;
  }
  valor(campo: Campo, valor: unknown, evidencia: string, regla: string, afirmacion: Afirmacion = "afirma") {
    if (valor === undefined || valor === null || valor === "") return this;
    this.campos.push({ campo, valor, afirmacion, evidencia, regla: `${this.prefijo}.${regla}`, observadoEn: this.observadoEn });
    return this;
  }
  /** true → afirma; false → negativa expresa; null/ausente → nada (desconocido). */
  booleano(campo: Campo, valor: unknown, evidencia: string, regla: string) {
    if (valor === true) this.campos.push({ campo, valor: null, afirmacion: "afirma", evidencia, regla: `${this.prefijo}.${regla}`, observadoEn: this.observadoEn });
    if (valor === false) this.campos.push({ campo, valor: null, afirmacion: "niega", evidencia, regla: `${this.prefijo}.${regla}`, observadoEn: this.observadoEn });
    return this;
  }
  todos(extra: CampoExtraido[]) {
    this.campos.push(...extra);
    return this;
  }
}

export const esCampo = (valor: unknown): valor is Campo => campos.includes(valor as Campo);

/** Claves de servicio usadas por formularios y llamadas, y su campo. */
export const servicioPorClave: Record<string, Campo> = {
  hospitalizacion: "servicio.hospitalizacion", cirugia: "servicio.cirugia", cuidadosIntensivos: "servicio.cuidadosIntensivos",
  exoticos: "servicio.exoticos", imagenes: "servicio.imagenes", laboratorio: "servicio.laboratorio",
};

export function json<T>(contenido: string, fuente: string): T {
  try {
    return JSON.parse(contenido) as T;
  } catch {
    throw new Error(`${fuente}: JSON inválido`);
  }
}
