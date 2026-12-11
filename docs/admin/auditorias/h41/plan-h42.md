# H42 · Mantenimiento correctivo de F4 y revisión independiente

**Estado:** H42.1 autorizado e implementado el 2026-12-10 ([informe](../h42/informe-h42-1.md)). El dueño lo da por completado como implementación correctiva, pendiente de aceptación independiente. H42.2 pendiente: la gestiona la coordinación del proyecto. [Limitaciones conocidas](../../f4/limitaciones-conocidas.md).
**Base:** `e1bd6b24630a759677641c53418cca41ed07ddc0` más la documentación H41.
**H-11 abierta. `authorization: not_granted`.**

Origen: [consolidación H41](consolidacion-h41.md). El objetivo es cumplir los criterios A1–A10 con el menor cambio posible. H42 no añade funciones, no integra F4 en el laboratorio y no toca `main`, `laboratorio`, Cloudflare ni datos reales.

| Fase | Responsable | Salida |
| --- | --- | --- |
| **H42.1** Corrección | Implementador | SHA candidato con CI aprobada |
| **H42.2** Revisión | Alguien que no implementó H40 ni H42.1 | Dictamen sobre ese SHA exacto |

## H42.1 · Correcciones

### C1 · Marca de uso en la propia fixture Git (P1-A)

- Dos operaciones nuevas en `GitTarget`: leer la marca y reclamarla (`claimDispatch(operationId)`).
- La marca es un archivo en el directorio de la fixture, creado en modo exclusivo, igual que `vet24-fixture-id`. No se borra nunca y sobrevive a `reopenLocalGitFixture`. Un archivo evita alterar las refs que comparan las pruebas actuales.
- Orden del envío: consumir el derecho en el testigo → reclamar la marca → diario a `ref_pending` → `stageRef`.
- Marca presente sin fila en el diario: `reconcile_required`, antes de escribir objetos y con cualquier UUID.
- Reclamación sin respuesta: no se envía y la fixture queda gastada.

Si se pierden base, testigo y fixture a la vez, desaparecen también las refs: es una fixture nueva y no hay duplicado posible.

### C2 · Fase de observación con propietario (P1-B y variante)

- Cada ejecución genera un identificador propio. `beginObservation` lo registra y falla si ya hay una fase abierta de otra ejecución.
- La fase se abre **siempre que hubo envío**, no solo si hubo confirmación previa.
- Solo el propietario la cierra, en dos casos: verificación completa, o resultado incierto sin evidencia adversa (por ejemplo, Git no disponible).
- Si correspondía registrar un negativo y el testigo no lo confirmó, la fase queda abierta.
- Una fase ajena abierta produce `reconcile_required` aunque Git coincida.
- Se conserva el orden actual: el negativo del testigo y la observación del diario se evalúan antes que la fase, para que K03 siga fijando `ref_diverged`.

**Coste aceptado:** un proceso que muere mientras observa deja su fixture en cuarentena permanente. Es razonable en el laboratorio, donde las fixtures son desechables. Hoy ese caso se recupera; con H42 no.

### C3 · Lectura `.raw()` (P2)

Rechazarla con `continuity_required`. No tiene consumidores en F4.

### C4 · Pruebas de mutación

Añadir una prueba para BK-04 (otra etiqueta de clave con la misma clave) y otra para CN-03 (guarda residual en un punto atestiguado). Reclasificar ambas como muertas. No se toca el código que protegen.

### C5 · Reapertura en Windows

`reopenLocalGitFixture` compara rutas con `/` y `\` sin normalizar y falla en Windows. LAB-05 se ejecutará en un equipo Windows, y C1 necesita probar la reapertura. La corrección ya está descrita en el [informe H40 §4](../h40/implementacion-h40.md).

### C6 · Documentos

Sustituir las afirmaciones de «un envío por fixture» y «cerrado» en el informe H40, los riesgos residuales §6, ADR-F4-004, el contrato §8, el registro de seguridad y el comentario de cabecera de `git-reconciliation.ts`. Las pruebas y evidencias H39 y H41 no se modifican.

### Archivos previstos

`git-fixtures/ports.ts`, `git-fixtures/local.ts`, `dossier/git-reconciliation.ts`, `dossier/continuity.ts`, pruebas y documentos. Sin migraciones SQL, sin cambios en el sobre de respaldo (el testigo no se exporta) y sin cambios en `src/`. Si una corrección obliga a salir de esa lista, se detiene y se consulta.

### Regresiones exigidas

| Prueba | Comprueba |
| --- | --- |
| R42-1 | Pérdida de base y testigo con UUID distinto: un solo `stageRef` y una sola ref |
| R42-2 | `stageRef` falla sin dejar ref: un UUID nuevo tampoco envía |
| R42-3 | Reclamación sin respuesta: no se envía |
| R42-4 | Reapertura de la fixture: la marca se conserva, en Linux y Windows |
| R42-5 | Fallo de marca y de compensación tras `verified`, con ref repuesta: no confirma |
| R42-6 | Lo mismo en la primera observación tras el envío |
| R42-7 | Git no disponible y recuperado: el propietario cierra y después puede verificar |
| R42-8 | Fase abierta por otra ejecución: `reconcile_required` |
| R42-9 | `.raw()` rechazada |
| R42-10 | BK-04 y CN-03 |

R42-7 evita que la corrección bloquee la recuperación legítima que H38 ya exige. Vigilar también la prueba H38 de ejecutores concurrentes con generación vencida.

### Orden y cierre

C5 → C1 → C2 → C3 → C4 → C6. Cada corrección en su commit, con la regresión fallando antes y pasando después. La mutación se limita a las líneas nuevas o cambiadas; no se repite la campaña de 269.

H42.1 termina con CI oficial aprobada y SHA comunicado. **No termina con F4 aceptado.**

## H42.2 · Revisión independiente

El revisor trabaja sobre el SHA exacto con sus propias sondas, sin partir de las pruebas R42.

1. Repetir las dos sondas P1 de H41 y la de `.raw()` con los oráculos intactos.
2. Probar la variante de primera observación y buscar otros caminos a un segundo envío o a un negativo perdido.
3. Comprobar que C2 no permite cerrar una fase ajena ni bloquea la recuperación legítima.
4. Revisar las nueve equivalencias restantes.
5. Completar lo que H41 dejó abierto (consolidación §7).
6. Emitir dictamen por hallazgo H39 y uno global para LAB-05 local.

Un P1 nuevo o reproducido devuelve el candidato a H42.1. El implementador no puede sustituir este paso.

## Decisiones del dueño

1. Autorizar H42.1 con este alcance.
2. Aceptar el coste de C2: cuarentena permanente de una fixture cuya observación se abandona. Recomendado.
3. Designar al revisor de H42.2. **Asumida por la coordinación del proyecto el 2026-12-10.** El revisor de H41 puede continuar: declaró no haber participado en H40, y basta con que no escriba correcciones.
