# H28.2f — Correcciones previas a la integración

- **Repositorio:** `Gunz-cop/Vet24-cr`; rama de trabajo `fix/h28-auditoria-funcional`.
- **SHA inicial:** `24eb68a0895d920e4a8dcde86189d6fcb6dbba9a`.
- **SHA final de implementación y árbol probado:** `18340c2e3e00236523fc96904c523857befe47b0` (árbol `bffa107698bb37fc92caa7b678b56dad28b3ae46`). El commit siguiente añade solo este informe; su SHA se comunica en el relevo porque un commit no puede contener su propio hash.
- **Destino de revisión:** sesión de arquitectura e integración del PR #63. No se modifica su rama ni se solicita un merge.

## Decisiones

1. **Plan privado.** `request-plan.ts` centraliza la comprobación global de recursos duplicados y presupuesto por grupo, y comparte con el transporte la sintaxis exacta de URL. Se reutiliza la función de agrupación de hosts y el límite existente de ocho por grupo. `www` y el dominio base consumen el mismo presupuesto; no se supone que tengan contenidos idénticos ni se reutilizan respuestas entre sucursales. Un recurso repetido bloquea el plan aunque esté asociado a dos sedes distintas. No se emiten grants parciales: se comprueba una única copia parseada y solo de ella se derivan grants. Los diagnósticos contienen códigos cerrados, sin URLs, nombres de host, slugs ni referencias de revisión.
2. **Corrida interrumpida.** El estado compartido de adquisición queda bloqueado si el transporte no confirma la cancelación dentro del plazo. La simulación local aplica la abstención y el lote la vuelve a aplicar a todas las sucursales antes de devolver resultados o calcular cobertura. Una propuesta se sustituye por `keep / run_interrupted`, sin candidatos y con el valor vigente intacto. Se mantienen las decisiones preexistentes de conservar o revisar, incluidas las protegidas. La señal `runStatus: transport_stalled` queda en el lote y en sus filas, también en las que no tenían consultas; se preservan los diagnósticos por fuente. Resolver tarde una promesa no rearma la corrida ni inicia nuevas consultas.

## Archivos modificados

- `docs/relevo-motor-fichas.md`
- `docs/seguridad-aplicada.md`
- `scripts/clinics/acquire-source.ts`
- `scripts/clinics/field-review.ts`
- `scripts/clinics/pilot-preflight.ts`
- `scripts/clinics/request-plan.ts`
- `scripts/clinics/reviewed-transport.ts`
- `scripts/clinics/simulate-clinic-batch.ts`
- `scripts/clinics/simulate-clinic.ts`
- `tests/unit/clinic-interrupted-run.test.ts`
- `tests/unit/pilot-preflight.test.ts`
- `docs/admin/auditorias/h28-2f-preintegracion.md`

## Reproducción y resultados

- En un checkout limpio del SHA inicial, se aplicaron **solo los dos archivos de pruebas** del diff inicial → implementación y se ejecutó `node --test tests/unit/{pilot-preflight,clinic-interrupted-run}.test.ts`: 5 pruebas previas pasaron y las 5 regresiones nuevas fallaron. El preflight dejaba pasar nueve consultas repartidas entre dominio base y `www`, y permitía asignar una URL a dos sedes. La simulación devolvía `propose` tras un bloqueo en la misma sede o en una posterior. La resolución tardía ya no rearmaba la adquisición, pero faltaba una señal explícita de corrida para el consumidor.
- Sobre el árbol de implementación, el mismo comando pasó 10/10. Se prueba el límite de ocho y su exceso, duplicación intersede e intrasucursal, veto de una propuesta parcial, invalidación retroactiva, preservación de una revisión protegida, cobertura sin propuestas y respuesta tardía sin reanudación.
- **476/476 unitarias**, sin omisiones, con `npm test` (Node 24.22.3). **57/57 focalizadas**: preflight, corrida interrumpida, adquisición, simulación de sede y lote, cooldown, transporte revisado, TLS local y aceptación sintética. Se conservó la cobertura de regresión A27-01 a A27-09; no equivale a un cierre independiente.
- `npm run check`: 0 errores y 0 advertencias. `npm run types:worker`: sin diferencias en los tipos versionados.
- Simulación: **32/32** escenarios, lote de seis sedes y **7/7** casos de contactos adicionales; pasó el gate sintético. Sin consultas a veterinarias.
- Pasaron la auditoría estática del catálogo, los planes de formato, deuda y URL, la verificación de la migración histórica de URLs, el control de sidecars y la preparación P1. No se editó el catálogo.
- El build estándar chocó con la enumeración de interfaces del entorno para el inspector de Cloudflare. El mismo build completó usando una copia temporal de la configuración con **solo** `inspectorPort: false`. Sobre ese artefacto pasaron **4/4** pruebas del Worker compilado, 127 espejos de agent-markdown, las verificaciones de frontera de código y bundle, y `npm run deploy:dry-run`. No se desplegó.
- **No ejecutado:** Playwright E2E. El Chromium solicitado devolvió HTTP 403 al descargarlo y el ejecutable de sistema no estaba disponible. Queda pendiente la ejecución de CI estándar con navegador.

## Dictamen

**Listo para revisión independiente previa a integración.** No se declara cerrado ningún P2 ni se da por aprobado el merge sin esa revisión y la CI estándar. **H-11 sigue abierta**. El escritor y el piloto real permanecen desactivados. Sin cambios en `main`, la rama de integración, producción, D1 remota o catálogo.
