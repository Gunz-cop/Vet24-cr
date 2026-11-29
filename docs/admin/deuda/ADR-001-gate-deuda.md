# ADR-001 — Gate de deuda de fichas: bootstrap verificable y validador de confianza

- **Estado:** propuesto. Implementado y probado; **no activo**. No añade workflows ni cambia la protección remota de ramas.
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

- Ejecuta el workflow de la rama base, con checkout de la base y `npm ci --ignore-scripts` desde el lockfile de la base.
- Trae la PR con `git fetch` solo como objetos.
- Sin secretos y con `contents: read`.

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
- `expiringSoon` avisa, sin bloquear, de las entradas que vencen en 7 días o menos (H-09). El workflow propuesto lo ejecuta cada lunes.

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
- `tests/unit/data-debt-git.test.ts` (9 pruebas con Git real y el gate copiado dentro del repositorio):
  - ciclo completo: sin ledger → bootstrap → PR ajena → CRLF → prórroga → clave duplicada → borrado → resolución;
  - bootstrap único;
  - bootstrap sin CODEOWNERS o parcial;
  - H-01 con su copia y con el ejecutor de confianza;
  - base sin validador;
  - clon superficial;
  - sede insular;
  - ids reales del catálogo;
  - simulador de URLs.
- **Mutaciones:** se desactivaron una a una 11 comprobaciones del núcleo: canónico, bootstrap único, alcance, `createdAt`, inmutabilidad, blob, `<=` de vencimiento, calendario, latitud territorial, ancestro y filtro telefónico. Cada mutación hace fallar al menos una prueba.

## Activación por fases (no se ejecuta en esta PR)

El orden lo impone el propio código:

- sin CODEOWNERS en la base no hay bootstrap;
- sin validador en la base el gate de confianza falla cerrado.

| Fase | Acción | Quién |
| --- | --- | --- |
| 0 | Esta PR: código, pruebas y propuestas. Nada activo. | Revisión |
| 1 | Copiar `propuesta-CODEOWNERS` a `.github/CODEOWNERS` y configurar la protección de main (tabla siguiente). | Mantenedor |
| 2 | Integrar este código en main. El validador queda en la base. | Mantenedor |
| 3 | Copiar `propuesta-workflow-debt-gate.yml` a `.github/workflows/`. Al principio es **informativo**, no requerido. | Mantenedor |
| 4 | Reducir las 63 incidencias de URL antes del bootstrap. Ver la [evaluación](evaluacion-63-urls.md). | Línea de fichas, con aprobación editorial |
| 5 | PR de bootstrap con `debt-bootstrap-draft.ts --ref <merge-base>`. **La debe abrir otra cuenta**: GitHub no permite aprobar la PR propia, y el único CODEOWNER es el mantenedor. | Autor distinto + aprobación del mantenedor |
| 6 | Marcar `debt-gate / trusted` como check requerido. | Mantenedor |

Protección de `main` propuesta (Settings → Branches o Rulesets):

- exigir PR, 1 aprobación y **Require review from Code Owners**;
- descartar aprobaciones antiguas al hacer push y exigir aprobación del último push;
- checks requeridos: `verify` y, en la fase 6, `trusted`;
- exigir la rama actualizada antes de mergear;
- bloquear force push y borrado;
- **no permitir bypass**, tampoco a administradores. Si no, un override reintroduce el «flag general» que §12.7 prohíbe.

## Riesgos residuales

- Un administrador puede desactivar la protección: es un control organizativo, no técnico.
- `pull_request_target` solo lee datos de la PR (YAML y JSON) con un parser estricto y límites de tamaño. Nunca debe añadirse a este job un paso que ejecute código de la PR.
- El validador de la base clasifica también la base. Un cambio de reglas entra solo después de revisarse, y a partir de ese momento rige para todos.
- Plazo de 30 días: si el bootstrap empieza con entradas, todas vencen a la vez y bloquean toda PR. La recomendación es empezar con `entries: []` (fase 4).
