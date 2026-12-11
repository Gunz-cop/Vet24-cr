# H42.1 · Informe del mantenimiento correctivo de F4

**Autoría:** equipo implementador, 2026-12-10. **No es una revisión independiente ni acepta F4.**
**Rama:** `fix/h42-1-f4-correctivo`, desde `e1bd6b24630a759677641c53418cca41ed07ddc0`.
**H-11 abierta. `authorization: not_granted`.**

Los dos P1 y el P2 de la [revisión parcial H41](../h41/consolidacion-h41.md) tienen corrección y regresión. F4 sigue **sin aceptar para LAB-05** hasta el dictamen de H42.2.

## 1. Correcciones

| Hallazgo | Qué cambia | Regresión |
| --- | --- | --- |
| **P1-A** · segundo envío al perder base y testigo | La fixture Git guarda una marca irreversible, reclamada antes de enviar. Con marca, otro UUID no reserva, no escribe objetos y no envía. | R01–R07 |
| **P1-B** · confirmación tras evidencia adversa no registrada | Tras el envío, cada intento observa dentro de una fase propia. Solo él puede cerrarla, y no la cierra si vio evidencia adversa. | R08, R10–R12 |
| **Variante de P1-B** · primera observación | La fase se abre también antes de cualquier confirmación. | R09 |
| **P2** · `.raw()` | Se rechaza con `continuity_required`. No tenía consumidores. | R13 |
| **BK-04, CN-03** | Solo pruebas. El código que protegen ya era correcto. | R14, R15 |
| **Reapertura en Windows** | Se normaliza el separador de rutas de Git. | 3 pruebas H38 |

La consolidación H41 daba la variante por deducida. Ahora está **reproducida**: sobre el código anterior, R09 obtenía `verified` tras una divergencia perdida en la primera observación.

Alcance: `git-fixtures/ports.ts`, `git-fixtures/local.ts`, `dossier/git-reconciliation.ts` y `dossier/continuity.ts`. Sin migraciones, sin cambios en el sobre de respaldo, en `src/` ni en el Worker. Fuera de la lista prevista solo cambia `ci.yml`, que añade la rama a los disparadores para poder obtener la CI pedida. En las pruebas H40, `W01` adapta una llamada a la firma nueva; sus aserciones se conservan.

## 2. Verificación del implementador

R01–R13 fallaron antes de su corrección y pasan después. El fallo previo demuestra el defecto en R01, R02, R05, R06 (dos envíos), R09 (`verified` indebido) y R13. En R04, R08 y R11 se debía en parte a que la operación o el campo nuevos aún no existían; a esos los respalda la mutación. R14 y R15 cubren código que ya era correcto.

| Comprobación | Resultado |
| --- | --- |
| [CI oficial 48693722769](https://github.com/Gunz-cop/Vet24-cr/actions/runs/48693722769), Linux, Node 24, sobre `fb1f70a` (todo el código del candidato) | Aprobada: 795/795 unitarias, 100/100 de paridad D1, 5/5 del Worker, e2e 114 aprobadas, 11 omitidas y 1 inestable que pasó al reintentar |
| Regresiones H42, Windows | 15/15 |
| H38 y H40, Windows, tras C2 | 59/59. Antes fallaban 3 por la reapertura |
| Tipos y fronteras de motor y runtime | Aprobados |
| Mutación dirigida: 31 mutantes de las líneas nuevas, más BK-04 y CN-03 | 33 muertos, 0 supervivientes ([resultado](mutacion-resultado.json)) |

Los commits posteriores a `fb1f70a` solo añaden documentación y evidencia. La CI del SHA final se comunica al entregar.

## 3. Requisitos y validación pendiente

| Nº | Criterio ([H41 §6](../h41/consolidacion-h41.md#6-criterios-de-aceptación-de-f4-actualizados)) | Estado en H42.1 | ¿Falta validación independiente? |
| --- | --- | --- | --- |
| A1 | Un envío por fixture | Corregido y probado | **Sí** |
| A2 | Una observación sin resolver bloquea | Corregido y probado | **Sí** |
| A3 | Lecturas dentro del lote verificado | Corregido y probado | **Sí** |
| A4 | H39-01, 02, 05, 06 y 07 | Sin cambios de diseño; sus pruebas pasan | **Sí**, dictamen |
| A5 | Mutación sin supervivientes | BK-04 y CN-03 muertos; mutación dirigida de lo nuevo | **Sí**, nueve equivalencias de H40 |
| A6 | CI oficial | Aprobada (§2) | No |
| A7 | Comprobaciones abiertas de H41 | No abordadas aquí, por decisión de alcance | **Sí** |
| A8 | El motor no llega al Worker | Frontera aprobada | No |
| A9 | Documentación ajustada a lo probado | Corregida | **Sí**, lectura |
| A10 | Dictamen independiente | Pendiente | **Sí** |

**Puntos que conviene atacar en H42.2:**

1. `stageRef` termina sin error y la primera observación ya no ve la ref, o ve la rama sin su recibo. El coordinador lo trata como incierto, no como pérdida, y cierra la fase. H40 fijó así el caso sin recibo cuando el envío falla; con un envío confirmado es discutible.
2. Reposición simultánea de rama y recibo después de ese caso.
3. Las mutaciones H40 sobre `consumeDispatch`, `beginObservation` y `markVerified` cambiaron de texto. La selección equivalente está en `mutacion.mjs`; la campaña de 269 no se repitió.

Las sondas de H41 no se ejecutaron ni se modificaron. La interfaz que usan se mantiene: `observing` sigue siendo un booleano.

## 4. Límites que permanecen

- **Cuarentena permanente.** Un proceso que muere observando, o un testigo que no responde al cerrar o confirmar la fase, inutiliza su fixture. Coste aceptado por el dueño.
- **La marca vive en el directorio de la fixture.** No protege frente a una copia o restauración de ese directorio, a quien pueda escribir en él ni a un corte de energía antes de llegar al disco.
- **Ventana física D1–Git.** Una revocación tras la última guarda puede coincidir con la creación de la ref. Nunca se confirma, pero la ref existe.
- Testigo en memoria, clave pública de prueba y D1 local. Nada de esto se observó en servicios remotos.

## 5. Siguiente paso

H42.2: revisión por alguien que no haya implementado H40 ni H42.1, sobre el SHA exacto y según el [plan](../h41/plan-h42.md#h422--revisión-independiente). La [propuesta de LAB-05](../../f4/propuesta-lab-05.md) ya se apoya en el contrato del PR #67; no se ha integrado nada.
