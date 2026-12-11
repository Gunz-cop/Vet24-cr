// Registro de extractores. Una fuente nueva solo añade un Extractor aquí; el motor no cambia.
import type { Extractor, TipoFuente } from "../contratos.ts";
import { extractorDirectorio, extractorGoogleBusiness, extractorLlamada, extractorOrganizacion } from "./fuentes-estructuradas.ts";
import { extractorComunicado, extractorFacebook, extractorInstagram, extractorReporteUsuario } from "./fuentes-texto.ts";
import { extractorSitioWeb } from "./sitio-web.ts";

export const extractores: Readonly<Record<TipoFuente, Extractor>> = {
  "sitio-web": extractorSitioWeb,
  directorio: extractorDirectorio,
  "google-business": extractorGoogleBusiness,
  facebook: extractorFacebook,
  instagram: extractorInstagram,
  comunicado: extractorComunicado,
  llamada: extractorLlamada,
  organizacion: extractorOrganizacion,
  "reporte-usuario": extractorReporteUsuario,
};
