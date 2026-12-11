// Contraste de observaciones por entidad y campo.
//  - Independencia: una copia declarada o un texto idéntico en otra fuente comparte origen.
//  - Una fuente se actualiza a sí misma: de un mismo origen solo cuenta su observación más reciente.
//  - Entre fuentes distintas no gana la más reciente: dos valores incompatibles son una contradicción.
//  - Las menciones ambiguas se conservan, pero no contradicen ni confirman.
import type { Campo, CampoConsolidado, Observacion, Semana, ValorCatalogo, ValorConsolidado } from "./contratos.ts";
import { camposMultiples } from "./contratos.ts";
import type { Politica } from "./politica.ts";
import { plano, porTexto } from "./texto.ts";

export interface ObservacionAsignada extends Observacion { entidad: string }

/** Agrupa orígenes que publican el mismo texto para el mismo campo: no son independientes. */
export function origenesEfectivos(observaciones: readonly Observacion[]): Map<string, string> {
  const padre = new Map<string, string>();
  const raiz = (x: string): string => (padre.get(x) ?? x) === x ? x : raiz(padre.get(x)!);
  const unir = (a: string, b: string) => {
    const [x, y] = [raiz(a), raiz(b)].sort(porTexto);
    if (x !== y) padre.set(y, x);
  };
  const porHuella = new Map<string, string>();
  for (const o of [...observaciones].sort((a, b) => porTexto(a.id, b.id))) {
    padre.set(o.origen, padre.get(o.origen) ?? o.origen);
    const huella = `${o.campo}|${o.clave}|${plano(o.evidencia)}`;
    const previo = porHuella.get(huella);
    if (previo) unir(previo, o.origen);
    else porHuella.set(huella, o.origen);
  }
  return new Map(observaciones.map((o) => [o.id, raiz(o.origen)]));
}

/** Dos semanas son compatibles si coinciden en cada día que ambas conocen. */
export function semanasCompatibles(a: Semana, b: Semana): boolean {
  return a.every((dia, i) => dia === "Por confirmar" || b[i] === "Por confirmar" || dia === b[i]);
}

const tokens = (clave: string) => clave.split(/[\s,.;()-]+/).filter(Boolean);

/** Valores equivalentes: misma clave, semanas compatibles o una dirección contenida en la otra. */
export function compatibles(campo: Campo, a: { clave: string; valor: unknown }, b: { clave: string; valor: unknown }): boolean {
  if (a.clave === b.clave) return true;
  if (campo === "operacion.horario" && Array.isArray(a.valor) && Array.isArray(b.valor)) {
    return semanasCompatibles(a.valor as unknown as Semana, b.valor as unknown as Semana);
  }
  if (campo === "ubicacion.direccion") {
    const x = new Set(tokens(a.clave)), y = new Set(tokens(b.clave));
    return [...x].every((t) => y.has(t)) || [...y].every((t) => x.has(t));
  }
  return false;
}

export interface ResultadoContraste { campos: CampoConsolidado[]; reemplazadas: { observacion: string; por: string }[] }

export function contrastar(
  observaciones: readonly ObservacionAsignada[],
  catalogo: (entidad: string, campo: Campo) => ValorCatalogo | null,
  politica: Politica,
): ResultadoContraste {
  const origen = origenesEfectivos(observaciones);
  const grupos = new Map<string, ObservacionAsignada[]>();
  for (const o of observaciones) {
    const k = `${o.entidad}\u0000${o.campo}`;
    grupos.set(k, [...(grupos.get(k) ?? []), o]);
  }
  const reemplazadas: ResultadoContraste["reemplazadas"] = [];
  const campos: CampoConsolidado[] = [];

  for (const k of [...grupos.keys()].sort(porTexto)) {
    let lista = grupos.get(k)!;
    const { entidad, campo } = lista[0];
    const multiple = camposMultiples.includes(campo);
    if (!multiple) {
      // Dentro de un mismo origen, la observación más reciente sustituye a las anteriores.
      // Las copias que repiten el valor vigente se conservan como procedencia del mismo origen.
      const ultima = new Map<string, ObservacionAsignada>();
      for (const o of lista) {
        const g = origen.get(o.id)!;
        if (!ultima.has(g) || o.observadoEn > ultima.get(g)!.observadoEn) ultima.set(g, o);
      }
      const vigentes = lista.filter((o) => {
        const u = ultima.get(origen.get(o.id)!)!;
        return o.observadoEn === u.observadoEn || o.clave === u.clave;
      });
      for (const o of lista) {
        if (vigentes.includes(o)) continue;
        const por = vigentes.find((v) => origen.get(v.id) === origen.get(o.id))!;
        reemplazadas.push({ observacion: o.id, por: por.id });
      }
      lista = vigentes;
    }

    const porClave = new Map<string, ObservacionAsignada[]>();
    for (const o of lista) porClave.set(o.clave, [...(porClave.get(o.clave) ?? []), o]);
    const valores: ValorConsolidado[] = [...porClave.entries()].map(([clave, obs]) => {
      obs.sort((a, b) => porTexto(a.observadoEn, b.observadoEn) || porTexto(a.id, b.id));
      const afirmacion: ValorConsolidado["afirmacion"] = obs.some((o) => o.afirmacion === "afirma") ? "afirma" : obs.some((o) => o.afirmacion === "niega") ? "niega" : "menciona";
      const capaces = obs.filter((o) => (o.afirmacion === "afirma" && politica.fuentes[o.tipoFuente].puedeConfirmar)
        || (o.afirmacion === "niega" && politica.fuentes[o.tipoFuente].puedeNegar));
      return {
        clave, valor: obs.at(-1)!.valor, afirmacion,
        observaciones: obs.map((o) => o.id),
        origenes: new Set(obs.map((o) => origen.get(o.id))).size,
        confirmable: capaces.length > 0,
        ultimaObservacion: obs.at(-1)!.observadoEn,
        ultimaConfirmacion: capaces.length ? capaces.map((o) => o.observadoEn).sort(porTexto).at(-1)! : null,
      };
    }).sort((a, b) => porTexto(a.clave, b.clave));

    const firmes = valores.filter((v) => v.afirmacion !== "menciona");
    const contradiccion = !multiple && firmes.some((a, i) => firmes.slice(i + 1).some((b) => !compatibles(campo, a, b)));
    campos.push({ entidad, campo, valores, contradiccion, catalogo: catalogo(entidad, campo) });
  }
  return { campos, reemplazadas: reemplazadas.sort((a, b) => porTexto(a.observacion, b.observacion)) };
}
