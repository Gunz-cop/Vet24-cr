/** Published provinces: the only values a clinic `provincia` may take.
 * Dependency-free so scripts and tests can load it with plain Node. */
export const publishedProvinces = [
  { nombre: "San José", slug: "san-jose" },
  { nombre: "Heredia", slug: "heredia" },
  { nombre: "Alajuela", slug: "alajuela" },
  { nombre: "Cartago", slug: "cartago" },
  { nombre: "Guanacaste", slug: "guanacaste" },
  { nombre: "Puntarenas", slug: "puntarenas" },
  { nombre: "Limón", slug: "limon" }
] as const;

/** Exact match with a published province name. Nothing is guessed: a compound
 * ("Heredia / Alajuela"), a different case or accents, or any extra text is not
 * canonical, because assigning it to one province would be arbitrary. */
export function isCanonicalProvince(value: unknown): value is (typeof publishedProvinces)[number]["nombre"] {
  return typeof value === "string" && publishedProvinces.some((p) => p.nombre === value);
}
