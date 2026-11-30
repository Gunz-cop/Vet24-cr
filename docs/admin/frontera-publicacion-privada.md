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


## Hito 24b — contrato de outbox de publicación de enlaces (diseño, no activado)

Decisión: crear una tabla y un ejecutor distintos de clinic_proposals/payload_json. La migración futura será aditiva, sin copiar ni promover filas legacy; su cron actual no recibe las filas nuevas. No modificar el comportamiento existente sin una decisión explícita de transición. Antes de habilitar cualquier escritura nueva se debe cerrar la vía legacy o limitarla de modo que no pueda eludir la frontera H-11. Las propuestas antiguas pendientes o en ejecución requieren inventario y decisión humana (conservar, cancelar, o recrear desde expediente revisado). Nunca confiar en su evidence v1 ni en un SHA registrado sin comprobar el objeto remoto.

### Sobre inmutable de intención (versión 1, solo enlace de ficha existente)

- operationId generado por servidor (UUID v4), slug y ruta derivada de la identidad, baseCommit y blobSha exactos; no admitir altas ni rutas de cliente.
- patch en orden fijo web/facebook/instagram (ausente equivale a conservar, cadena vacía equivale a retirar), solo valores aprobados. Guardar en D1 privado, no en una PR ni en mensajes. No conservar cuerpo, sidecar, raw HTML, texto libre, informante ni credenciales. No se puede reconstruir un href a partir de la huella de revisión: resolver primero el candidato privado.
- enlace a decisión editorial de publicación y actor opaco, distinto del mero rol review_links o propose. Definir permiso publish_links de servidor y verificarlo al aprobar y al revalidar. Aprobación explícita sobre artefacto exacto; una retirada también requiere autorización de publicación. Configuración sin rol o desconocida deniega.
- digest del recibo de checkProposalLinkAuthorization, SHA256 de bytes proyectados, Git blob SHA1 esperado, versión de política/proyector y huella canónica de toda la intención. El hash no es MAC y no autentica una fila alterada por un actor con acceso a SQL; la autoridad es el almacén protegido y las decisiones verificadas. No aceptar recibos/huellas de cliente. Congelar intención después de aprobar; cambio de contenido, política, base o decisión exige nueva intención.
- Instantes UTC en segundos, aprobación y plazo máximo de ejecución propuesto de 24h (decisión técnica por revisar; no amplía vigencia de fuentes). La expiración de cualquiera de sus revisiones prevalece. Validar con reloj del servidor, sin reutilizar una autorización antigua.

### Estado mutable separado (CAS)

| Estado | Acción admitida |
|---|---|
| ready | Tomar lease con state_version y clock; ninguna escritura Git aún. |
| leased | Revalidar autorización, base, snapshot y bytes; si no coinciden, hold. |
| blob_verified | Git confirmó el blob esperado o se reconcilió por SHA y bytes; comprobar permiso otra vez. |
| tree_verified | Árbol derivado del árbol Git real del commit base, diff exacto a un solo path; sidecar y resto de árbol intactos. |
| commit_verified | Commit confirmado con árbol y padre esperados; no adoptar commit desconocido. |
| ref_verified | Ref de operación creada desde commit verificado, sin force; comprobar que apunta al SHA esperado. |
| pr_open | PR draft identificada por repositorio, base, head/ref y SHA exactos; sin auto-merge. |
| hold | Invalidez/expiración/revocación/conflicto; no se reanuda sin nueva decisión. |
| reconcile_required | Efecto remoto incierto, lease perdida, PR o ref divergente: no reintentar escritura a ciegas. |
| cancelled | Estado terminal; conserva trazabilidad privada según retención aprobada. |

Cada transición compara operationId, state_version, lease_owner, lease_until vigente y estado anterior; incrementar versión. Obtener reloj justo antes de cada efecto, comprobar lease y releer D1 en primary; lease no sustituye autorización. Revalidar base actual en todas las etapas, no únicamente al inicio. No mantener transacciones abiertas durante HTTP. Usar un registro de intención de efecto antes de POST/PATCH, y reconciliar por identificadores deterministas o lectura de objetos exactos si se pierde respuesta. Una respuesta remota corrupta, objeto ausente inesperado o cambio de ref requiere hold/reconcile, no aceptación por existencia. No usar commit SHA como base_tree, sino tree.sha comprobado del commit. No crear ramas antes de comprobar privacidad y proyectar bytes.

### Carrera de revocación y compensación

La revalidación D1 y el efecto Git son sistemas distintos: no se promete exclusión atómica. Revalidar inmediatamente antes y después de cada efecto; si la autorización cambió durante la llamada, detener, registrar solo códigos y referencias opacas, impedir posteriores efectos. Si ya existe ref/PR, reconciliar y retirar/cerrar según decisión de operador, nunca force ni borrar historial automáticamente. Mantener PR draft hasta un gate requerido de publicación sobre base y head actuales (incl. expiración y retiro), aún no implementado. Si ya se expusieron bytes privados, cierre de PR no elimina blobs ni cachés; activar protocolo de incidente y revocación de credenciales según alcance. Git no recibe evidencia privada en ningún paso.

