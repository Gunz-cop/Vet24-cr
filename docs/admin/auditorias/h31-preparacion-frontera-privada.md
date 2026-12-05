# H31 — Preparación de la frontera privada (H-11): expediente, pruebas de frontera y flujo editorial simulado

- **Rama:** `feat/h29-h31-aceleracion-codex`, sobre H30.
- **Quién revisa:** el implementador. **No es una auditoría independiente.**
- **H-11 NO se declara cerrada.** Este documento prepara y prueba contratos locales; no activa ningún escritor, no toca D1 (local ni remota), no llama a GitHub y no cambia el escritor legacy (sigue retirado e inerte).
- Todo es sintético: marcadores `PRIVATE_MARKER_*`, sedes `sede`/`otra`, dominios `example.org`. Git nativo se usa solo para construir un repositorio temporal local (`mkdtemp`) y comprobar identificadores de objeto reales; no hay red.

## 31.1 Contratos del expediente privado

Módulo: `scripts/clinics/private-dossier.ts`. Local, puro, con persistencia **simulada** (un mapa en memoria que se serializa a una cadena y se restaura por la misma validación estricta). Implementa el contrato objetivo de [frontera-publicacion-privada.md](../frontera-publicacion-privada.md): el expediente recibe candidatos, contactos de informantes, evidencia bruta, observaciones y decisiones, con acceso limitado y retención explícita, y **nada** de ello va a logs, respuestas públicas, CI o Git.

| Contrato | Comportamiento comprobado |
| --- | --- |
| Roles | `engine`: añade candidatos, observaciones y evidencia bruta; **no lee**. `editor`: decide, anota, registra informantes, lee y construye el parche. `viewer`: solo lee. Actor inválido → `invalid_actor` |
| Validación estricta | Claves exactas, tipos, límites y caracteres de control; prototipos no planos y claves extra se rechazan; el identificador de entrada lo genera el almacén (el cliente no lo aporta) |
| Valores de enlace | Solo href público, sin parámetros, fragmento, credenciales ni acortador (`web`/`facebook`/`instagram`); el valor rechazado no se almacena ni se repite |
| Decisiones | Solo se añaden; la última decide (un rechazo posterior revoca una aprobación); **un único valor aprobado vigente por campo** (`conflicting_approval`) |
| Parche aprobado | Solo `web`/`facebook`/`instagram`; el resto de aprobaciones queda privado; objeto plano; revalidado al salir |
| Retención | Obligatoria (1–365 días, por defecto 90); un expediente vencido rechaza toda operación y se purga entero; el slug queda reservado hasta purgar |
| Límites | 64 expedientes, 256 entradas, 2048/2000/65 536 caracteres por valor/texto/evidencia |
| Persistencia simulada | `serialize` → `restore`: sin pérdida y determinista; un snapshot manipulado (tipo desconocido, clave extra, decisión sobre candidato inexistente, valor ya no permitido, retención incoherente, dos aprobaciones vigentes, contadores inválidos) se rechaza **entero** (`invalid_snapshot`) |
| Auditoría y errores | Solo códigos fijos (`op`, `outcome`, `role`, `seq`): sin valores, slugs ni identificadores; el mensaje de cada error es el código |

Pruebas: `tests/unit/h31-expediente-privado.test.ts` (9).

## 31.2 Pruebas de frontera con marcadores privados

Archivos: `tests/unit/h31-frontera-marcadores.test.ts` (6) y `tests/unit/h31-fixture.ts`.

Un expediente cargado con marcadores en cada ranura privada (nombre, correo y teléfono del informante, nota de editor, evidencia bruta con HTML/JSON-LD, valor de campo privado **aprobado**, y valores de enlace con parámetro/credencial rechazados en la puerta) recorre la cadena completa: parche → proyección de bytes → blob → árbol → commit → ref → texto de PR borrador. **Cero marcadores** en parche, bytes proyectados, entradas del árbol, commit, ref, título y cuerpo de PR, auditoría y consola/stdout/stderr (capturados), y **exactamente una ruta cambia** (`src/content/clinicas/sede.md`, comprobado con Git nativo). El mensaje y la identidad del commit son fijos: ni actor, ni referencia de revisión, ni id de expediente.

Superficies públicas: el registro proyectado alimenta `toAgentClinic`, `buildAgentCatalog`, `renderClinicMarkdown` y `buildClinicMetaDescription`: sin marcadores, con los enlaces aprobados presentes y sin que un teléfono aprobado en privado llegue al registro.

Rutas hostiles: parámetros, credenciales, `evidence`, `bodyMarkdown`, teléfono, `__proto__`, valores privados como enlace, commit base envenenado y bytes envenenados fallan cerrados con códigos fijos y sin eco; también los errores del almacén.

Frontera estática: el escritor legacy devuelve `LEGACY_WRITER_RETIRED` sin leer el entorno ni llamar a la red; `src/worker.ts` no tiene `scheduled`; ningún archivo de `src/` ni `scripts/` contiene un endpoint de escritura de Git (`git/blobs|trees|commits|refs`, `/pulls`, `/merge`); el expediente y el puente solo importan módulos locales (sin `fs`, red, procesos, `fetch`, `process.env`, `eval`), y **ningún** archivo de runtime, build, CI ni `package.json` los referencia.

