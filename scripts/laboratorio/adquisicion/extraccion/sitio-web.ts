// Sitio web oficial. Prioriza JSON-LD de schema.org; sin JSON-LD usa marcas HTML explícitas
// (<h1>, <address>, enlaces tel:/mailto: y redes) y las reglas de texto libre sobre el texto visible.
// La provincia y el cantón solo se toman de campos declarados; nunca se deducen de la dirección.
import type { Documento, Extractor, RegistroExtraido } from "../contratos.ts";
import { Recolector } from "./comun.ts";
import { reglasTexto } from "./texto-libre.ts";

const entidades: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
export function decodificar(texto: string): string {
  return texto.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (todo, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return entidades[e.toLowerCase()] ?? todo;
  });
}
const sinEtiquetas = (html: string) => decodificar(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
  .replace(/<br\s*\/?>|<\/(p|li|h\d|div|section|address)>/gi, "\n").replace(/<[^>]+>/g, " "))
  .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");

type Nodo = Record<string, unknown>;
const tiposNegocio = /VeterinaryCare|LocalBusiness|MedicalBusiness|Organization|AnimalShelter/;

function nodosJsonLd(html: string): Nodo[] {
  const nodos: Nodo[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const dato = JSON.parse(m[1]);
      for (const n of [dato].flat().flatMap((d: Nodo) => (Array.isArray(d?.["@graph"]) ? d["@graph"] as Nodo[] : [d]))) {
        if (tiposNegocio.test(String(n?.["@type"] ?? ""))) nodos.push(n);
      }
    } catch {
      // Un bloque inválido se ignora; el resto del documento sigue siendo utilizable.
    }
  }
  return nodos;
}

function camposNodo(r: Recolector, n: Nodo, nivel: "organizacion" | "sucursal") {
  const ev = (k: string) => `JSON-LD ${k}: ${typeof n[k] === "object" ? JSON.stringify(n[k]) : String(n[k])}`;
  r.valor("contacto.telefono", n.telephone, ev("telephone"), "jsonld.telephone");
  r.valor("contacto.correo", n.email, ev("email"), "jsonld.email");
  if (nivel === "organizacion") {
    r.valor("contacto.web", n.url, ev("url"), "jsonld.url");
    for (const alias of [n.alternateName].flat()) r.valor("organizacion.alias", alias, ev("alternateName"), "jsonld.alternateName");
    for (const enlace of [n.sameAs].flat().map(String)) {
      if (/facebook\.com/i.test(enlace)) r.valor("contacto.facebook", enlace, `JSON-LD sameAs: ${enlace}`, "jsonld.sameAs");
      if (/instagram\.com/i.test(enlace)) r.valor("contacto.instagram", enlace, `JSON-LD sameAs: ${enlace}`, "jsonld.sameAs");
    }
  }
  const a = n.address as Nodo | undefined;
  if (a) {
    r.valor("ubicacion.provincia", a.addressRegion, `address.addressRegion: ${a.addressRegion}`, "jsonld.addressRegion");
    r.valor("ubicacion.canton", a.addressLocality, `address.addressLocality: ${a.addressLocality}`, "jsonld.addressLocality");
    r.valor("ubicacion.direccion", a.streetAddress, `address.streetAddress: ${a.streetAddress}`, "jsonld.streetAddress");
  }
  const g = n.geo as Nodo | undefined;
  if (g) r.valor("ubicacion.coordenadas", { lat: g.latitude, lng: g.longitude }, ev("geo"), "jsonld.geo");
  if (n.openingHoursSpecification) {
    r.valor("operacion.horario", { esquema: n.openingHoursSpecification }, ev("openingHoursSpecification"), "jsonld.openingHours");
  }
  if (typeof n.description === "string") r.todos(reglasTexto(n.description, { regla: "sitio-web.jsonld.description" }));
}

export const extractorSitioWeb: Extractor = {
  tipo: "sitio-web",
  version: "sitio-web@1",
  extraer({ contenido, fuente }: Documento): RegistroExtraido[] {
    const nodos = nodosJsonLd(contenido);
    if (nodos.length) {
      return nodos.flatMap((n, i) => {
        const nombre = String(n.name ?? "");
        const org = new Recolector("sitio-web");
        camposNodo(org, n, "organizacion");
        const departamentos = (Array.isArray(n.department) ? n.department : []) as Nodo[];
        return [
          { ref: `jsonld-${i}`, organizacion: nombre, campos: org.campos },
          ...departamentos.map((d, j) => {
            const r = new Recolector("sitio-web");
            camposNodo(r, d, "sucursal");
            return { ref: `jsonld-${i}-sede-${j}`, organizacion: nombre, sucursal: String(d.name ?? ""), campos: r.campos };
          }),
        ];
      });
    }
    // Sin datos estructurados: solo marcas explícitas y texto visible.
    const nombre = decodificar(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(contenido)?.[1]?.replace(/<[^>]+>/g, "").trim()
      ?? /<title>([\s\S]*?)<\/title>/i.exec(contenido)?.[1]?.trim() ?? fuente.id);
    const r = new Recolector("sitio-web");
    for (const m of contenido.matchAll(/href=["']tel:([^"']+)["']/gi)) r.valor("contacto.telefono", m[1], `enlace tel:${m[1]}`, "html.tel");
    for (const m of contenido.matchAll(/href=["']mailto:([^"']+)["']/gi)) r.valor("contacto.correo", m[1], `enlace mailto:${m[1]}`, "html.mailto");
    for (const m of contenido.matchAll(/href=["'](https?:\/\/(?:www\.)?(facebook|instagram)\.com\/[^"']+)["']/gi)) {
      r.valor(m[2].toLowerCase() === "facebook" ? "contacto.facebook" : "contacto.instagram", m[1], `enlace ${m[1]}`, "html.red");
    }
    const direccion = /<address[^>]*>([\s\S]*?)<\/address>/i.exec(contenido)?.[1];
    if (direccion) r.valor("ubicacion.direccion", sinEtiquetas(direccion).replace(/\n/g, ", "), sinEtiquetas(direccion), "html.address");
    const cuerpo = /<main[^>]*>([\s\S]*?)<\/main>/i.exec(contenido)?.[1] ?? contenido;
    r.todos(reglasTexto(sinEtiquetas(cuerpo.replace(/<address[\s\S]*?<\/address>/gi, " ")), { regla: "sitio-web.html.texto" })
      .filter((c) => c.campo !== "contacto.telefono" && c.campo !== "contacto.correo"));
    return [{ ref: "html-0", organizacion: nombre, campos: r.campos }];
  },
};
