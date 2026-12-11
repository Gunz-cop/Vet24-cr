# H40.1 · Riesgos residuales de la continuidad integral F4

Complemento de [implementacion-h40.md](implementacion-h40.md) §6. Todo lo descrito vale **solo para el fixture local** (Miniflare, repositorios Git temporales, testigo en memoria). H-11 abierta; `authorization: not_granted`. Ningún punto autoriza F5.

## 1. Información de 0003 dentro y fuera del manifiesto integral

| Tabla 0003 | ¿Componente? | Qué conserva el sobre integral | Consecuencia |
| --- | --- | --- | --- |
| `admin_link_retirements` | **Sí** (clave `slug,field,scope,value_sha256`) | Toda fila: alcance `href`/`host`, hash del valor, motivo, referencias opacas, `recorded_at`. | Un valor retirado por 0003 sigue retirado tras restaurar (C02-C03) y su borrado o alta fuera del protocolo bloquea la continuidad (C04). Es la única tabla 0003 que el núcleo del expediente consulta (vía `d1Registry`). |
| `admin_link_review_events` | **No** | Nada. | Ver abajo. |

Por qué los eventos de revisión quedan fuera: ningún módulo del expediente, del registro ni del coordinador Git los lee (solo `src/lib/admin/link-review-store.ts`, para los recibos de publicación 0004–0008, que no forman parte del fixture). Consecuencias, explícitas:

- Una restauración integral **pierde el historial de revisiones** 0003 del almacén restaurado, incluido el bit `has_negative` (hallazgo adverso confirmado en el historial de un snapshot). Lo que decide en el expediente, el retiro, sí se conserva.
- Un alta, borrado o cambio de `admin_link_review_events` fuera del protocolo **no se detecta**.
- Condición para F5 (no autorizado): o los eventos de revisión pasan a ser componente (y la escritura `appendLinkReview` pasa por el protocolo), o el flujo de publicación 0004–0008 debe negarse sobre cualquier base restaurada. Hoy no hay escritor real ni publicación.

`sqlite_sequence` tampoco es componente: tras restaurar, los `AUTOINCREMENT` continúan desde el máximo restaurado (SQLite lo recalcula al insertar con clave explícita), lo que no afecta al resumen.

## 2. Exclusión de la auditoría del expediente (`dossier_audit`)

- **Qué es:** registro de operaciones con código fijo (`op`, `outcome`, `role`, hora). Ninguna regla, proyección ni decisión lo lee; solo `store.audit()` lo expone.
- **Por qué no es componente:** las operaciones *rechazadas* también se auditan, y lo hacen sin transición (`AUDIT_ONLY` pasa por fuera del protocolo en `continuityDatabase`): si fuera componente, cada rechazo movería el punto o rompería la continuidad, y un rechazo de continuidad no podría auditarse.
- **Consecuencias:** (a) la restauración integral no lleva la auditoría del almacén de origen: el destino empieza con la de la restauración en adelante; (b) un borrado o alta selectiva en `dossier_audit` no se detecta; (c) el registro de auditoría de una operación **aceptada** sigue escribiéndose en el mismo lote que el commit (H37), de modo que no hay commit sin su auditoría dentro de un mismo almacén.
- **Riesgo:** pérdida de trazabilidad forense, no de corrección de estado. Para F5 la auditoría debería ir a un sumidero externo de solo anexado.

## 3. Diferencias contractuales entre el almacén simulado y D1

