# ADR-F4-004 · Continuidad integral, respaldo y reconciliación F4

**Estado:** propuesta de diseño H40, **implementada en fixture local** en `fix/h40-f4-continuidad-invariantes` (ver §11), con cierre técnico H40.1 (ver §12). Pendiente de la revisión independiente H41. No aceptada. 2026-12-07 · 2026-12-08.

> **Nota H41/H42 (2026-12-10).** No aceptada. La revisión parcial H41 refutó el despacho único y la cuarentena tal como se describen en §6, §11 y §12. Lo vigente está en [§13](#13-enmienda-correctiva-h421-2026-12-10), pendiente de revisión independiente (H42.2).

**Base exacta:** candidato `9e27e5a4c12a6fc8829e34c8510b63d5a1979005`; evidencia `0a2107b482069ec54a9813549a3375312d6fbe87` (hijo directo, 21 archivos añadidos). Complementa ADR-F4-001/002/003 y el contrato del expediente. No autoriza F5, escritor real, migración remota ni publicación. H-11 abierta; `authorization: not_granted`.

## 1. Problema y decisión

El formato 3 autentica el expediente pero no el sistema. H39 demuestra que el expediente restaurado puede perder retiros propios/0003 y conocimiento de un despacho. Una base vacía es una observación, no una prueba de génesis; una fila ausente tampoco prueba que nunca existió un intento. El testigo de H37 solo cubre la cabecera del expediente. Se propone distinguir el respaldo documental de un respaldo integral y exigir continuidad comprobada para proyección utilizable y coordinación Git.

Se mantiene un único núcleo editorial puro. La verificación de continuidad es una precondición del servicio y del coordinador, no una autorización editorial. La implementación sigue confinada a scripts/clinics/ y a migraciones privadas locales; no cambia el Worker ni los escritores 0003 de producción.

## 2. Unidad de continuidad e identidad

La unidad lógica es una identidad storeId aleatoria, estable durante la vida del almacén, independiente del keyId, del slug y del id del expediente. El contexto de prueba conserva esa identidad y su relación con cada fixtureId Git. Reabrir exige la identidad esperada; no se elige a partir del respaldo ni del primer registro encontrado. Clonar a una identidad distinta no es restaurar.

Un sello con dominio nuevo vet24:fixture-continuity:v1 cubre identidad, versión de esquema, secuencia global de continuidad, resumen del antecesor, y un manifiesto con cardinalidad y digest por componente. El digest usa JSON canónico con claves ordenadas, filas ordenadas por PK, tipos explícitos y codificación UTF-8. Se verifica esquema cerrado, PK únicas, cardinalidad, contenido, relaciones entre filas, monotonía de contadores y coherencia de la secuencia. Los componentes vacíos aparecen de forma explícita; un componente omitido no equivale a vacío.

| Componente | Contenido exigido |
|---|---|
| Expediente | dossier_head, manifiesto y dossier_rows sellados; reloj, contadores y revisiones. |
| Registro propio | dossier_registry_events íntegro (incluye clear, marcas, orden y metadatos privados necesarios); no solo la proyección actual. |
| Retiros permanentes | Filas admin_link_retirements de 0003, con su identidad y alcance, sin posibilidad de clear. |
| Diario | dossier_git_fixture_operations y dossier_git_fixture_events completos; enlace a fixture, UUID, intención, estado, generación, versiones y evidencia. |
| Confirmaciones | Registro no truncado de decisiones de commit (versión+sello) o índice equivalente demostrablemente completo; los 1024 recientes pueden seguir siendo una caché. |
| Inciertos y negativos | Intenciones reservadas, despachos consumidos, observaciones negativas persistidas, transiciones pendientes, cuarentenas y su historial. No dependen de conservar el expediente. |
| Auditoría | Auditoría mínima de operaciones aceptadas, y política explícita para el resto. Si forma parte del respaldo, su truncamiento exige transición explícita; no contiene identificadores ni valores privados nuevos. |

Los contadores de entradas, expediente, eventos, generaciones y secuencias no retroceden. Para secuencias SQL de solo anexión, conservar también su máximo emitido, incluso cuando se autorice retención explícita. Los leases de un respaldo no se reutilizan como capacidad: antes de operar se invalida la generación anterior mediante transición registrada.

## 3. Testigo de fixture: contrato y límites

Introducir un puerto distinto del RollbackWitness H37, con CAS por identidad y secuencia. El propietario de la prueba conserva una implementación en memoria fuera de la D1 que se está destruyendo/restaurando; la comparte entre instancias concurrentes. Conserva el último manifiesto confirmado, una transición pendiente como máximo, la asociación fixture→storeId→intención y las marcas irreversibles de consumo de despacho y pérdida de evidencia. La memoria del testigo no se exporta como parte del respaldo D1. El testigo no se recrea automáticamente para una identidad existente ni se deriva de la cabecera, de la ausencia de refs o del HMAC público.

El puerto del testigo, por ejemplo, admite read(storeId), prepare(expected, next, purpose), finalize(token, digest) y reconcile(token, evidence); nombres ilustrativos, no API implementada. CAS y tokens son de uso único. La génesis requiere alta explícita en contexto de prueba, prueba de que la identidad nunca se usó y tablas de continuidad vacías. Alta de un fixture nuevo también exige asociación explícita, no un journal.get()==null. La identidad de fixture se vincula globalmente dentro del contexto de prueba: otra identidad D1 no puede adquirir el fixture ya asociado.

El testigo es una referencia de fixture, no una autoridad de publicación ni un servicio real. Una clave HMAC de fixture pública no autentica contra un atacante. Si se pierden a la vez testigo y almacén, no hay algoritmo local capaz de distinguir génesis de pérdida completa: se bloquea, sin inventar continuidad. En infraestructura real se necesitarían custodia independiente, identidad autenticada, persistencia no revertible, disponibilidad, recuperación auditada, control de acceso y pruebas de fallos reales. Un testigo situado en la misma base restaurada no satisface este contrato.

## 4. Protocolo de transición

Cada modificación cubierta tiene un orden serializable respecto a la secuencia de continuidad. El almacenamiento D1 y el testigo no son una transacción distribuida. Se usan fases explícitas y fallo cerrado:

1. Leer y verificar D1 y testigo. Rechazar discrepancia, identidad diferente, referencia inaccesible o transición pendiente. Una revisión antigua puede reintentarse únicamente antes de efectos.
2. Preparar ante el testigo por CAS una transición exacta (storeId, secuencia anterior, digest anterior, siguiente digest o descriptor determinista de mutación). Para reserva/observación de Git se registran las marcas precautorias correspondientes antes de llamar al puerto Git.
3. Confirmar con un único db.batch las guardas de continuidad, el CAS de negocio, las filas, eventos, auditoría aceptada y nuevo manifiesto. No encadenar transacciones independientes que habiliten despacho entre ellas. Cada componente tiene un escritor coordinado en fixture.
4. Verificar el estado durable posterior y finalizar el testigo. No devolver permiso de despacho ni proyección utilizable durante discrepancia o transición pendiente. Si la confirmación o finalización es incierta, conservar el estado pendiente y bloquear; nunca asumir que el efecto no existió.
5. Una reconciliación explícita distingue el estado anterior del posterior comparando ambos digests completos, token y evidencia. Si no puede demostrar continuidad, no reanuda. Una transición de riesgo Git pendiente no se cancela automáticamente por ausencia de ref o de fila. La reconstrucción de datos perdidos exige evidencia independiente suficiente; si no existe, el fixture queda no despachable.

La ruta 0003 usada en pruebas debe participar en esta coordinación, o quedar como modificación no coordinada detectada y bloqueada. No basta incrementar una versión solo en d1Registry.set: los retiros 0003 pueden cambiar fuera de ese método. No se añade trigger, binding ni escritor a la infraestructura pública. La implementación debe diseñar el punto de integración local y comprobar la carrera con el CAS editorial.

La lectura de un respaldo debe tomar todos los componentes de una vista coherente, protegida por CAS/lectura consistente y comprobación de testigo antes y después. Nunca sellar la unión de lecturas independientes de épocas diferentes. Los errores de continuidad son códigos cerrados, sin material privado en logs.

## 5. Respaldo y restauración

El nuevo sobre integral contiene manifiesto, todos los componentes anteriores, identidad, secuencia y MAC de dominio propio. El formato 3 de serialize no se eleva por compatibilidad a respaldo integral: o se conserva como exportación documental privada explícita sin camino de apertura operativo, o se sustituye por API integral versionada. Se propone separar exportContinuity / restoreContinuity del API documental para hacer imposible el downgrade implícito. La validación editorial compartida sigue en el núcleo; no se reimplementa en D1.

| Caso | Resultado |
|---|---|
| Génesis explícita, identidad nueva, testigo disponible y tablas vacías | Inicialización permitida, sin permisos de publicación. |
| Reapertura íntegra de una identidad registrada | Solo si la secuencia y todos los digests coinciden con el testigo sin pendientes. |
| Restauración completa en destino vacío, misma identidad y punto vigente | Verificar sobre antes de escribir, comprobar vaciedad total y aplicar un lote atómico. Verificar después e invalidar leases antiguos. |
| Respaldo anterior auténtico | Rechazo por retroceso aunque MAC y estructura sean válidos. |
| Respaldo de otro almacén, incluso con misma clave | Rechazo por identidad. |
| Expediente solo, registro o diario parcial, ausencia selectiva de 0003 o de confirmaciones | Bloqueo de continuidad; no proyección utilizable, no despacho. |
| Testigo ausente, inaccesible, desactualizado o con operación pendiente | Recuperación incierta; no despacho hasta reconciliación demostrable. |

El manifiesto no puede ser regenerado desde las tablas dañadas para "arreglar" la discrepancia. Un respaldo viejo no puede sustituir la versión vigente de retiros. Una recuperación que incorpora evidencia nueva negativa solo puede avanzar la secuencia; no reescribe el pasado ni habilita otra operación sobre un fixture usado. La restauración no escribe Git. Todos los hashes y filas privadas permanecen fuera de objetos, refs, PRs, bundle público y respuestas del coordinador.

## 6. Idempotencia y cuarentena Git (H39-03/04/05)

El journal mantiene su unicidad por fixture y UUID; la asociación y el consumo del despacho se conservan también en el testigo del propietario del fixture. Reservar requiere continuidad íntegra y asociación no usada o recuperación de la misma intención. ref_pending consume irrevocablemente el derecho de envío antes de stageRef. Se envía solamente cuando el ejecutor obtuvo confirmación de su transición y de su generación, nunca al reconstruir una fila ni a través de un sucesor. La incertidumbre de la respuesta al preparar o finalizar consume el derecho precautoriamente. Las confirmaciones antiguas sobreviven al recorte de caché de 1024; no se interpreta un miss como no ejecutado.

settle debe separar pendiente inicial de pérdida de evidencia previamente confirmada. Un verified que va a observarse de nuevo prepara en el testigo una fase pendiente antes de observar Git. Solo la verificación completa de la misma intención y el CAS correspondiente cierran esa fase. Una observación de base distinta, divergencia, pérdida del testigo Git ya confirmado o invalidación del expediente/registro marca cuarentena irreversible para el intento, no solamente un motivo mutable. Se propone cubrir también pérdida de evidencia confirmada de objetos. Si la escritura de compensación falla, la fase pendiente/negativa del testigo impide volver a usar verified/matching antiguo. La devolución externa es reconcile_required y no se presenta como compensación duradera si no se pudo persistir en D1.

No se borran ni fuerzan refs ajenas. Un ABA observado permanece bloqueado aunque vuelvan los SHA. Un ABA enteramente no observado sigue siendo indistinguible. Tampoco se promete impedir un efecto físico tardío que ya cruzó la última guarda entre D1 y Git; se bloquea nueva capacidad y confirmación indebida. Una reconciliación explícita puede documentar una cuarentena, no renovar el despacho del mismo fixture.

## 7. Unicidad editorial (H39-01)

candidateStates aplica hoy los retiros después del replay; planAppend usa esa vista filtrada y validateExportBody valida sin registro. Por ello una aprobación B admitida mientras A está retirada se vuelve irreproducible y el clear permite dos aprobaciones. approvedLinkPatchOf no puede resolverlo eligiendo el último valor del mapa.

Propuesta: la transición de aprobación guarda de forma vinculada el antecedente editorial sustituido y la revisión del registro que justificó que no hubiera competidor efectivo. No se permite una aprobación B si A sigue efectiva; no cambiar a una semántica de "última decisión gana" para competidores. Si A está bloqueada por retiro y B se aprueba, registrar la sustitución de A de manera explícita e irreversible en la misma transición. Incluir antecedente y revisión en el dominio de decisionBinding y validación de schema; no aceptar del llamador marcas de sustitución. El replay invalida la aprobación sustituida, incluso si desaparece la máscara de retiro. Un rechazo posterior de B tampoco hace reaparecer A. Una nueva decisión editorial válida puede aprobar A si las guardas actuales lo permiten; no resucita por efecto lateral de clear.

El replay de una exportación integral comprueba la transición con el historial de registro referenciado; si se requiere reconstruir orden entre eventos, utilizar la secuencia global de continuidad, no fechas de cliente ni el registro actual. El núcleo comparte el reductor de estados entre escritura, replay, restauración y proyección. El parche detecta duplicidad efectiva como incoherencia y falla cerrado. Mantener las reglas de hallazgos, equivalencia, rechazos, capacidad y CAS existentes. La reinstauración por clear sin sustitución conserva el contrato anterior salvo decisión normativa explícita; 0003 nunca se limpia. No se autoriza migración silenciosa de historias ambiguas del formato antiguo.

## 8. Registro concurrente y metadata de lote (H39-06/07)

d1Registry.set es un reemplazo completo del estado propio por sede, no una unión. Tomar revisión antecedente, calcular clear y nuevos eventos, y comprobar esa revisión (y el epoch de continuidad) en la misma transacción que anexa los eventos. Replanificar sobre la lectura nueva ante conflicto CAS confirmado. La revisión distingue cambios aunque la proyección final sea igual. Los retiros 0003 se conservan fuera de la semántica clear. Si el resultado del lote es incierto, resolver por identidad de transición, no duplicar eventos por reintento ciego.

Conservar la comprobación D15 de metadata anómala en d1Storage.commit. Añadir una prueba nueva que compare respuesta normal, metadata incoherente tras lote aplicado y recuperación por consulta de confirmación. Mantener la sonda original S08 intacta. El mutante que omite la comprobación debe fallar la prueba focalizada.

## 9. Criterios de aceptación (no ejecutados)

- Reproducir S01–S09 sin modificar el arnés H39 sobre el candidato original. El PASS de S01–S05/S09 es reproducción del defecto, no corrección.
- Sobre H40 usar pruebas nuevas, con oráculos invertidos explícitos para los defectos; S06–S08 conservan sus garantías y se adapta únicamente la preparación de fixtures en tests nuevos si cambia la API. No editar los 21 archivos H39.
- Cubrir respaldo vigente íntegro, antiguo auténtico, otro almacén con misma clave, pérdida selectiva de retiro propio/0003, diario perdido antes y después del efecto Git, pérdida de diario sin testigo Git positivo y con UUID diferente, borrado selectivo de confirmación, más de 1024 commits, caída en cada fase del protocolo, dos instancias, testigo ausente/pendiente y recuperación no demostrable.
- Cubrir A→retiro→B→clear, respaldo/restauración antes/después de clear, rechazo B, nueva decisión de A, competidor todavía efectivo rechazado, carreras de revisión, hallazgos y saturación.
- Cubrir compensación fallida con ABA posterior, base con mismo blob y commit distinto, testigo Git previamente confirmado desaparecido y recreado, pérdida de objetos, lease expirado, cambios ajenos preservados. Probar que el contador de stageRef nunca vuelve a subir para la misma identidad.
- Cubrir concurrencia de reemplazos (resultado igual a uno de los órdenes seriales), 0003 permanente, metadata anómala, D15 y fronteras de privacidad.
- Ejecutar suites de paridad, unitarias, Worker, E2E, build y gates de fronteras sobre el SHA exacto; documentar fallos, omisiones y diferencias de entorno. Mantener H-11 abierta hasta sus puertas restantes y revisión independiente.

## 10. Alternativas descartadas

- Restaurar solo el expediente y asumir registro/diario vacíos: H39-02/03.
- Usar HMAC, el testigo Git o el último SHA como prueba de actualidad: no demuestran continuidad ni ausencia de despacho.
- Avanzar testigo solo después de D1 sin estado pendiente: deja una ventana de retroceso que puede volver a otorgar capacidad.
- Capturar error de compensación y permitir otra verificación por simple observación: H39-04/05.
- Resolver duplicidad con orden de recorrido o eliminar la comprobación de conflicto: oculta la infracción editorial.

**Bloqueo del diseño original:** revisión de fuentes realizada mediante GitHub. No se ha podido ejecutar la línea base H39 en el entorno de diseño por ausencia de checkout/dependencias y resolución DNS para GitHub/npm. Esta propuesta no sustituye esa reproducción ni acredita cierre de hallazgos.

## 11. Enmienda de implementación H40 (fixture local)

Concreción adoptada en `fix/h40-f4-continuidad-invariantes`. Solo Miniflare local, repositorios bare temporales y un testigo en memoria del proceso de prueba. No es evidencia de D1 remota, de un testigo real ni de producción. H-11 abierta; `authorization: not_granted`. Detalle, matriz de invariantes y hallazgos residuales: [implementacion-h40.md](../auditorias/h40/implementacion-h40.md).

- **Unidad de continuidad** (`scripts/clinics/dossier/continuity.ts`, migración privada `0011_fixture_continuity.sql`): doce componentes con orden de clave fijo: `dossier_continuity`, cabecera, filas, registro de confirmaciones completo, eventos y transiciones del registro, retiros 0003 (`admin_link_retirements`), diario Git y sus eventos, las dos guardas y la marca documental. La auditoría del expediente (`dossier_audit`) y los eventos de revisión 0003 (`admin_link_review_events`) **no** son componentes (ver residuales). Identidad `storeId` (UUID) y secuencia en `dossier_continuity`. El punto es `(secuencia, digest)`; el digest cubre identidad, secuencia y todos los componentes.
- **Testigo** (`FixtureContinuityWitness`): fuera de la base. Registra la génesis una sola vez por identidad, mantiene un único pendiente por almacén (es el cerrojo) y, por fixture, la asociación con la intención reservada, el derecho de despacho de un solo uso, `everVerified`, la fase de observación y un negativo monotónico.
- **Protocolo:** toda escritura cubierta pasa por `continuityDatabase` (prepare/batch interceptados): `prepare(punto)` en el testigo → lote con guarda de secuencia, sentencias, incremento y lectura del estado en la misma transacción → `finalize`. Toda lectura cubierta lleva la consulta de estado en su propio lote y se compara con el punto confirmado. Lote sin respuesta: si el estado no cambió se **cerca** moviendo la secuencia; si avanzó exactamente un paso se adopta; si no, queda pendiente (`reconcile_required`). Fallo de `finalize`: pendiente hasta `reconcile()` explícito.
- **Respaldo:** `exportContinuity` produce el sobre integral (identidad, secuencia, digest, manifiesto por componente, MAC de dominio `vet24:fixture-continuity:v1`). `restoreContinuityStore` exige MAC, identidad, todos los componentes, esquema cerrado, digest y manifiesto recalculados, que el sobre sea el punto vigente del testigo y destino vacío, todo antes de efectos; invalida leases (`lease_until=0`, generación+1) en el mismo lote. El formato documental 3 sigue restaurándose, pero marca la base (`dossier_documental_restore`) y el servicio niega toda proyección (`continuity_required`); no puede abrirse como almacén de continuidad.
- **Coordinador Git:** solo se construye sobre un `ContinuityStore`. La asociación testigo↔intención se crea desde la fila **ya reservada**; fila ausente con asociación previa bloquea siempre. El derecho de despacho se consume **antes** de mover el diario a `ref_pending`. Negativos (`base_diverged`, `ref_diverged`, `receipt_lost`, `objects_lost`, `dossier_or_registry_changed`) se registran en el testigo antes de intentar la compensación y no se borran por ABA ni restauración. Un CAS final perdido no se registra como negativo (puede ser solo una generación vencida).
- **H39-01:** la decisión de aprobación lleva `supersedes`, generado por el núcleo (nunca aceptado del llamador) con las aprobaciones propias del mismo campo enmascaradas por el registro; binding v2 lo cubre. Las sustituidas pasan a `invalidated`; dos aprobaciones efectivas de un campo fallan cerradas (`integrity_failure`).
- **H39-06:** `d1Registry.set` es un reemplazo con CAS sobre la revisión del registro y un id de transición; respuesta perdida se resuelve por ese id. **H39-07:** D15 localiza la UPDATE de la cabecera por índice; `fullCommitLog` conserva todas las confirmaciones en el almacén de continuidad.

## 12. Cierre técnico H40.1 (2026-12-08)

Sin cambios de diseño ni de código de producción del fixture. La campaña no demostró ningún defecto: cada supervivencia era una barrera que ninguna prueba aislaba.

- **CI oficial.** La rama se añade solo a `on.push.branches` de `ci.yml`. Linux, Node 24, trabajo `verify` en verde: unitarias completas, paridad D1 100/100 sin omisiones, admin, e2e con AR3, aceptación sintética, ensayo integral y los cuatro controles de frontera. Los fallos de Windows no aparecen.
- **Mutación.** 269 mutantes: 15 de H38 reutilizados con justificación, 184 de H38 reejecutados y 70 nuevos sobre continuidad, identidad, respaldo, restauración, despacho, cuarentena, `supersedes`, CAS del registro y D15. Resultado: 258 muertos, 11 equivalentes justificados y 0 supervivientes. D15 deja de ser equivalente y lo mata `M01`.
- **Barreras aisladas por las pruebas nuevas `K01`–`K03`.** Estas barreras ya existían y son independientes entre sí:
  - la guarda de secuencia en el lote;
  - la comprobación del paso único;
  - la comparación de identidad;
  - la segunda lectura del testigo al exportar;
  - el derecho de envío en el testigo frente a un diario rebobinado;
  - el resumen de intención de la asociación;
  - la evidencia negativa del diario cuando falla la marca del testigo.
- **Contrato del testigo.** La equivalencia `RS-03` depende de una propiedad que cualquier testigo real debe cumplir: `prepare` devuelve `null` mientras haya una transición pendiente, y como máximo hay una.
- **Riesgos residuales explícitos.** Están en [riesgos-residuales.md](../auditorias/h40/riesgos-residuales.md). La matriz de cierre está en [implementacion-h40.md §6](../auditorias/h40/implementacion-h40.md) y el encargo de revisión en [encargo-h41.md](../auditorias/h40/encargo-h41.md).

## 13. Enmienda correctiva H42.1 (2026-12-10)

Sustituye, donde se contradigan, a §6, §11 y §12. Sin migraciones ni cambios en el sobre integral. Pendiente de revisión independiente.

- **Marca en el destino del efecto.** `GitTarget` incorpora `dispatchClaimed()` y `claimDispatch(operationId)`. La fixture guarda un archivo creado en modo exclusivo, que nunca se borra y sobrevive a la reapertura. Orden: testigo → marca → diario a `ref_pending` → `stageRef`.
- **Fixture gastada.** Con marca y sin envío propio registrado, el coordinador responde `reconcile_required` (`dispatch`) antes de reservar o escribir objetos, con cualquier UUID. Una marca ilegible o una reclamación sin respuesta tampoco envía.
- **Fase con propietario.** Tras el envío, cada intento abre su fase en el testigo antes de observar Git, también en la primera observación. Solo ese intento la cierra: al verificar por completo, o ante un resultado incierto sin evidencia adversa (Git o D1 no disponibles). Un conflicto, un fallo de integridad o un cambio del expediente o registro la dejan abierta.
- **Fase ajena abierta:** `reconcile_required` sin mirar Git, aunque coincida.
- **Coste aceptado por el dueño.** Un proceso que muere observando, o un testigo que no responde al cerrar o confirmar, deja la fixture en cuarentena permanente. Prima la consistencia: las fixtures son desechables.
- **Contrato para un testigo real.** Abrir, cerrar y confirmar la fase son operaciones atómicas condicionadas al propietario. Para un destino Git real, la marca debe vivir en ese destino.
- **Lecturas.** `.raw()` no tiene soporte en la base de continuidad.

Pruebas, mutación y límites: [informe H42.1](../auditorias/h42/informe-h42-1.md).
