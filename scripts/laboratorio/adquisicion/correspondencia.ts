// Correspondencia entre el contrato de presentación y los campos del motor, en ambos sentidos.
// Módulo sin dependencias de Node: el adaptador también puede ejecutarse en el navegador.
import type { AdditionalServiceKey, Attention, ContactChannel, Service } from "../../../src/laboratorio/fichas/model.ts";
import type { Campo } from "./contratos.ts";

export const campoServicio: Record<Service, Campo> = {
  emergency: "operacion.emergencias", nightStaff: "operacion.presenciaNocturna", hospitalization: "servicio.hospitalizacion",
  surgery: "servicio.cirugia", exotic: "servicio.exoticos", additional: "servicio.otros",
};
export const campoAdicional: Partial<Record<AdditionalServiceKey, Campo>> = {
  intensiveCare: "servicio.cuidadosIntensivos", imaging: "servicio.imagenes", laboratory: "servicio.laboratorio",
};
export const campoAtencion: Partial<Record<Attention, Campo>> = { inPerson24h: "operacion.atencion24h", onCall: "operacion.bajoLlamada" };
export const campoCanal: Record<ContactChannel, Campo> = {
  phone: "contacto.telefono", whatsapp: "contacto.whatsapp", email: "contacto.correo", website: "contacto.web",
  facebook: "contacto.facebook", instagram: "contacto.instagram", other: "contacto.otro",
};