| Aspecto | Simulado (memoria) | D1 de continuidad |
| --- | --- | --- |
| Capa de continuidad, testigo, sobre integral | No existe | Sí (`continuity.ts`) |
| Coordinador Git | No puede construirse (exige `ContinuityStore`) | Sí |
| Restauración documental (formato 3) | Marcada: lectura/anexo sí, proyección `continuity_required` (W01) | Igual, y la marca persiste en la base y sobrevive a reabrir (W01) |
| Reemplazo del registro | `set` síncrono en un solo hilo: atómico por construcción; revisión = contador | CAS sobre la revisión + id de transición (R01, R02) |
| 0003 | No existe | `admin_link_retirements` componente; eventos de revisión fuera |
| Confirmaciones para un resultado incierto | Mapa en memoria sin recorte | Ventana de 1024 por defecto; completo en el almacén de continuidad |
| Fallos de almacenamiento | Inyectados por el arnés | Respuesta perdida real de lote Miniflare (`faultyD1`) |

Regla compartida: el núcleo (`core.ts`) y el servicio (`service.ts`) son el mismo código para los dos; las reglas del expediente se prueban en ambos (paridad H37, 100/100 en CI). Lo que el simulado **no** prueba es la continuidad: toda afirmación de continuidad, respaldo integral o despacho único se apoya solo en D1 local.

## 4. Replay de `supersedes` sin la revisión histórica del registro

Qué garantiza `validateExportBody` al reconstruir un respaldo (documental o como parte de una fila sellada):

1. `supersedes` solo aparece en una aprobación, ordenado, sin repetir, sin incluir su propio candidato (`validateEntry`);
2. cada identificador sustituido es una aprobación **propia y efectiva** del **mismo campo** anterior en el historial;
3. toda aprobación propia efectiva del mismo campo está en `supersedes` (si no, el respaldo es inválido);
4. el binding v2 cubre el conjunto, de modo que cambiarlo exige volver a firmar.

Qué **no** garantiza: que, en la revisión del registro vigente al decidir, las aprobaciones sustituidas estuvieran de verdad enmascaradas por un retiro. El replay no tiene esa revisión (el formato documental no lleva el registro). Un historial así solo puede producirse con la clave de integridad: el núcleo nunca lo genera (sin retiro, `planAppend` responde `conflicting_approval`). Con la clave **pública** de fixture cualquiera puede producirlo; por eso el fixture no autentica nada frente a un atacante.

Impacto acotado aun en ese caso: se mantienen la unicidad (una aprobación efectiva por campo; dos fallan cerradas), la no-reviviscencia (una sustituida no vuelve sin decisión explícita) y los retiros vigentes (la proyección consulta el registro actual y `value_retired` sigue aplicándose). Lo único que un respaldo falsificado puede elegir es **cuál** de dos aprobaciones propias del mismo campo queda efectiva. En el sobre integral el registro sí viaja, pero tampoco se reejecuta la decisión contra la revisión histórica.

## 5. Cobertura exacta de E02, E04, G04 y C08

| Caso del relevo | Cubierto en H40 | Cubierto fuera de H40 | No cubierto |
| --- | --- | --- | --- |
| **E02** competidor efectivo; hallazgo posterior; reaprobación explícita | Conflicto conservado (`E02-E03`); reaprobación tras rechazo con `expectedRevision` (`E01`); reaprobación de un valor retirado o con revisión obsoleta rechazada (`E04`) | Invalidación por hallazgo posterior: H33-02/H33-02b (`h34-correcciones`), en simulado y D1 | La combinación hallazgo posterior **sobre una aprobación que sustituyó a otra** (el reductor es el mismo; no hay caso conjunto) |
| **E04** carrera aprobación/retiro propio o 0003 con CAS | `E04`: carrera real (ambas en vuelo) y orden forzado aprobación→retiro, por registro propio y por 0003; escritura con revisión obsoleta rechazada (`revision_conflict` / `value_retired`) | — | En local la carrera siempre resolvió retiro-primero; el orden contrario se fuerza de forma determinista, no por carrera |
| **G04** `tip_only` inicial, respuesta perdida, revocación entre la última guarda y Git | `tip_only` sin negativo (`G02-G03`, bloque 4); otra punta o recibo sin punta en la primera observación tras el envío: negativo `ref_diverged` (`K03`); respuesta perdida de `stageRef` con un solo envío (`C05`); revocación entre `preflight` y `stageRef` (`G04`): un envío, `dossier_or_registry_changed`, cuarentena que no levanta al limpiar el retiro | H38 (ventana física heredada) | La ventana física entre la última guarda D1 y la transacción Git **no se puede cerrar** localmente: la ref llega a crearse; lo que se garantiza es que nunca se confirma |
| **C08** cortes y fallos del protocolo | Respuesta de lote perdida **después** de aplicar (adopción) y **antes** de enviar (cercado); fallo del testigo en `finalize` con reconciliación explícita (`C08`); rechazo definitivo de una sentencia del lote con abort (`G01`, lote con NULL inyectado); secuencia movida bajo el lote entre `verify` y su envío: la guarda lo rechaza sin aplicar nada y sin confirmar el testigo (`K01`); escritura cubierta que mueve la propia fila de continuidad: nunca se confirma como un paso y `reconcile()` la bloquea (`K01`) | — | Corte entre cada sentencia individual del lote (D1 aplica el lote de forma atómica: solo hay antes o después); fallo de `verify`; reinicio del proceso entre `prepare` y el lote seguido de cercado vía `reconcile()` (solo se prueba la adopción) |