**Las pruebas detectan fugas:** se inyectaron tres mutaciones deliberadas y todas hicieron fallar la suite (mensaje de error con el valor; parte del expediente en la propuesta; import del expediente desde `src/lib/zones.ts`); se revirtieron.

## 31.3 Flujo editorial simulado

Módulo: `scripts/clinics/editorial-bridge.ts`. Motor → expediente → editor → proyección de enlaces, todo en memoria; pruebas en `tests/unit/h31-flujo-editorial.test.ts` (6).

1. `ingestEngineCandidates` (solo rol `engine`) vuelca en el expediente los candidatos del motor: 7 en el escenario (teléfono —incluida una *propuesta*—, WhatsApp, web, Facebook, Instagram, provincia, ubicación). Los valores de enlace no admitidos se cuentan y se descartan.
2. `editorQueue` (vista solo del editor) lista candidatos y su estado; marca como publicables únicamente `web`/`facebook`/`instagram`.
3. El editor aprueba o rechaza. El motor no puede decidir ni leer.
4. `proposeLinkChange` construye, con el proyector existente `projectReviewedLinkPatch`, los bytes exactos del cambio **solo de enlaces**: cada otro campo del registro, el cuerpo, los comentarios y el fin de línea quedan idénticos. Devuelve `authorization: 'not_granted'`: no es una autorización de publicación.
5. La salida continúa por los planificadores simulados (objetos → ref → PR borrador) con identificadores de Git nativo y texto fijo.

Casos que **no** proyectan cambio: nada aprobado, solo aprobaciones privadas (`only_private_fields_approved`), aprobación revocada, fuente movida (`source_mismatch`), snapshot de otra sede, valor ya vigente (`no_change`), rol no editor.

## Inventario de puertas H-11 (no cerradas)

Fuente: «Criterios de aceptación antes de conectar el escritor» y «Pruebas previas a habilitación» de [frontera-publicacion-privada.md](../frontera-publicacion-privada.md) y los hitos 24b–26.

| # | Puerta | Estado tras H31 |
| --- | --- | --- |
| 1 | Marcadores privados en cada superficie (campo desconocido, URL con parámetros, nota, fuente, cuerpo, error, logs, PR) | **Cubierta en simulación** (31.2). Faltan «sidecar», «reintento» y «datos históricos» como superficies reales: no existe proyección de sidecar (v2 bloqueado por `check-sidecar-migration`), ni reintento automático, y los datos legacy no se han inventariado |
| 2 | Revisión independiente de autoridad y semántica (un teléfono puede ser comercial o privado) | **Pendiente.** Nada de H29–H31 la sustituye |
| 3 | Prueba integrada de revocación (antes del primer blob, entre etapas, tras respuesta perdida), CAS/lease, PR/refs inesperadas | **Parcial** (simulaciones de hitos 24–26). H31 solo añade la revocación a nivel de expediente. Falta la integración D1 + adaptador Git |
| 4 | Migración de evidencia, retención/respaldos, separación de roles, respuesta a exposición | **Parcial.** Contrato simulado de retención y roles (31.1); no hay almacenamiento real, respaldos, aprovisionamiento de roles ni protocolo de incidente definido |
| 5 | No publicar P1 real antes de completar H-11 | **Respetada.** No hay P1 real ni piloto |
| 6 | Vía legacy cerrada o limitada; inventario y decisión humana sobre propuestas legacy pendientes | **Escritor retirado e inerte** (probado). El inventario/decisión de filas legacy en D1 sigue pendiente |
| 7 | Outbox privado distinto de `clinic_proposals` (migraciones 0003–0008) | **Existe como simulación local**; no aplicado en remoto; sin permiso `publish_links` asignado |
| 8 | Gate requerido de publicación sobre base y head actuales (PR en borrador hasta pasarlo) | **No implementado.** El puente deja `authorization: 'not_granted'` |
| 9 | Ejecutor de salida aislado con acceso Git mínimo; verificar privacidad antes de cualquier POST a blobs/trees/commits/PR | **No implementado**; solo planificadores puros |
| 10 | Sin cron de producción mientras exista una ruta alternativa | **Cumplida** (sin `scheduled`; probado) |
| 11 | Auditoría independiente del camino completo, retención y reversión | **Pendiente** |

## Qué falta (sin cambio de alcance)

Las puertas 2, 3 (integrada), 4 (real), 6 (inventario), 8, 9 y 11. #46, #45 y #57 siguen abiertos y no se implementan. La integración debería decidir si el expediente simulado se convierte en tabla D1 privada (migración nueva, no aplicada aquí).

## Ejecución

`node --test tests/unit/h31-*.test.ts`: 9 + 6 + 6 = 21 pruebas. Suite completa y demás comprobaciones: ver [relevo-aceleracion-codex.md](relevo-aceleracion-codex.md).
