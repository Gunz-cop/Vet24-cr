// Fuentes con estructura propia: directorios comerciales, perfiles de empresa en mapas,
// confirmaciones telefónicas registradas e información suministrada por la organización.
// Las formas de los fixtures son propias de LAB-06.0; no reproducen ninguna API real.
import type { Documento, Extractor, RegistroExtraido } from "../contratos.ts";
import { Recolector, esCampo, json, servicioPorClave } from "./comun.ts";
import { reglasTexto } from "./texto-libre.ts";

interface Ubicacion { provincia?: string; canton?: string; distrito?: string; direccion?: string; linea?: string }

function ubicacion(r: Recolector, u: Ubicacion | undefined, regla: string) {
  if (!u) return;
  r.valor("ubicacion.provincia", u.provincia, `provincia: ${u.provincia}`, `${regla}.provincia`);
  r.valor("ubicacion.canton", u.canton, `cantón: ${u.canton}`, `${regla}.canton`);
  r.valor("ubicacion.distrito", u.distrito, `distrito: ${u.distrito}`, `${regla}.distrito`);
  const direccion = u.direccion ?? u.linea;
  r.valor("ubicacion.direccion", direccion, `dirección: ${direccion}`, `${regla}.direccion`);
}

// ── Directorio comercial ─────────────────────────────────────────────────────

interface EntradaDirectorio extends Ubicacion {
  nombre: string; sucursal?: string; telefono?: string; whatsapp?: string; correo?: string; web?: string;
  horario?: string; servicios?: string[]; descripcion?: string; actualizado?: string;
}

export const extractorDirectorio: Extractor = {
  tipo: "directorio",
  version: "directorio@1",
  extraer({ contenido, fuente }: Documento): RegistroExtraido[] {
    const { entradas } = json<{ entradas: EntradaDirectorio[] }>(contenido, fuente.id);
    return entradas.map((e, i) => {
      const r = new Recolector("directorio", e.actualizado);
      ubicacion(r, e, "directorio");
      r.valor("contacto.telefono", e.telefono, `teléfono: ${e.telefono}`, "telefono")
        .valor("contacto.whatsapp", e.whatsapp, `WhatsApp: ${e.whatsapp}`, "whatsapp")
        .valor("contacto.correo", e.correo, `correo: ${e.correo}`, "correo")
        .valor("contacto.web", e.web, `web: ${e.web}`, "web")
        .valor("operacion.horario", e.horario, `horario: ${e.horario}`, "horario");
      // Una categoría del directorio es una afirmación de la fuente, no una confirmación.
      if (e.servicios?.length) r.todos(reglasTexto(e.servicios.map((s) => `${s}.`).join(" "), { regla: "directorio.servicios", observadoEn: e.actualizado }));
      if (e.descripcion) r.todos(reglasTexto(e.descripcion, { regla: "directorio.descripcion", observadoEn: e.actualizado }));
      return { ref: `entrada-${i}`, organizacion: e.nombre, sucursal: e.sucursal, observadoEn: e.actualizado, campos: r.campos };
    });
  },
};

// ── Perfil de empresa (Google Business, forma ficticia) ──────────────────────

interface PerfilEmpresa {
  nombre: string; sucursal?: string; telefono?: string; sitioWeb?: string; direccion?: Ubicacion;
  coordenadas?: { lat: number; lng: number }; horario?: Record<string, string>;
  horarioEspecial?: { fecha: string; horario: string; motivo?: string }[]; descripcion?: string; actualizadoEn?: string;
}

export const extractorGoogleBusiness: Extractor = {
  tipo: "google-business",
  version: "google-business@1",
  extraer({ contenido, fuente }: Documento): RegistroExtraido[] {
    const { perfiles } = json<{ perfiles: PerfilEmpresa[] }>(contenido, fuente.id);
    return perfiles.map((p, i) => {
      const r = new Recolector("google-business", p.actualizadoEn);
      ubicacion(r, p.direccion, "google-business");
      r.valor("contacto.telefono", p.telefono, `teléfono: ${p.telefono}`, "telefono")
        .valor("contacto.web", p.sitioWeb, `sitio web: ${p.sitioWeb}`, "sitioWeb")
        .valor("ubicacion.coordenadas", p.coordenadas, `coordenadas: ${JSON.stringify(p.coordenadas)}`, "coordenadas")
        .valor("operacion.horario", p.horario, `horario: ${JSON.stringify(p.horario)}`, "horario");
      for (const h of p.horarioEspecial ?? []) {
        r.valor("operacion.horarioEspecial", { ...h, horario: h.horario.replace("-", "–") }, `horario especial ${h.fecha}: ${h.horario}`, "horarioEspecial");
      }
      if (p.descripcion) r.todos(reglasTexto(p.descripcion, { regla: "google-business.descripcion", observadoEn: p.actualizadoEn }));
      return { ref: `perfil-${i}`, organizacion: p.nombre, sucursal: p.sucursal, observadoEn: p.actualizadoEn, campos: r.campos };
    });
  },
};