### Pruebas previas a habilitación

1. D1 local: migración separada, unicidad, validación estricta, CAS concurrente, lease vencida, cambio de versión, revocación/retiro/expiración, payload alterado, fila legacy no elegible.
2. Ejecutor falso: contar todas las llamadas Git, exigir cero mutaciones ante falla de autorización/proyección/privacidad, y cero marcadores privados en peticiones, logs, respuestas, objetos/PR y artefactos. Validar bytes exactos y paths, distinguir árbol/commit/blob.
3. Simular pérdida de respuesta antes/después de mutación, concurrencia con revocación, ref/PR inesperados, avance de base y cambio de política. No duplicar PR ni reintentar a ciegas; estado reconcile_required cuando no se pueda demostrar equivalencia.
4. Worker integrado y panel autenticado: diagnóstico y aprobación separados; mensajes de alcance, no exponer recibos ni actores ni datos privados. No habilitar permiso o cron hasta auditoría independiente del camino completo, retención y reversión.

## Hito 24c — primera unidad del outbox privado (inactivo)

Base estable aeb54fe, CI 46337955947 success: 295/295 unitarias, 3/3 Worker, verificador URL y dry-run aprobados; 109 E2E primera ejecución + una flaky de proximidad aprobada, 11 omitidas. Se confirma corrección de padding Astro LF/CRLF y contrato del Worker. Migración aditiva 0004, tablas separadas intención/estado, permiso publish_links sin asignación real, escritura interna de sobre estricto con UUID servidor, aprobación única, hash canónico, plazo máximo 24h y batch transaccional. CAS de lease 120s acotado a vencimiento, hold por caducidad y cuarentena reconcile_required sin reintento automático. Cuatro pruebas Miniflare, CI pendiente. El módulo no acredita por sí solo aprobación humana, origen del artefacto ni hashes contra bytes, no revalida D1/roles para efectos Git y no ejecuta red. No hay endpoints, cron, avance de etapas remotas ni migración aplicada. La autoridad debe venir del futuro servicio privado de aprobación exacta y revalidación antes de cada efecto. No cambia legacy ni resuelve H-11. Pendiente prueba de filas legacy, operación de efectos, retención y auditoría. No activar producción.

## Hito 24e — comprobación previa al primer blob (simulación)

Se añade scripts/clinics/prepare-simulated-link-blob.ts: lectura primary de intención/lease, comprobación de actor publish_links, aprobación referenciada, base y ruta, reproyección de bytes desde fuente comprometida, SHA256 y SHA1 Git, revalidación D1 del recibo y segunda lectura de intención/lease. Reloj conservador: si la comprobación final cruza segundo se abstiene y requiere recomputar; no reanuda leases vencidas. Cuatro pruebas D1 locales con artefacto real sintético: bytes exactos, revocación, permisos/base/ruta/alias/lease, hash fabricado. Sin callbacks de escritura, sin Git real, sin persistencia de efecto ni transición de estado; se devuelve solo artefacto para simulación. El contexto de base/caché y aprobación sigue siendo dependencia confiable a implementar y auditar, no se prueba aquí contra GitHub ni se valida una aprobación humana independiente. No elimina carrera posterior al retorno. Falta registrar intención de efecto con CAS, simular pérdida de respuesta y reconciliar, después integrar escritor aislado. CI pendiente; Turnstile 85cd7c6 también pendiente. Sin despliegues ni migraciones remotas.

## Hito 24g — diario de primera operación simulada (inactivo)

Migración 0005 exclusiva de simulación (no registro real de efectos). Reserva atómica por operationId con lease/version y huellas exactas de intención; unique impide repetir incluso si queda prepared. Revalidación y reproyección antes/después de respuesta local falsa; 3 resultados sintéticos confirmed/lost_response/wrong_blob. Ante respuesta perdida o SHA distinto, reconcile_required, sin retry. Si falla persistencia de cuarentena, prepared sigue bloqueando reejecución; no se afirma que el estado se haya guardado. No hay transporte Git, callback de efectos, cron, permisos o transición del outbox. No se persisten bytes, enlaces ni datos de fuente en diario. Cuatro pruebas nuevas con D1: concurrencia, respuesta perdida, SHA erróneo, revocación antes de reserva. CI pendiente. Falta prueba de revocación entre etapas, reconciliación de objetos reales (todavía no autorizada), verificación de fuente/base/caché y aprobación humana, transición legacy y H-11. No aplicar migración remota. No confundir simulated_verified con blob real ni autorización de publicación.

## Hito 24h — cálculo verificable de árbol y commit simulados

