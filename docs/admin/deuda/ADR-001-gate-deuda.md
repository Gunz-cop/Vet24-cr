# ADR-001 — Gate de deuda de fichas: bootstrap verificable y validador de confianza

- **Estado:** propuesto. Implementado y probado; **no activo**. No añade workflows ni cambia la protección remota de ramas.
- **Revisión 2 (2026-11-29):** endurecimiento previo a la aprobación de #57. Ver D8 a D12.
- **Fecha:** 2026-11-29.
- **Base:** `67861200861bab1d48e8f92e0870f846a5c7929e` (#53).
- **Responde a:** los hallazgos H-01 a H-09 de la [auditoría independiente](../../auditorias/motor-fichas/revision-independiente/informe.md) (PR #56, que se conserva como registro).
- **Requisitos:** #28 §3.2 y §12.7.
- **Fuera de alcance:** fichas, evidencia, reconciliación, privacidad e identidad por sucursal (línea paralela), y #46.

## Contexto

Al auditar, el contrato puro funcionaba bien, pero había cuatro problemas:

- No existía una vía legítima para el bootstrap (H-02).
- El gate ejecutaba el validador de la propia PR (H-01).
- El ledger aceptaba JSON ambiguo (H-06) y fechas sub-segundo (H-07).
- La revisión territorial bloqueaba sin salida (H-05).

Además, varias pruebas pasaban por motivos ajenos al caso que nombraban (H-04).

## Decisiones

### D1. El modo se deriva del estado comprometido, nunca de un flag (H-02)

`validateGate` (`scripts/clinics/data-debt.ts`) no recibe opciones. El modo sale de lo que hay en Git:

- **steady:** la merge-base tiene ledger. Solo se admite retirar entradas.
- **bootstrap:** la merge-base no tiene ledger y head sí. Se acepta solo si se cumplen **todas** estas condiciones, comprobadas mecánicamente:

| Condición | Error si falla |
| --- | --- |
| Ningún commit alcanzable desde la merge-base ha contenido el ledger. Si se borra en main y se recrea, sería una prórroga encubierta. | `bootstrap_already_used` |
| La PR solo cambia `docs/admin/data-debt.json` | `bootstrap_scope:<ruta>` |
| `baselineCommit` es la merge-base | `bootstrap_baseline_commit` |
| Las entradas son **exactamente** los candidatos eximibles de la merge-base: mismo slug, regla y `recordSha256` | `bootstrap_extra_entry`, `bootstrap_missing_entry`, `bootstrap_hash` |
| `createdAt === generatedAt` en todas | `bootstrap_created_at` |
| La merge-base tiene una regla explícita de CODEOWNERS para el ledger y cada `owner` figura en ella | `bootstrap_requires_codeowners`, `bootstrap_owner_not_codeowner` |
| Cualquier error no eximible de la base sigue bloqueando | `unwaived:*` |

La aceptación humana es la revisión obligatoria de CODEOWNERS, no un label ni un flag. `debt-bootstrap-draft.ts` imprime un borrador canónico y no escribe archivos. Todos los valores que requieren decisión (owner, fechas, razón, `reviewRef`) son argumentos explícitos. El gate vuelve a derivar el inventario, así que el borrador no tiene autoridad.

**Limitación:** la existencia de `reviewRef` y la identidad real del `owner` no se comprueban sin red. Las garantiza la revisión de CODEOWNERS.

### D2. El validador que juzga una PR es el de la merge-base (H-01)

`trusted-debt-gate.ts` funciona así:

- Crea un `git worktree` de la merge-base y ejecuta **su** `validate-debt.ts` contra los objetos de head. La PR se lee como datos y su código no se ejecuta.
- Informa de `protectedPathsChanged` y `codeownerReviewRequired`. Las rutas protegidas coinciden con la propuesta de CODEOWNERS (lo comprueba una prueba).
- Si la base aún no tiene validador, falla cerrado con `trusted_validator_missing`.

El workflow propuesto (`propuesta-workflow-debt-gate.yml`) usa `pull_request_target`:

- Ejecuta el workflow de la rama por defecto.
- Hace checkout de la base, trae la PR con `git fetch` solo como objetos y luego hace checkout de la **merge-base**. Instala con `npm ci --ignore-scripts` desde el lockfile de esa misma revisión (D11).
- Sin secretos y con permisos `contents: read` y `statuses: write`. Publica un estado de commit (D9).

Así la PR no puede modificar ni el workflow ni el validador que la juzga. La prueba Git H-01 lo demuestra: con su propia copia editada, la PR pasa (`status 0`); con el ejecutor de confianza falla con `unwaived:sede:legacy_url:web`.

Un cambio legítimo del validador entra en dos tiempos. Primero lo revisa CODEOWNERS. Una vez en main, pasa a ser el validador de confianza para las PR siguientes. La CI normal (`pull_request`) sigue ejecutando las pruebas de la versión nueva.

### D3. Ledger canónico (H-06)

`parseLedger` exige que el texto sea exactamente `JSON.stringify(datosValidados, null, 2) + "\n"`, con las claves en el orden del schema. Esto rechaza:

- claves duplicadas: el revisor lee la primera y `JSON.parse` usa la última;
- claves reordenadas;
- CRLF;
- la ausencia del salto final.

Se aplica igual al ledger territorial.

### D4. Fechas UTC a segundo exacto y de calendario real (H-07)

Las fechas deben tener la forma `YYYY-MM-DDTHH:MM:SSZ` y sobrevivir al viaje de ida y vuelta por `toISOString`. Así se rechazan `.0009Z`, `.000Z`, `+00:00`, `2026-11-31` y `T24:00:00`. Sin esta comprobación, `Date.parse` desplazaría las fechas inexistentes al día siguiente y aceptaría una vigencia distinta de la escrita.

### D5. Campos de entrada públicos y acotados (H-08)

- `reason` es una sola línea: sin caracteres de control ni U+2028/2029, sin `@`, sin series de 7 o más dígitos (aunque lleven separadores) y sin espacios en los extremos.
- `owner` tiene formato de login de GitHub: sin `--` y sin guion al inicio o al final.

### D6. Revisión territorial: es una resolución con evidencia, no una deuda (H-05)

El parser se deja intacto: `territory_review` sigue siendo un error de la auditoría. Así no se cambia la semántica de `audit-catalog` ni se tocan los componentes de la otra línea.

El gate trata la regla de forma específica. Bloquea con `territory_unreviewed:*` hasta que exista una entrada en `docs/admin/territory-reviews.json` que cumpla:

- `{slug, latitude, longitude, decision: 'verified_outside_reference_box', reason, owner, reviewedAt, reviewRef}`;
- **coordenadas idénticas** a las de la ficha: mover el pin invalida la revisión (`stale_territory_review`);
- un `owner` que figure en la regla de CODEOWNERS de ese archivo, si la entrada es nueva o cambió;
- `reviewedAt` no futuro;
- JSON canónico.

No vence, porque la pertenencia territorial no caduca: lo que la invalida es mover la ubicación. Una revisión de una ficha que ya no la necesita también falla. Es coherente con §3.2 («alarma de revisión… evidencia territorial explícita y revisión humana»). No es una excepción, así que no impide la condición de cierre de I03 («CI total sin excepciones»).

### D7. Diagnóstico estructurado

La CLI siempre emite un objeto JSON:

- Un clon superficial da `gate_exception:shallow_repository: usar checkout con fetch-depth: 0`.
- Los errores de Git se resumen en una línea.
- `expiringSoon` avisa, sin bloquear, de las entradas que vencen en 7 días o menos (H-09). Se propaga al resultado del ejecutor de confianza, a la descripción del estado de commit y al resumen del job (`$GITHUB_STEP_SUMMARY`). El workflow propuesto lo ejecuta además cada lunes.

### D8. Ninguna tubería oculta un fallo (revisión 2, punto 1)

Cada bloque `run:` declara `shell: bash` y empieza con `set -euo pipefail`. No se confía en la shell por defecto: si no se declara `shell`, GitHub usa `bash -e`, sin `pipefail`, y `node … | tee` devolvería el código de `tee`.

La regresión ejecuta el propio bloque del YAML con un `node` simulado que falla. El resultado es `status 1`, y el control sin la línea de `pipefail` da `status 0`, lo que demuestra que la prueba detecta la regresión.

### D9. Check requerido sobre el SHA de la PR: estado de commit explícito (revisión 2, punto 2)

Lo que dice la documentación oficial de GitHub, consultada el 2026-11-29:

| Fuente | Afirmación |
| --- | --- |
| *Events that trigger workflows* | Para `pull_request_target`, `GITHUB_SHA` es «Last commit on default branch» y `GITHUB_REF` es la rama por defecto. «This event runs in the context of the default branch of the base repository». |
| *Troubleshooting required status checks* | «Required checks must pass on the latest commit SHA. Checks from earlier commits don't satisfy the requirement.» `pull_request_target` figura entre los eventos cuyos checks «are evaluated for a pull request». Recomienda informar como **commit status** con `statuses: write` en vez de crear check runs con `GITHUB_TOKEN`. |
| *REST: commit statuses* | Un estado se crea «for a given SHA», que va en la ruta de la petición. |
| *Securely using pull_request_target* | El checkout no ejecuta código por sí solo; el código de la PR debe tratarse «only ever … as data and never executed». La caché de la rama por defecto es de solo lectura para este evento. |

**Conclusión:** la documentación **no establece** a qué SHA se asocian los checks de un run de `pull_request_target`. No se puede afirmar que su check satisfaga un check requerido sobre el head de la PR.

**Solución:** el job publica el estado `debt-gate/trusted` con `POST /repos/{repo}/statuses/{HEAD_SHA}`. `HEAD_SHA` sale de `github.event.pull_request.head.sha`. El check requerido en la protección es **ese contexto**, con GitHub Actions como fuente esperada. La asociación es explícita y comprobable:

- Un push nuevo cambia el head. El estado antiguo no cuenta para el nuevo SHA, y el evento `synchronize` lanza otro run.
- `debt-gate-status.ts` solo produce `success` si `headSha` coincide con el del evento y si `validatorCommit` y `runnerCommit` son la merge-base. Cualquier resultado ausente, corrupto o inconsistente publica `failure`.

**Protocolo de verificación** (fase 3, en una PR de prueba y antes de exigir el estado):

1. `GET /repos/{repo}/commits/{head}/statuses` lista `debt-gate/trusted` con `target_url` al run.
2. La caja de checks de la PR muestra el contexto en el head.
3. Con un ledger alterado, el merge queda bloqueado.
4. Tras un push nuevo, el estado aparece como pendiente hasta el siguiente run.
5. Una PR desde un fork recibe el estado.
6. Un estado `success` publicado a mano por alguien sin el run, o una PR que edita el workflow, no cambian el resultado del run de confianza. Esto se documenta como riesgo residual.

**Política de GitHub:** la página *Securely using pull_request_target* indica que GitHub añade una política por defecto que bloquea este evento en repositorios públicos. Hay que comprobar en Settings → Actions si el repositorio está afectado; no se verificó.

**Alternativa si `pull_request_target` no se permite:** un workflow `workflow_run`, privilegiado, posterior a `verify`. Tomaría el SHA de `github.event.workflow_run.head_sha`, que es metadato de GitHub y no un artefacto de la PR. Aplicaría los mismos pasos 1 a 6 y publicaría el mismo estado. No se incluye como workflow para no duplicar superficie sin necesidad.

### D10. SHA fijados de extremo a extremo (revisión 2, punto 3)

- `BASE_SHA` y `HEAD_SHA` salen del payload del evento (`pull_request.base.sha` y `pull_request.head.sha`; en `push`, `before` y `github.sha`). El job nunca usa nombres de rama.
- Tras `git fetch`, si `refs/pull/N/head` ya no es `HEAD_SHA` (la PR avanzó), el run se descarta sin publicar éxito, y el run del evento nuevo publica en el SHA nuevo.
- La merge-base debe ser única.
- `trusted-debt-gate.ts` trata un argumento de 40 hexadecimales como un **pin**: debe resolver a sí mismo como commit. Un objeto de tag anotado, que se despega a otro commit, se rechaza con `pinned_sha_mismatch`.
- El resultado incluye `baseSha`, `headSha`, `validatorCommit` y `runnerCommit`, y el paso de estado los compara con lo esperado.

### D11. Dependencias del lockfile de la revisión que ejecuta el validador (revisión 2, punto 6)

Antes, el workflow instalaba desde la base mientras el validador era el de la merge-base, y sus lockfiles podían diferir. Ahora:

- **El checkout es la merge-base.** Script, validador, `package.json`, `package-lock.json` y `npm ci` pertenecen a la misma revisión.
- **`checkDependencies` falla cerrado si:**
  - el `package.json` o el `package-lock.json` del checkout difieren, byte a byte, de los de la merge-base;
  - falta `node_modules/.package-lock.json`, el lockfile oculto que escribe `npm ci`;
  - un paquete instalado no está en el lockfile, o difiere en versión o `integrity`;
  - falta un paquete no opcional.
- Los paquetes opcionales de otras plataformas no se exigen: en este entorno son 185 de 537.

### D12. El código de salida del hijo también es evidencia (revisión 2, punto 4)

`interpretChild` falla en cada uno de estos casos:

| Caso | Error |
| --- | --- |
| Error de spawn | `trusted_validator_spawn` |
| Señal | `trusted_validator_signal` |
| Salida que no es JSON | `trusted_validator_crashed` |
| Salida no cero con lista de errores vacía | `trusted_validator_exit:<n>` |
| Salida cero con errores | `trusted_validator_inconsistent_exit` |
| Sin lista de errores | `trusted_validator_no_result` |
| `head` distinto del pedido | `trusted_validator_head_mismatch` |

Las pruebas Git colocan en la merge-base un validador deliberadamente roto (salida 3, `SIGKILL`, salida 0 con errores) y comprueban que el ejecutor de confianza falla.

## Pruebas (H-04)

Todas las aserciones comparan la lista exacta de errores.

- `tests/unit/data-debt.test.ts` (18 pruebas puras):
  - cambio de cada campo con valores que siguen siendo válidos para el schema (`createdAt` incluido, que antes fallaba solo por durar 31 días);
  - ids de regla reales del catálogo;
  - matriz de bootstrap de 13 casos;
  - precisión temporal y calendario;
  - JSON canónico;
  - razón y owner;
  - territorio;
  - CODEOWNERS;
  - coherencia entre la propuesta de CODEOWNERS y las rutas protegidas.
- `tests/unit/data-debt-git.test.ts` (13 pruebas con Git real y el gate copiado dentro del repositorio):
  - ciclo completo: sin ledger → bootstrap → PR ajena → CRLF → prórroga → clave duplicada → borrado → resolución;
  - bootstrap único;
  - bootstrap sin CODEOWNERS o parcial;
  - H-01 con su copia y con el ejecutor de confianza;
  - base sin validador;
  - clon superficial;
  - sede insular;
  - ids reales del catálogo;
  - simulador de URLs;
  - ejecutor desde la merge-base con SHA fijados y tag anotado rechazado;
  - lockfile distinto del de la merge-base;
  - validador roto en la base (salida, señal, incoherencia);
  - propagación de `expiringSoon`.
- `tests/unit/debt-gate-workflow.test.ts` (10 pruebas sobre el YAML propuesto; los bloques `run:` se ejecutan con `node`, `git` y `gh` simulados):
  - permisos mínimos y ningún checkout de la PR;
  - `bash` con `set -euo pipefail` en todos los bloques;
  - `pipefail` con su control;
  - la PR que avanzó se descarta;
  - merge-base ambigua;
  - publicación solo de un `success` válido;
  - `decideStatus`;
  - `interpretChild`;
  - `checkDependencies`;
  - el árbol instalado de este repositorio coincide con su lockfile.
- **Mutaciones:** se desactivaron una a una 11 comprobaciones del núcleo: canónico, bootstrap único, alcance, `createdAt`, inmutabilidad, blob, `<=` de vencimiento, calendario, latitud territorial, ancestro y filtro telefónico. Cada mutación hace fallar al menos una prueba. En la revisión 2 se desactivaron otras 10:

- `pipefail` del gate;
- comprobación del SHA tras el fetch;
- fallback a `failure`;
- estado publicado en `GITHUB_SHA`;
- código de salida;
- señal;
- comparación del lockfile;
- propagación de `expiringSoon`;
- `runner` igual a la merge-base;
- pin de 40 hexadecimales.

Todas quedan detectadas. La del pin solo se detectó al añadir el caso del tag anotado.

## Activación por fases (no se ejecuta en esta PR)

El orden lo impone el propio código:

- sin CODEOWNERS en la base no hay bootstrap;
- sin validador en la base el gate de confianza falla cerrado.

| Fase | Acción | Quién |
| --- | --- | --- |
| 0 | Esta PR: código, pruebas y propuestas. Nada activo. | Revisión |
| 1 | Copiar `propuesta-CODEOWNERS` a `.github/CODEOWNERS` y configurar la protección de main (tabla siguiente). | Mantenedor |
| 2 | Integrar este código en main. El validador queda en la base. | Mantenedor |
| 3 | Copiar `propuesta-workflow-debt-gate.yml` a `.github/workflows/`. Al principio es **informativo**, no requerido. Ejecutar el protocolo de verificación de D9 en una PR de prueba. | Mantenedor |
| 4 | **Estrategia aceptada:** eliminar las 63 incidencias de URL antes del bootstrap, separando el valor almacenado de su presentación pública. Ver la [evaluación](evaluacion-63-urls.md). | Línea de fichas (otro agente), con aprobación editorial |
| 5 | PR de bootstrap con `debt-bootstrap-draft.ts --ref <merge-base>`. **La debe abrir otra cuenta**: GitHub no permite aprobar la PR propia, y el único CODEOWNER es el mantenedor. | Autor distinto + aprobación del mantenedor |
| 6 | Exigir el estado `debt-gate/trusted` (fuente esperada: GitHub Actions) como check requerido. | Mantenedor |

Protección de `main` propuesta (Settings → Branches o Rulesets):

- exigir PR, 1 aprobación y **Require review from Code Owners**;
- descartar aprobaciones antiguas al hacer push y exigir aprobación del último push;
- checks requeridos: `verify` y, en la fase 6, el estado `debt-gate/trusted`;
- exigir la rama actualizada antes de mergear;
- bloquear force push y borrado;
- **no permitir bypass**, tampoco a administradores. Si no, un override reintroduce el «flag general» que §12.7 prohíbe.

## Riesgos residuales

- Un administrador puede desactivar la protección: es un control organizativo, no técnico.
- `pull_request_target` solo lee datos de la PR (YAML y JSON) con un parser estricto y límites de tamaño. Nunca debe añadirse a este job un paso que ejecute código de la PR.
- El validador de la base clasifica también la base. Un cambio de reglas entra solo después de revisarse, y a partir de ese momento rige para todos.
- Plazo de 30 días: si el bootstrap empieza con entradas, todas vencen a la vez y bloquean toda PR. La estrategia aceptada es empezar con `entries: []` (fase 4).
- Cualquiera con permiso de escritura puede publicar un estado `debt-gate/trusted` a mano. La fuente esperada (GitHub Actions) en la regla de protección limita quién lo satisface; hay que comprobarlo en el protocolo de D9.
- Una PR puede modificar el workflow, pero `pull_request_target` siempre ejecuta la versión de la rama por defecto. El cambio solo rige después de pasar la revisión de CODEOWNERS.

### Revisión cruzada de integración (no activa)

En la rama de integración se exige además `steps.gate.outcome == success` para publicar éxito, y el hijo debe declarar el SHA de head exacto (no se acepta que falte). Se añaden regresiones. Queda por resolver/validar operativamente el estado obsoleto si cambia main sin cambiar el head de PR, incluyendo caducidad temporal; la prueba de GitHub D9 debe cubrir actualización de base, requisito de estar al día o merge queue y revalidación. No considerar el estado de commit como autorización permanente. La CI normal añade exclusivamente simulación de URLs sin escritura; no activa el gate de confianza.

### Compatibilidad de dependencias en CI Linux

La primera CI conjunta (46314709044) falló 6 pruebas por @emnapi/core y @emnapi/runtime: npm omite dependencias hoisted de consumidores WASM opcionales en Linux, aunque las entradas no tengan flag optional. La comprobación de instalación se basa ahora también en aristas del lockfile: un consumidor instalado (incluida raíz) que requiere un paquete no puede omitirlo, y las aristas no resueltas fallan; no se eximen nombres de paquetes. Se añaden casos de hijo hoisted ausente/presente y consumidor obligatorio. Las pruebas de salida del hijo emiten el head correcto para aislar la causa de salida; la ausencia de head se prueba aparte. Pendiente CI de esta corrección; no es certificación de integridad de bytes del árbol instalado, el lock oculto es metadato de npm.