// ── Confirmación telefónica registrada manualmente ───────────────────────────

interface Llamada {
  fecha: string; organizacion: string; sucursal?: string;
  respuestas: { campo: string; respuesta: "si" | "no" | "no-sabe"; valor?: unknown; nota?: string }[];
}

export const extractorLlamada: Extractor = {
  tipo: "llamada",
  version: "llamada@1",
  extraer({ contenido, fuente }: Documento): RegistroExtraido[] {
    const { llamadas } = json<{ llamadas: Llamada[] }>(contenido, fuente.id);
    return llamadas.map((l, i) => {
      const r = new Recolector("llamada", l.fecha);
      for (const [j, x] of l.respuestas.entries()) {
        if (!esCampo(x.campo)) throw new Error(`${fuente.id}: campo desconocido ${x.campo}`);
        // «No sabe» se conserva como desconocido: no produce observación.
        if (x.respuesta === "no-sabe") continue;
        const evidencia = `Llamada ${l.fecha}, pregunta ${j + 1} (${x.campo}): ${x.respuesta}${x.nota ? `. ${x.nota}` : ""}`;
        if (x.respuesta === "no") r.booleano(x.campo, false, evidencia, "respuesta");
        else if (x.valor === undefined) r.booleano(x.campo, true, evidencia, "respuesta");
        else r.valor(x.campo, x.valor, evidencia, "respuesta");
      }
      return { ref: `llamada-${i}`, organizacion: l.organizacion, sucursal: l.sucursal, observadoEn: l.fecha, campos: r.campos };
    });
  },
};

// ── Información suministrada por la organización ─────────────────────────────

interface SucursalDeclarada extends Ubicacion {
  nombre: string; coordenadas?: { lat: number; lng: number }; telefono?: string; whatsapp?: string; correo?: string;
  horario?: string | Record<string, string>; modalidad?: string; atencion24h?: boolean | null; bajoLlamada?: boolean | null;
  emergencias?: boolean | null; presenciaNocturna?: boolean | null; servicios?: Record<string, boolean | null>; otrosServicios?: string;
}
interface Declaracion { organizacion: string; enviadoEn: string; alias?: string[]; web?: string; facebook?: string; instagram?: string; sucursales: SucursalDeclarada[] }

export const extractorOrganizacion: Extractor = {
  tipo: "organizacion",
  version: "organizacion@1",
  extraer({ contenido, fuente }: Documento): RegistroExtraido[] {
    const d = json<Declaracion>(contenido, fuente.id);
    const org = new Recolector("organizacion", d.enviadoEn);
    for (const a of d.alias ?? []) org.valor("organizacion.alias", a, `alias declarado: ${a}`, "alias");
    org.valor("contacto.web", d.web, `web declarada: ${d.web}`, "web")
      .valor("contacto.facebook", d.facebook, `Facebook declarado: ${d.facebook}`, "facebook")
      .valor("contacto.instagram", d.instagram, `Instagram declarado: ${d.instagram}`, "instagram");
    return [
      { ref: "organizacion", organizacion: d.organizacion, observadoEn: d.enviadoEn, campos: org.campos },
      ...d.sucursales.map((s, i) => {
        const r = new Recolector("organizacion", d.enviadoEn);
        const ev = (k: string, v: unknown) => `Formulario de la organización, ${s.nombre}, ${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`;
        ubicacion(r, s, "organizacion");
        r.valor("ubicacion.coordenadas", s.coordenadas, ev("coordenadas", s.coordenadas), "coordenadas")
          .valor("contacto.telefono", s.telefono, ev("teléfono", s.telefono), "telefono")
          .valor("contacto.whatsapp", s.whatsapp, ev("WhatsApp", s.whatsapp), "whatsapp")
          .valor("contacto.correo", s.correo, ev("correo", s.correo), "correo")
          .valor("operacion.horario", s.horario, ev("horario", s.horario), "horario")
          .valor("operacion.modalidad", s.modalidad, ev("modalidad", s.modalidad), "modalidad")
          .valor("servicio.otros", s.otrosServicios, ev("otros servicios", s.otrosServicios), "otros");
        for (const k of ["atencion24h", "bajoLlamada", "emergencias", "presenciaNocturna"] as const) {
          r.booleano(`operacion.${k}`, s[k], ev(k, s[k]), k);
        }
        for (const [k, v] of Object.entries(s.servicios ?? {})) {
          const campo = servicioPorClave[k];
          if (!campo) throw new Error(`${fuente.id}: servicio desconocido ${k}`);
          r.booleano(campo, v, ev(`servicio ${k}`, v), "servicio");
        }
        return { ref: `sucursal-${i}`, organizacion: d.organizacion, sucursal: s.nombre, observadoEn: d.enviadoEn, campos: r.campos };
      }),
    ];
  },
};
