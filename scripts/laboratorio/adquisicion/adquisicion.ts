// Adquisición: los proveedores entregan documentos; aquí se fijan su huella y su reutilización.
// LAB-06.0 solo tiene proveedores locales. No hay red, scraping ni cuentas externas.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { DescriptorFuente, Documento, ProveedorFuentes, RegistroExtraido, TipoFuente } from "./contratos.ts";
import { tiposFuente } from "./contratos.ts";
import { sha256 } from "./texto.ts";

export interface Manifiesto { version: 1; fechaReferencia: string; fuentes: DescriptorFuente[] }

const fecha = /^\d{4}-\d{2}-\d{2}$/;

/** Lee un manifiesto de fixtures. Rechaza rutas fuera del directorio y descriptores incompletos. */
export class ProveedorFixtures implements ProveedorFuentes {
  readonly nombre = "fixtures-locales";
  readonly manifiesto: Manifiesto;
  readonly raiz: string;

  constructor(rutaManifiesto: string) {
    this.raiz = dirname(resolve(rutaManifiesto));
    this.manifiesto = JSON.parse(readFileSync(rutaManifiesto, "utf8"));
    const ids = new Set<string>();
    for (const f of this.manifiesto.fuentes) {
      if (!f.id || ids.has(f.id)) throw new Error(`Fuente duplicada o sin id: ${f.id}`);
      ids.add(f.id);
      if (!tiposFuente.includes(f.tipo as TipoFuente)) throw new Error(`Tipo de fuente desconocido en ${f.id}: ${f.tipo}`);
      if (!fecha.test(f.adquiridoEn) || !fecha.test(f.observadoEn)) throw new Error(`Fechas inválidas en ${f.id}`);
      if (f.observadoEn > f.adquiridoEn) throw new Error(`${f.id}: la observación no puede ser posterior a la adquisición`);
      if (f.copiaDe && !this.manifiesto.fuentes.some((o) => o.id === f.copiaDe)) throw new Error(`${f.id}: copiaDe desconocida`);
      this.ruta(f);
    }
  }

  private ruta(fuente: DescriptorFuente): string {
    const ruta = resolve(this.raiz, fuente.archivo);
    if (!ruta.startsWith(this.raiz + sep)) throw new Error(`${fuente.id}: archivo fuera del directorio de fixtures`);
    return ruta;
  }

  listar(): readonly DescriptorFuente[] {
    return [...this.manifiesto.fuentes].sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  leer(fuente: DescriptorFuente): string {
    return readFileSync(this.ruta(fuente), "utf8").replace(/\r\n/g, "\n");
  }
}

export function adquirir(proveedores: readonly ProveedorFuentes[]): Documento[] {
  return proveedores.flatMap((p) => p.listar().map((fuente) => {
    const contenido = p.leer(fuente);
    return { fuente, contenido, hash: sha256(contenido) };
  }));
}

/** Instantáneas de extracción por huella de documento y versión del extractor. */
export interface AlmacenInstantaneas {
  obtener(hash: string, version: string): RegistroExtraido[] | null;
  guardar(hash: string, version: string, registros: RegistroExtraido[]): void;
}

export class AlmacenMemoria implements AlmacenInstantaneas {
  private readonly datos = new Map<string, RegistroExtraido[]>();
  obtener(hash: string, version: string) { return this.datos.get(`${version}:${hash}`) ?? null; }
  guardar(hash: string, version: string, registros: RegistroExtraido[]) { this.datos.set(`${version}:${hash}`, registros); }
}

/** Persiste en un directorio local para reutilizar adquisiciones entre ejecuciones por lotes. */
export class AlmacenDirectorio implements AlmacenInstantaneas {
  private readonly directorio: string;
  constructor(directorio: string) {
    this.directorio = directorio;
    mkdirSync(directorio, { recursive: true });
  }
  private archivo(hash: string, version: string) { return join(this.directorio, `${version.replace(/[^a-z0-9.-]/gi, "_")}-${hash}.json`); }
  obtener(hash: string, version: string) {
    const archivo = this.archivo(hash, version);
    return existsSync(archivo) ? JSON.parse(readFileSync(archivo, "utf8")) as RegistroExtraido[] : null;
  }
  guardar(hash: string, version: string, registros: RegistroExtraido[]) {
    writeFileSync(this.archivo(hash, version), JSON.stringify(registros));
  }
}