CI 46343037395 y 46343172210 success; última 312/312 unitarias, 3/3 Worker, 109 E2E + una flaky aprobada al reintento, 11 omitidas. Se añade plan-simulated-git-objects.ts: comprueba hash SHA-1 de bytes del commit base, reconstruye árbol raíz desde manifiesto plano de hojas, verifica hash contra commit (distingue commit/tree), exige path y blob original exactos, compara SHA-1 y SHA-256 del artefacto y confirmación simulada, sustituye un único blob con resto del árbol intacto, calcula commit sintético de padre único e identidad/mensaje fijos. Sin red, subprocess ni escrituras en módulo. Tres pruebas con Git nativo en repos temporales aislados, comparación de hash y diff exacto, manifiestos incompletos/duplicados/solapados, path y blob incorrectos. Alcance SHA-1, hasta 8192 hojas, 32 niveles, nombres UTF8, modos admitidos; no soporta árboles vacíos explícitos o manifiestos que no reconstruyan la raíz. El planificador no valida por sí mismo permisos, procedencia, base actual ni diario D1: requiere integración y revalidación futura. No es un ejecutor ni crea ramas o PR; CI pendiente. No aplicar migraciones ni publicar, H-11 abierta.

## Hito 24i — planificación de ref simulada (inactiva)

CI 46351719434 y 46351773167 success; última 315/315 unitarias (incluidas las tres pruebas contra Git nativo), 3/3 Worker, 109 E2E + una flaky aprobada al reintento, 11 omitidas. Nuevo planificador puro plan-simulated-git-ref.ts: nombre reservado refs/heads/vet24-sim- derivado de SHA256 con separación de dominio del UUID v4 de operación (no incluye UUID literal), recalcula árbol/commit, exige base actual suministrada y SHA de commit simulado exacto, observación completa ligada a la ref sin entradas existentes. Ref existente incluso con SHA correcto requiere conciliación; divergencia o subref también. No fuerza, adopta ni crea ramas; tampoco comprueba por sí mismo procedencia del adaptador, vigencia, autoridad o diario D1. La huella del UUID no es anonimización ni prueba de autoridad; namespace candidato solo sintético. Tres nuevas pruebas nativas/sintéticas, CI pendiente. Sin migración, transporte Git, PR, cambios de fichas, merge ni despliegue. Siguiente: planificar PR draft y diario de efectos con CAS/revalidación de fuente y autoridad. H-11 abierta.

## Hito 24j — planificación de PR draft simulada (inactiva)

CI 46352345648 (#169) del 24i: tipos, unitarias y Worker aprobados; E2E pendientes al preparar este candidato. Nuevo planificador puro plan-simulated-draft-pr.ts: recalcula plan de ref, exige confirmación sintética de repositorio/ref/SHA exactos y observación completa de PR en todos los estados ligada al mismo head y base main exacta. Una PR previa exacta requiere conciliación, nunca adopción automática; cerrada, no draft, divergente o múltiple se pone en conflicto. Metadatos de salida fijos, draft obligatorio, sin texto editorial ni evidencia privada. Repositorio y base fijados para esta simulación; no es una API de publicación. Tres pruebas nuevas sobre fixtures Git nativos, sin crear ramas o PR. No acredita procedencia, autoridad, lease ni persistencia; tampoco garantiza ausencia de carreras posteriores a observación. CI propia pendiente. Siguiente: diario integral de efectos, comprobación de autoridad/procedencia entre etapas y reconciliación. H-11 abierta; sin red real, migración, merge ni despliegue.

## Hito 24k — diario de etapas posteriores al blob (simulación aislada)

CI 46352915464 (#170) del 24j: tipos, unitarias y Worker aprobados; E2E pendientes al preparar este candidato. Migración aditiva 0006 y simulate-journaled-link-stage.ts: cada invocación simula una etapa tree/commit/ref/pr, recalcula desde proyección y manifiesto exactos y encadena huellas SHA256 de efectos. Reserva única por operación/etapa, CAS de lease/version/vigencia, exige blob simulado y predecesor verificados bajo misma lease y huellas, revalida D1/proyección antes y después de reserva y antes de confirmar. Resultado local perdido o distinto se pone en reconcile_required; prepared también impide replay; no se afirma cuarentena persistida si falla escritura. Tres pruebas D1 locales: orden, concurrencia, replay, pérdida de respuesta y revocación entre etapas/manifiesto alterado. No guarda bytes, URLs ni texto de PR; no avanza outbox. Observaciones de ref/PR vacías son fixtures deliberados, no comprobaciones de GitHub; contexto y aprobación todavía suministrados por seam confiable. No hay transporte, comprobación externa de procedencia o autoridad humana, compensación ni reconciliación operativa real. CI propia pendiente. Próximo: verificar esta CI, ampliar contrapruebas de respuesta errónea/revocación durante reserva y diseñar adaptador de procedencia/autoridad. H-11 abierta; no aplicar migración remota, habilitar cron, fusionar o desplegar.
