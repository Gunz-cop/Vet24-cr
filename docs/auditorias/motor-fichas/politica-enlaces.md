# Política de publicación de enlaces de clínicas (propuesta P1)

Decisión de producto del mantenedor, 2026-11-29: un enlace incorrecto o engañoso no se publica ni se muestra como texto copiable. Campo vacío hasta corrección. La clínica puede solicitar una corrección gratuita de su ficha; los servicios opcionales de diseño, mantenimiento o recuperación web se cotizan por separado. No condicionar publicación correcta a pago ni prometer posición patrocinada.

## Contrato compartido

`src/lib/clinic-link-review.ts` es un núcleo puro candidato, sin red ni escritura. El panel, agente y futuro runner deben usar la misma política antes de aceptar cambios de web/redes. No confiar en datos de revisión enviados por cliente: el backend debe recuperar revisión autorizada y vigente ligada a sede, campo y href exacto que se publicará. El valor histórico abreviado y la clave del acortador son aspectos separados. El modelo devuelve códigos estables, no URLs sospechosas ni contenido remoto. Un valor ausente se omite; no se representa como enlace ni texto engañoso. Un destino diferente exige revisión incluso si la redirección parece legítima. Un error temporal mantiene el caso en seguimiento y no demuestra cierre. Un retiro editorial registrado impide restauración automática; reabrir requiere decisión nueva explícita. Ningún resultado publica ni borra por sí solo.

| Resultado | UX propuesta |
| --- | --- |
| ready_for_editor | Revisión vigente y destino de la sede: permitir propuesta editorial, no publicar automáticamente |
| hold / redirect_review | El enlace cambia de destino. Revisar la nueva URL antes de aceptar. |
| hold / unrelated_content, expired_domain, wrong_branch | No publicar nuevo enlace; solicitar corrección. |
| hold / unavailable, ambiguous | No se pudo comprobar. Revisar de nuevo, sin declarar cierre. |
| propose_remove | Preparar PR editorial de retiro de enlace existente, sin tocar hechos operativos. |
| omit | Campo vacío, no mostrar botón ni texto de dominio dudoso. |

Caso inicial: #61 (Gocha), propuesta preventiva pendiente de comprobación final. El dominio anterior de Medical Care sigue fuera de la ficha. No tratar estas notas como ledger de retiro aprobado. La API admin actual y el sitio público aún no usan este módulo; la integración requiere revisar el escritor, los enlaces acortados, las representaciones UI y el protocolo de autorización. No abrir sockets desde el Worker administrativo ni aceptar grants construidos por el formulario. H-11, #46 y ejecución real siguen pendientes.

## Texto orientativo para comunicación

“Gracias por enviarnos su sitio web. Durante la revisión detectamos que el enlace conduce a contenido ajeno al establecimiento. Para evitar confundir a quienes buscan atención veterinaria, de momento no lo mostraremos. Cuando nos comparta una dirección correcta podremos revisarla nuevamente y actualizar su ficha. Si necesita ayuda con su sitio web, podemos conversar sobre un servicio independiente de soporte técnico.”
