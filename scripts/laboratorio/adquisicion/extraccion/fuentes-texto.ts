// Fuentes de texto: Facebook, Instagram, comunicados y reportes de usuarios.
// Todo lo que sale de aquí pasa por las reglas de texto libre y conserva la publicación como evidencia.
import type { Documento, Extractor, RegistroExtraido, TipoFuente } from "../contratos.ts";
import { Recolector, json } from "./comun.ts";
import { reglasTexto, sucursalesAnunciadas } from "./texto-libre.ts";

interface Publicacion { fecha: string; texto: string; sucursal?: string }
interface PerfilSocial {
  nombre: string; usuario: string; telefono?: string; web?: string;
  /** Facebook: «informacion»; Instagram: «biografia». */
  informacion?: string; biografia?: string; enlace?: string;
}

function social(tipo: Extract<TipoFuente, "facebook" | "instagram">): Extractor {
  return {
    tipo,
    version: `${tipo}@1`,
    extraer({ contenido, fuente }: Documento): RegistroExtraido[] {
      const datos = json<{ pagina?: PerfilSocial; perfil?: PerfilSocial; publicaciones: Publicacion[] }>(contenido, fuente.id);
      const p = datos.pagina ?? datos.perfil;
      if (!p) throw new Error(`${fuente.id}: falta la página o el perfil`);
      const r = new Recolector(tipo, fuente.observadoEn);
      const campoRed = tipo === "facebook" ? "contacto.facebook" : "contacto.instagram";
      r.valor(campoRed, `https://www.${tipo}.com/${p.usuario}`, `cuenta @${p.usuario}`, "cuenta")
        .valor("contacto.telefono", p.telefono, `teléfono del perfil: ${p.telefono}`, "perfil.telefono")
        .valor("contacto.web", p.web ?? p.enlace, `enlace del perfil: ${p.web ?? p.enlace}`, "perfil.web");
      const descripcion = p.informacion ?? p.biografia;
      const registros: RegistroExtraido[] = [{
        ref: "perfil", organizacion: p.nombre, observadoEn: fuente.observadoEn,
        campos: [...r.campos, ...(descripcion ? reglasTexto(descripcion, { regla: `${tipo}.perfil`, observadoEn: fuente.observadoEn }) : [])],
      }];
      datos.publicaciones.forEach((pub, i) => {
        const anuncios = sucursalesAnunciadas(pub.texto);
        const campos = reglasTexto(pub.texto, { regla: `${tipo}.publicacion`, observadoEn: pub.fecha });
        if (campos.length) registros.push({ ref: `publicacion-${i}`, organizacion: p.nombre, sucursal: pub.sucursal, observadoEn: pub.fecha, campos });
        anuncios.forEach((a, j) => {
          const s = new Recolector(`${tipo}.anuncio`, pub.fecha)
            .valor("ubicacion.provincia", a.provincia, a.evidencia, "provincia")
            .valor("ubicacion.canton", a.canton, a.evidencia, "canton");
          registros.push({ ref: `publicacion-${i}-anuncio-${j}`, organizacion: p.nombre, sucursal: a.canton, observadoEn: pub.fecha, campos: s.campos });
        });
      });
      return registros;
    },
  };
}

export const extractorFacebook = social("facebook");
export const extractorInstagram = social("instagram");

// ── Comunicado: cabecera «Clave: valor», línea en blanco y cuerpo ─────────────

export const extractorComunicado: Extractor = {
  tipo: "comunicado",
  version: "comunicado@1",
  extraer({ contenido, fuente }: Documento): RegistroExtraido[] {
    const [cabecera, ...cuerpo] = contenido.split(/\n\s*\n/);
    const meta = Object.fromEntries(cabecera.split("\n").map((l) => l.split(/:\s*/, 2)).filter((p) => p.length === 2)
      .map(([k, v]) => [k.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""), v.trim()]));
    if (!meta.organizacion) throw new Error(`${fuente.id}: el comunicado no declara organización`);
    const fecha = meta.fecha ?? fuente.observadoEn;
    return [{
      ref: "comunicado", organizacion: meta.organizacion, sucursal: meta.sucursal, observadoEn: fecha,
      campos: reglasTexto(cuerpo.join("\n"), { regla: "comunicado", observadoEn: fecha }),
    }];
  },
};

// ── Reportes de usuarios: sin datos personales; nunca confirman ni niegan ────

interface Reporte { fecha: string; organizacion: string; sucursal?: string; provincia?: string; canton?: string; texto: string }

export const extractorReporteUsuario: Extractor = {
  tipo: "reporte-usuario",
  version: "reporte-usuario@1",
  extraer({ contenido, fuente }: Documento): RegistroExtraido[] {
    const { reportes } = json<{ reportes: Reporte[] }>(contenido, fuente.id);
    return reportes.map((x, i) => {
      const r = new Recolector("reporte-usuario.formulario", x.fecha)
        .valor("ubicacion.provincia", x.provincia, `provincia indicada: ${x.provincia}`, "provincia")
        .valor("ubicacion.canton", x.canton, `cantón indicado: ${x.canton}`, "canton");
      return {
        ref: `reporte-${i}`, organizacion: x.organizacion, sucursal: x.sucursal, observadoEn: x.fecha,
        campos: [...r.campos, ...reglasTexto(x.texto, { regla: "reporte-usuario", observadoEn: x.fecha })],
      };
    });
  },
};
