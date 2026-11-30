# Frontera de publicación privada/pública — H-11 (candidata)

## Riesgo y alcance

La cola legacy acepta cuerpo Markdown y evidence v1 proporcionados por cliente. El runner serializa ambos y crea blobs públicos antes de que una PR o CI puedan revisarlos. Validar esquema o detectar PII después del push no es una barrera de privacidad; un blob no referenciado tampoco es un espacio privado. No activar el flujo nuevo ni considerar H-11 cerrado.

## Primera unidad comprobable

`scripts/clinics/project-reviewed-link-patch.ts` es un proyector Node puro, no escritor. Solo admite tres campos (web/facebook/instagram) de una ficha existente y un snapshot enlazado a blob Git exacto; recibe patch ya revisado de un futuro servidor confiable, no el cuerpo HTTP. Rechaza extras, URL no admitida, campo ausente o complejo, errores no resueltos y cambios nulos. Sustituye únicamente tokens escalares existentes, compara lector estricto y lector Astro y conserva cuerpo, comentarios y resto de bytes. No genera sidecar, no modifica estado ni horarios, no lleva recibo/actor/evidencia a Git. No certifica que una URL pública no contenga PII semántica; eso requiere revisión privada. Los bytes anteriormente públicos tampoco se reauditan aquí. Aún no existe autorización de publicación para esa salida.

## Contrato objetivo de cola

1. El expediente restringido recibe candidatos, datos de contacto de informantes, evidencia bruta, observaciones y decisiones; conservar con acceso limitado y retención explícita. No incluirlos en logs, respuestas públicas, CI o Git.
2. Un revisor autorizado decide sobre valores exactos, sede, fuente, reutilización y vigencia; la autoridad proviene del backend. Un informe no autoriza el valor. Autorizar una URL no autoriza cuerpo, sidecar o datos de urgencias.
3. El proyector construye artefactos nuevos únicamente desde snapshot comprometido y selección aprobada; no copia objetos arbitrarios ni acepta evidencia del cliente. Primera fase solo enlaces existentes; otras clases requieren contratos separados. Las futuras evidencias v2 deben preservar decisiones anteriores, no sobrescribir v1 ni resolver conflictos por omisión. Si el sidecar nuevo es necesario, abstenerse hasta disponer de su proyección autorizada.
4. El outbox privado congela identificador de expediente, snapshot, huellas de bytes, recibos, política y estado CAS. No almacenar secretos en payload. Revalidar contra D1 y la base actual antes de cada efecto Git; si hay conflicto, revocación, caducidad o datos ausentes, detener/reconciliar. No asumir transacción atómica entre D1 y GitHub. Una PR abierta tras una carrera debe bloquearse y cerrarse o revisarse; nunca publicar automáticamente.
5. Solo un ejecutor de salida con acceso Git mínimo crea objetos a partir de los bytes exactos aprobados, sin utilizar el payload legacy. Para proteger también blobs huérfanos, verificar privacidad antes de cualquier POST a git/blobs, trees, commits o PR. No conectar cron de producción mientras exista una ruta alternativa que eluda el contrato.

## Criterios de aceptación antes de conectar el escritor

- Pruebas con marcadores privados en cada superficie: campos desconocidos, URL con parámetros, nota, fuente, cuerpo, sidecar, error, reintento y datos históricos; cero marcadores en cualquier petición Git simulada, logs, PR y superficies públicas.
- Revisión independiente de autoridad y semántica (un teléfono puede ser comercial o privado); la validación de formato no equivale a anonimización.
- Prueba integrada de revocación antes del primer blob, entre etapas y después de respuesta perdida, CAS/lease y detección de PR/refs inesperadas. Ningún bypass por payload v1, reintento, fila anterior o editor alternativo.
- Definir migración de evidencia, retención/respaldos, separación de roles y respuesta a exposición accidental. No publicar P1 real antes de completar H-11.
