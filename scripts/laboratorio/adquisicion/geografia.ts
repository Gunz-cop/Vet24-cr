// Provincias publicadas (reutilizadas del sitio) y cantones de Costa Rica para normalizar ubicaciones.
// No se deduce una provincia a partir de un cantón ni un cantón a partir de una dirección.
import { publishedProvinces } from "../../../src/lib/provinces.ts";
import { plano } from "./texto.ts";

export const cantones: Record<string, readonly string[]> = {
  "San José": ["San José", "Escazú", "Desamparados", "Puriscal", "Tarrazú", "Aserrí", "Mora", "Goicoechea",
    "Santa Ana", "Alajuelita", "Vázquez de Coronado", "Acosta", "Tibás", "Moravia", "Montes de Oca", "Turrubares",
    "Dota", "Curridabat", "Pérez Zeledón", "León Cortés Castro"],
  Alajuela: ["Alajuela", "San Ramón", "Grecia", "San Mateo", "Atenas", "Naranjo", "Palmares", "Poás", "Orotina",
    "San Carlos", "Zarcero", "Sarchí", "Upala", "Los Chiles", "Guatuso", "Río Cuarto"],
  Cartago: ["Cartago", "Paraíso", "La Unión", "Jiménez", "Turrialba", "Alvarado", "Oreamuno", "El Guarco"],
  Heredia: ["Heredia", "Barva", "Santo Domingo", "Santa Bárbara", "San Rafael", "San Isidro", "Belén", "Flores",
    "San Pablo", "Sarapiquí"],
  Guanacaste: ["Liberia", "Nicoya", "Santa Cruz", "Bagaces", "Carrillo", "Cañas", "Abangares", "Tilarán",
    "Nandayure", "La Cruz", "Hojancha"],
  Puntarenas: ["Puntarenas", "Esparza", "Buenos Aires", "Montes de Oro", "Osa", "Quepos", "Golfito", "Coto Brus",
    "Parrita", "Corredores", "Garabito", "Monteverde", "Puerto Jiménez"],
  Limón: ["Limón", "Pococí", "Siquirres", "Talamanca", "Matina", "Guácimo"],
};

const aliasCanton: Record<string, string> = {
  coronado: "Vázquez de Coronado", aguirre: "Quepos", "valverde vega": "Sarchí", "leon cortes": "León Cortés Castro",
};

export function normalizarProvincia(texto: string): string | null {
  const clave = plano(texto).replace(/^provincia de /, "");
  return publishedProvinces.find((p) => plano(p.nombre) === clave)?.nombre ?? null;
}

/** Devuelve el cantón canónico solo si pertenece a la provincia indicada. */
export function normalizarCanton(texto: string, provincia: string | null): string | null {
  const clave = plano(texto).replace(/^canton de /, "");
  const nombre = aliasCanton[clave] ?? Object.values(cantones).flat().find((c) => plano(c) === clave);
  if (!nombre) return null;
  if (provincia && !cantones[provincia]?.includes(nombre)) return null;
  return nombre;
}

export const totalCantones = Object.values(cantones).flat().length;
