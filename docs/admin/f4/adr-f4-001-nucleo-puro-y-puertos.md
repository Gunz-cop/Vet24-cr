# ADR-F4-001 · Núcleo puro, puertos explícitos y contrato asíncrono del expediente privado

- **Estado:** aceptada para F4.0 (H36). Implementada solo en simulación. **Ampliada por [ADR-F4-002](adr-f4-002-persistencia-d1.md) (H37)**: los puertos y el servicio cambiaron de forma mínima y compartida (manifiesto de filas, guarda de registro, auditoría atómica, taxonomía de fallos, testigo de retroceso). El núcleo y el servicio siguen siendo únicos.
- **Fecha:** 2026-12-07
- **Contexto de origen:** H35 §6.2 (condiciones para comenzar F4) y la observación O-5 de H35.
- **Alcance:** código local de investigación (`scripts/clinics/`). No toca runtime, Worker, D1 remota, Cloudflare ni producción.

## Contexto

Hasta H34, `DossierStore` era **síncrono**. Toda su lógica vivía dentro del cierre `buildStore`, mezclada con el almacenamiento en memoria: permisos, validación, verificación de la base, protecciones, deduplicación, reloj y vencimiento. H35 mostró tres consecuencias:

1. Un adaptador D1, que es asíncrono, obligaba a cambiar el contrato o a **duplicar** la lógica (O-5).
2. El estado derivado de operaciones rechazadas (`expiredSeen`) podía persistir (H35-02). La causa era la falta de una frontera clara entre «decidir» y «confirmar».
3. Las protecciones y los retiros eran palabra de la corrida del motor (O-1).

## Decisión

1. **Núcleo puro** (`dossier/core.ts`). Todas las reglas viven solo aquí. Las funciones `plan*` reciben valores planos y devuelven un `Plan {value, head, writes}`:
   - los valores de entrada son el expediente, la cabecera, una lectura de reloj ya obtenida y un registro ya consultado;
   - el núcleo no hace E/S, no lee reloj, no usa aleatoriedad ni estado global;
   - solo importa `createHash` para resúmenes deterministas;
   - una regla violada lanza `DossierError` antes de que exista un plan.
2. **Puertos explícitos** (`dossier/ports.ts`):
   - `TrustedClock`, `IntegrityPort`, `ProtectionRegistry`, `AuditSink` y `DossierStorage`;
   - `DossierStorage.commit` es la **única** transición de estado, atómica bajo precondiciones de versión de cabecera y revisión por expediente.
3. **Un único servicio** (`dossier/service.ts`) implementa `DossierStore`:
   - carga y verifica los sellos, pide reloj y registro y planifica;
   - sella y confirma con CAS, y reintenta si pierde la carrera;
   - audita;
   - el adaptador simulado y el futuro D1 pasan por el mismo código, sin duplicar reglas.
4. **Contrato asíncrono** para el almacén y el puente editorial. Ver [contrato](contrato-dossier-store.md).
5. **Revisión por expediente.** El llamador puede fijar `expectedRevision`, y una aprobación en un expediente ligado a snapshot lo exige. Así un hallazgo confirmado entre la lectura del editor y su aprobación nunca queda adelantado por una aprobación obsoleta.
6. **Irreversibilidad del vencimiento ligada al reloj aceptado.** El vencimiento depende del reloj persistido y monótono de la cabecera. `expiredSeen` desaparece.
7. **Integridad con clave y dominio propio.** Cubre cabecera, filas y exportación. No hay formatos legacy y la restauración no tiene ruta de compatibilidad.
8. **Las protecciones y los retiros vienen del registro.** La corrida debe coincidir con él; si no, se rechaza.

## Alternativas descartadas

- **Envolver el almacén síncrono en `Promise`.** Mantiene la lógica atada al almacenamiento y obliga a D1 a duplicarla (O-5).
- **Persistir `expiredSeen` en F4,** como sugería H34: convierte el envenenamiento de H35-02 en duradero.
- **Mantener la restauración de `schemaVersion: 1/2` como compatibilidad.** Degrada la integridad (H35-04). Si alguna vez hace falta migrar datos históricos, será con una herramienta separada y explícita que reselle con autoridad. No será una ruta de `restore`.
- **Bloqueo pesimista o lease por expediente.** D1 no ofrece bloqueos entre peticiones. El CAS optimista con `version` y `revision` se expresa con sentencias condicionadas dentro de una transacción `db.batch`.
- **Usar la clave real ya en F4.0.** Está fuera de alcance: no hay custodia definida y el encargo prohíbe claves reales.

## Consecuencias

- El almacén simulado implementa el contrato nuevo. Las 645 pruebas previas se adaptaron a `async` sin perder ninguna afirmación, salvo las tres que codificaban los defectos H35, que se invirtieron.
- H37 solo tiene que implementar `DossierStorage`, un reloj de servidor, la custodia de la clave y el registro sobre D1. El núcleo y el servicio no cambian (ver [especificación D1](especificacion-adaptador-d1-h37.md)).
- Un rechazo deja un único rastro, que es la auditoría. Las pruebas comparan el almacenamiento byte a byte antes y después de los rechazos.
- **Límites que esta decisión no resuelve** (se declaran y no se ocultan):
  - un retroceso completo del almacenamiento no se detecta sin una referencia externa de confianza;
  - la clave de fixture es pública;
  - el rol del llamador no es una autoridad;
  - la atomicidad de D1 está documentada, pero no se ha observado en este repositorio;
  - H-11 sigue abierta.

## Verificación

- `tests/unit/h36-f4-0.test.ts`:
  - pureza del núcleo (análisis de importaciones y de E/S);
  - almacenamiento idéntico tras rechazos;
  - concurrencia simulada (confirmaciones intercaladas y reintentos);
  - atomicidad, integridad en reposo y revisión de la propuesta.
- `docs/admin/auditorias/h36-mutacion.mjs`: mutantes de cada guarda nueva (K, X, V, R, O, PB, G, BD).
