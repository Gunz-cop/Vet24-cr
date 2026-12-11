# H41 · Consolidación técnica de F4 tras la revisión parcial

**Autoría:** equipo implementador, 2026-12-10. **No es una auditoría independiente** ni acepta F4.
**Candidato:** `e1bd6b24630a759677641c53418cca41ed07ddc0` (`fix/h40-f4-continuidad-invariantes`).
**H-11 abierta. `authorization: not_granted`.**

Documentos hermanos: [plan H42](plan-h42.md) · [propuesta LAB-05](../../f4/propuesta-lab-05.md).

## 1. Estado

**F4 no está aceptado para LAB-05.** La revisión independiente H41 quedó parcial y sin dictamen final, pero reprodujo dos defectos P1 en el coordinador Git. H40.1 los daba por cerrados: ese cierre queda sin efecto para H39-03 y H39-04.

| Elemento | Estado |
| --- | --- |
| Rama y SHA | Local y remoto coinciden en `e1bd6b2`. 190 commits sobre `main` (`c482c8d`), sin PR. |
| CI [48100928766](https://github.com/Gunz-cop/Vet24-cr/actions/runs/48100928766) | Aprobada en Linux: 780/780 unitarias, 100/100 de paridad D1, 5/5 del Worker, 115 e2e y 11 omitidas. Los P1 no los cubría ninguna prueba de esa CI. |
| H41 | Parcial. 2 P1, 1 P2 y 2 equivalencias de mutación refutadas. |
| Laboratorio | `laboratorio` en `d51a3c9`. LAB-04.9.1 (`b983fdb`) tiene sus dos CI aprobadas, pero el [PR #66](https://github.com/Gunz-cop/Vet24-cr/pull/66) sigue en borrador y sin fusionar. Su informe da GO local y NO-GO para desplegar. |

## 2. Trazabilidad H39 → H40 → H41

| Requisito | Código | Pruebas H40 | Resultado H41 | Estado actual |
| --- | --- | --- | --- | --- |
| H39-01 Unicidad editorial | `core.ts` (`supersedes`, binding v2) | E01–E04 | Sonda invertida aprobada | Corregido, pendiente de dictamen |
| H39-02 Respaldo integral | `continuity.ts`, migración 0011 | C02–C04, W01, K01 | Sonda invertida y sobres inválidos aprobados | Corregido, pendiente de dictamen |
| H39-03 Despacho único | `git-reconciliation.ts`, testigo | C05, C06, K02, C11 | Aprobada con testigo conservado. **P1-A** si se pierden base y testigo | **Reabierto** |
| H39-04 Cuarentena tras compensación fallida | `settle`, testigo | G01, K03 | Aprobada con un solo fallo. **P1-B** si fallan compensación y marca | **Reabierto** |
| H39-05 Evidencia Git perdida o ABA | `settle`, testigo | G02–G04 | Sonda invertida aprobada | Corregido, pendiente de dictamen |
| H39-06 CAS del registro | `d1Registry.set` | R01, R02 | Sonda invertida aprobada | Corregido, pendiente de dictamen |
| H39-07 D15 y confirmaciones | `d1Storage.commit` | M01, C07 | Sonda invertida aprobada | Corregido, pendiente de dictamen |
| Lectura dentro del lote de estado | `continuityDatabase` | C04, C10 | **P2 (C4)** en `.raw()` | **Abierto** |
| Equivalencias de mutación | Campaña H40 | — | BK-04 y CN-03 **refutadas** | 2 sin prueba en la suite; 9 sin revisión independiente |

## 3. Qué muestra el código

Lo que sigue es lectura del código. No se repitió ninguna sonda de H41.

**P1-A · Despacho único.** El derecho de envío solo existe en el testigo. Si se pierden base y testigo, `witness.fixture()` y `journal.get()` devuelven `null`, y el coordinador trata la fixture Git ya usada como nueva. La ref se deriva del UUID, así que el CAS de Git solo frena el mismo UUID. La prueba C11 reutiliza el mismo UUID y por eso no lo vio.

*Implicación:* la prueba de uso debe vivir **en el destino del efecto**, además de en el testigo. Es válido también para producción: el destino Git tendrá que conservar una marca propia.

**P1-B · Cuarentena.** `settle` abre la fase `observing`, pero ninguna decisión la lee: solo se escribe. `negative()` descarta el error si el testigo no responde, y la compensación también. Con ambos fallos, el diario conserva `verified` y la siguiente ejecución confirma.

*Implicación:* la fase de observación debe bloquear por sí misma y solo puede cerrarla quien la abrió.

**Variante añadida por esta revisión, sin reproducir.** La fase solo se abre si hubo una confirmación previa (`everVerified`). En la **primera** observación tras el envío, una divergencia con los mismos dos fallos no deja ningún rastro: el diario sigue en `ref_pending` y una ref repuesta se confirmaría. La corrección debe abrir la fase siempre que hubo envío, no solo en el caso que reprodujo H41.

**P2 · `.raw()`.** Verifica la continuidad y después lee en otra petición. Ningún módulo de F4 lo usa, así que basta con rechazarlo, como ya se hace con `exec`, `dump` y `withSession`.

**Equivalencias.** En BK-04 y CN-03 el código actual es correcto; lo erróneo era la justificación. Faltan dos pruebas en la suite. Las otras nueve equivalencias no deben citarse como revisadas.

**Alcance de los P1.** Ambos están en el coordinador Git simulado. No afectan a producción ni al laboratorio desplegado, donde F4 no existe.

## 4. Preparación funcional

Se probó en una copia desechable de `b983fdb` a la que se añadieron solo los módulos de F4. No se modificó ninguna rama. Entorno: Windows y Node 26.14; la referencia del proyecto es Node 24.

| Comprobación | Resultado |
| --- | --- |
| Recorrido sintético completo: motor → expediente → cola → decisión → propuesta → coordinador → respaldo → restauración | Aprobado: `verified`, `authorization: not_granted`. Siete candidatos, tres publicables. |
| Flujo editorial, expediente y paridad sobre D1 local | 32/32 |
| Tipos (`npm run check`) | 0 errores |
| Build experimental y frontera del motor, en fuentes y en el paquete | Aprobados: el motor no entra en el artefacto |
| Flujo editorial, expediente, frontera y D1, suite simulada | 24/47. 22 fallos son de rutas de Windows y aparecen igual en la rama F4; 1 es una incompatibilidad real (§5, punto 3) |

El recorrido editorial está listo para un laboratorio local. El coordinador no, hasta cerrar H42.

**Límites funcionales que condicionan LAB-05:**

- El expediente admite **64 sedes** (`maxDossiers`) y el catálogo tiene **112**. LAB-05 debe usar un subconjunto.
- Cada fixture Git admite **una sola operación** en toda su vida.
- Solo `web`, `facebook` e `instagram` llegan a una propuesta. Teléfono, WhatsApp, provincia y ubicación quedan como revisión privada.
- Cada operación del expediente tardó unos 0,57 s, estable entre 1 y 60 expedientes. El coordinador tardó 6,5 s, con un lease de 20 s.

## 5. Trabajo pendiente estrictamente necesario

**Antes de integrar (H42):** P1-A, P1-B con su variante, P2, dos pruebas de mutación, reapertura de fixtures en Windows, corrección documental y revisión independiente. Detalle en el [plan H42](plan-h42.md).

**Al integrar (primer incremento de F4 en el laboratorio):**

1. Añadir `parse5` 8.1.1 y `yaml` 2.9.0 como dependencias de desarrollo.
2. Situar la migración 0003 fuera de `migrations/`. El laboratorio aplica toda esa carpeta, y 0003 prohíbe su aplicación remota sin revisión previa.
3. Adaptar la prueba H37 que exige un `wrangler.toml` sin cron: el laboratorio hereda el cron de `main`. Debe comprobar `wrangler.laboratorio.toml`.
4. Ejecutar las pruebas de F4 en un trabajo de CI propio.

## 6. Criterios de aceptación de F4 actualizados

F4 se acepta para LAB-05 solo si **todos** se cumplen sobre un mismo SHA.

| Nº | Criterio | Estado en `e1bd6b2` |
| --- | --- | --- |
| A1 | Una fixture Git recibe como máximo un `stageRef` en toda su vida, con cualquier UUID, aunque se pierdan base y testigo y aunque la llamada no deje ref | **No cumple** (P1-A) |
| A2 | Una observación iniciada y no resuelta bloquea toda confirmación posterior, también tras la primera observación y con fallo doble de persistencia | **No cumple** (P1-B) |
| A3 | Toda lectura cubierta sale del mismo lote que la prueba de estado, o se rechaza | **No cumple** (P2) |
| A4 | H39-01, 02, 05, 06 y 07 conservan sus oráculos invertidos | Cumple en las sondas H41; falta dictamen |
| A5 | Cero supervivientes no equivalentes y equivalencias revisadas por un tercero | **No cumple**: 2 refutadas y 9 sin revisar |
| A6 | CI oficial en Linux aprobada sobre el SHA exacto | Cumple; debe repetirse en el SHA de H42 |
| A7 | Completadas las comprobaciones que H41 dejó abiertas | Pendiente |
| A8 | El motor no es alcanzable desde el Worker ni aparece en el paquete | Cumple |
| A9 | La documentación no afirma más de lo probado | Anotado aquí; se cierra en H42 |
| A10 | Dictamen independiente favorable de quien no implementó | Pendiente |

Toda respuesta del coordinador lleva `authorization: not_granted`. Cumplir A1–A10 habilita experimentación local; no cierra H-11 ni autoriza publicar.

## 7. Verificaciones que requieren aceptación independiente

- Dictamen final sobre H39-01 a H39-07.
- Corrección de P1-A, P1-B y la variante de primera observación.
- Las nueve equivalencias restantes: B08, K02, D02, RS-03, RS-06, DC-06, DC-08, SU-07 y SU-09.
- Lo que H41 dejó sin terminar: campaña dirigida, reapertura física de Miniflare, exclusiones, pérdida de objetos, arranque y fallos de cercado.

## 8. Evidencia H41

La evidencia original no se modificó ni se copió al repositorio. Sus 30 archivos quedan identificados por SHA-256 en [evidencia-h41.sha256](evidencia-h41.sha256), con rutas relativas a `evidencia-h41/`. Se recomienda que el dueño o el revisor la archive en una rama de auditoría propia, como se hizo con H39.

Dos precisiones para quien la lea:

- `sondas-h41.tap` (2 aprobadas, 7 fallidas) es una ejecución anterior a la última edición de las sondas. El resultado que cita el informe es `h41-matriz.tap` (7 aprobadas, 2 fallidas, los dos P1). El informe no explica la diferencia; conviene que el revisor la aclare.
- La reproducción dirigida de la mutación se interrumpió: solo hay un archivo de control, sin veredictos.