## 6. Pérdida simultánea de la base y del testigo

> **Nota H41 (2026-12-10).** El tercer punto solo vale si se reutiliza el mismo UUID, que es lo que prueba `C11`. Con otro UUID, el coordinador de H40 envía una segunda ref (P1-A). H42.1 añade una marca dentro de la fixture Git que lo impide; sus límites están en el [informe H42.1](../h42/informe-h42-1.md#4-límites-que-permanecen). Ver [consolidación H41 §3](../h41/consolidacion-h41.md).

Probado en `C11`:

- Con base vacía y testigo nuevo, abrir la identidad antigua da `continuity_required`: nada se reconstruye implícitamente.
- Una génesis nueva **con la misma identidad** en un testigo nuevo es indistinguible de una primera génesis (ADR-F4-004 §3) y se acepta: es el límite declarado.
- Aun así, el coordinador sobre la fixture Git ya usada **no llama a `stageRef`**: la preparación observa la ref ya existente y responde `reconcile_required` (`conflict`); ninguna referencia se crea ni se mueve. La defensa final es el CAS nativo de Git (`create`), no el testigo.
- Lo que se pierde sin remedio: las marcas del testigo (despacho consumido, `everVerified`, negativos) y cualquier efecto confirmado que no esté en Git. Para F5, el testigo debe ser durable e independiente de la base.

## 7. Crecimiento y retención del historial completo de confirmaciones

- **Qué crece sin recorte en el almacén de continuidad:** `dossier_commit_log` (una fila por commit: versión + sello hexadecimal de 64 caracteres, unos 100 bytes con la sobrecarga de JSON), `dossier_registry_events`, `dossier_registry_transitions` (una por reemplazo), `dossier_git_fixture_events`.
- **Por qué no se recorta:** recortar la ventana devolvería `commit_outcome_unknown` a una confirmación antigua (H39-07/C07). No hay política de retención; ningún proceso compacta.
- **Coste:** cada lectura y escritura cubierta lee **todos** los componentes en la consulta de estado y recalcula el resumen. El coste por operación es lineal en el tamaño total del almacén (incluido el historial). Orden de magnitud: 10 000 commits ≈ 1 MB solo de historial de confirmaciones en cada consulta de estado. Aceptable en fixture; **no** apto para un almacén real.
- **Límites no medidos:** tamaño máximo de respuesta y de lote de D1 local frente a un almacén grande (la restauración integral es un único lote).
- Condición para F5 (no autorizada): resumen incremental o por componente con encadenamiento (p. ej. hash encadenado del historial) y una política de retención que conserve la prueba de confirmación sin la fila completa.
