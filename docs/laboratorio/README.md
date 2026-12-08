# LAB-02 · Laboratorio Vet24CR

`authorization: not_granted` · `lab_deployment_authorization: not_granted` · H-11 abierta · base `c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4`

La rama local `feat/lab-vet24cr` contiene esta implementación y conserva íntegros el [diseño](lab-01/README.md) y el [parche reproducible](lab-01/replica-local.patch) de LAB-01. El parche histórico se aplica a la base indicada, antes de aplicar LAB-02. La decisión de LAB-02 usa la cuenta y zona actuales de Cloudflare, con recursos nuevos para el laboratorio y sin cambios de plan.

## Inventario y verificación

| Recurso | Valor esperado | Verificación previa a activación |
| --- | --- | --- |
| Cuenta y zona | Cuenta existente de Vet24CR, zona `vet24cr.com` | Confirmar cuenta y zona desde Cloudflare. Asociar solo el hostname exacto del lab. |
| Worker | `vet24-cr-laboratorio` | Confirmar nombre, versión, configuración y ausencia de cron, rutas comodín y alias. |
| D1 | `vet24_db_laboratorio`, binding `DB` | Cotejar UUID con el inventario y con los IDs productivos. Listar migraciones y verificar semilla. |
| KV | `vet24_sessions_laboratorio`, binding `SESSION` | Cotejar título e ID. Revisar que no comparte namespace, cookies, sesiones ni datos de producción. |
| Assets | `ASSETS` del build del lab | `run_worker_first: true` para todos los paths, incluido favicon, CSS y JSON. |
| Dominio | `laboratorio.vet24cr.com` | Comprobar que está libre y asociarlo al Worker solo después de preparar Access. |
| Access | `Vet24CR Laboratorio` | Cotejar aplicación, emisor y audiencia con el panel. Confirmar audiencia distinta a las aplicaciones productivas. |
| Rama y config | `laboratorio`, `wrangler.laboratorio.toml` | Crear la rama de integración solo después de revisión y aprobación. Confirmar que los builds productivos no la incluyen. |
| Credenciales | Identidad de publicación dedicada al Worker del lab | Confirmar alcance individual Editor y ausencia de roles de cuenta, DNS, Access, KV, D1 o escritura GitHub. Credenciales de administración y migración fuera de CI. |

El [inventario verificable](inventario.json) define los nombres y, desde LAB-03.5, registra los IDs remotos aprovisionados y la captura de producción efectiva ([evidencia](captura-produccion-2026-12-08.md)), con ambas autorizaciones en `not_granted`. El guard valida ese inventario completo (también contra colisiones con producción) pero el build remoto sigue exigiendo `lab_deployment_authorization: granted`; el [procedimiento de subida y activación](lab-03-5-procedimiento.md) parte de ahí. La primera autorización corresponde al motor de publicación y el guard exige que siga denegada. La segunda solo permite preparar y verificar la configuración del Worker del lab tras una aprobación explícita. El build remoto requiere además una captura de D1, KV y audiencias efectivos de producción para comprobar colisiones, junto con el TOML versionado. Los IDs de `wrangler.laboratorio.toml` son ficticios y solo se usan en Miniflare. `wrangler.toml` conserva los mismos bytes que en el commit base.

La primera fase admite lectura de catálogo y de estados sintéticos. Los métodos de escritura, panel, reportes, cron, analítica, publicidad y sitemap quedan bloqueados. Se desactiva el acortador y se usan las URLs públicas originales. El build verifica que los assets no incluyan Linkzip, Turnstile o Ezoic. Las pruebas de navegador bloquean cualquier solicitud externa durante el recorrido y registran intentos hacia integraciones. Las referencias públicas a terceros siguen siendo parte del catálogo. El Worker aplica cabecera global `X-Robots-Tag: noindex, nofollow, noarchive`, `Cache-Control: private, no-store` y el layout público muestra «Laboratorio Vet24CR · entorno experimental». El robots del lab excluye todo rastreo.

## Cuenta compartida y control de credenciales

El rol Editor individual permite publicar versiones del Worker del lab con un token separado. Cloudflare permite adjuntar recursos de la misma cuenta con ese rol, incluso si el token carece de permisos directos sobre D1 o KV. Por eso el control de bindings de LAB-02 exige inventario revisado, lista permitida y validación del artefacto antes de invocar Cloudflare. La cuenta compartida deja ese riesgo residual si una credencial se usa fuera del flujo o se modifica el artefacto después de revisarlo. Mantener la publicación automática deshabilitada hasta aprobar este alcance. [Roles de Workers y permisos de bindings](https://developers.cloudflare.com/workers/authorization/workers/)

El aprovisionamiento y las migraciones remotas pueden requerir permisos de cuenta. Si Cloudflare no permite el alcance individual necesario para D1, mantener la migración como operación manual supervisada. Usar una credencial operativa efímera y separada, verificar el UUID del lab antes de actuar y revocar la credencial al terminar. El workflow carece de esa credencial. El guard local rechaza nombres de credenciales operativas conocidas y archivos privados de entorno. El guard no puede inferir, por el valor de un token, sus permisos reales. Verificar el alcance en Cloudflare antes de aprobar cualquier secreto.

## Ejecución local

Desde este worktree, sin archivos de entorno privados ni tokens operativos:

```powershell
npm ci
node scripts/laboratorio/build.mjs
node --test tests/laboratorio/guard.test.mjs
npx --no-install wrangler d1 migrations apply vet24_db_laboratorio --config wrangler.laboratorio.toml --local --persist-to .wrangler-laboratorio
npx --no-install wrangler d1 execute vet24_db_laboratorio --config wrangler.laboratorio.toml --local --persist-to .wrangler-laboratorio --file scripts/laboratorio/seed.sql
npx --no-install playwright test --config playwright.laboratorio.config.ts
```

Playwright requiere Chromium. Instalarlo con `npx --no-install playwright install chromium` si falta. Para iniciar el sitio manualmente, usar `npx --no-install wrangler dev --config dist-laboratorio/server/wrangler.json --ip 127.0.0.1 --port 8797 --persist-to .wrangler-laboratorio`. El modo local admite solo loopback. La compilación escribe en `dist-laboratorio` y restaura el puntero de compilación de Wrangler para evitar que un comando productivo por defecto elija el build del lab.

D1 arranca desde las migraciones versionadas `0001_admin_panel.sql` y `0002_proposal_runner.sql`. La semilla idempotente crea una fila en `admin_overrides` para `lab-clinica-sintetica`. Este slug se lee en `GET /api/status-override?slug=lab-clinica-sintetica`. Los fixtures no extraen tablas ni backups de producción. Para cambios futuros, ensayar la migración sobre D1 vacía y sobre el esquema previo, conservar el orden y verificar `d1_migrations`. [Comandos de D1](https://developers.cloudflare.com/d1/wrangler-commands/)

## Política de Cloudflare Access

Crear una aplicación autoalojada para `laboratorio.vet24cr.com` completo, con sesión de ocho horas, grupo exclusivo de colaboradores y requisito de MFA del IdP, denegación por defecto y sin Bypass. Excluir identidades de producción que no pertenezcan al grupo. Usar el mismo emisor del equipo si corresponde a la cuenta y una audiencia exclusiva de esta aplicación. El Worker exige HTTPS, host exacto y JWT firmado RS256, con emisor, audiencia, expiración, fecha de emisión y sujeto. Un fallo de JWKS o de validación deniega la petición. Mantener `workers_dev=false` y `preview_urls=false`. Si se comprobara que un alias sigue activo, bloquear la apertura del lab y retirarlo en el Worker específico. La validación JWT y la comprobación del host se ejecutan antes de servir assets. [Cloudflare Access para Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)

## Aprovisionamiento propuesto

El [procedimiento de primer aprovisionamiento](aprovisionamiento-remoto.md) fija los permisos, el orden, el punto de aprobación y la verificación de producción.

Comandos para revisión. Requieren autorización posterior, operador autenticado, confirmación de cuenta en `wrangler whoami` y comprobación de nombres disponibles. Revisar la salida de cada comando antes de pasar al siguiente. La configuración local se pasa explícitamente para evitar seleccionar Wrangler productivo. El Worker se crea vacío en el panel, sin conectar dominio ni habilitar rutas, de forma que las credenciales posteriores puedan restringirse al Worker existente.

```powershell
npx --no-install wrangler whoami
npx --no-install wrangler d1 list --config wrangler.laboratorio.toml
npx --no-install wrangler kv namespace list --config wrangler.laboratorio.toml
npx --no-install wrangler d1 create vet24_db_laboratorio --config wrangler.laboratorio.toml
npx --no-install wrangler kv namespace create vet24_sessions_laboratorio --config wrangler.laboratorio.toml
```

Proponer la revisión que registra `lab_deployment_authorization: granted`, los IDs reales y la captura productiva en `inventario.json`. Conservar `authorization: not_granted`. Verificar que todos los recursos pertenecen al laboratorio. Preparar Access antes de conectar el subdominio. En una sesión sin credenciales operativas, el siguiente comando genera el build remoto y valida su configuración efectiva. Con el inventario de esta entrega, aborta antes de compilar.

```powershell
node scripts/laboratorio/build.mjs remote
node scripts/laboratorio/verify-remote.mjs
```

Separar la sesión de migraciones de la sesión de publicación. Comparar en el panel nombre y UUID antes de ejecutar `--remote`. Aplicar la semilla solo sobre la D1 del laboratorio y solo si se acuerda conservar el fixture en remoto.

```powershell
npx --no-install wrangler d1 migrations list vet24_db_laboratorio --config wrangler.laboratorio.remoto.json --remote
npx --no-install wrangler d1 migrations apply vet24_db_laboratorio --config wrangler.laboratorio.remoto.json --remote
npx --no-install wrangler d1 execute vet24_db_laboratorio --config wrangler.laboratorio.remoto.json --remote --file scripts/laboratorio/seed.sql
```

Con el artefacto validado y credencial separada de Editor del lab, subir y luego activar una versión explícita. Comparar el SHA de Git y el hash del artefacto revisado con el que se publicará. El operador de zona conecta únicamente `laboratorio.vet24cr.com` desde el panel, después de activar Access y verificar la versión. El token de publicación carece de permisos para modificar esa conexión.

```powershell
npx --no-install wrangler versions upload --config dist-laboratorio/server/wrangler.json --name vet24-cr-laboratorio
npx --no-install wrangler versions deploy '<ID_VERSION_LAB>@100%' --config dist-laboratorio/server/wrangler.json --name vet24-cr-laboratorio
```

Comprobar primero que una sesión anónima y una identidad fuera del grupo no reciben HTML, JSON, imágenes, CSS ni respuestas de error de la aplicación. Con una identidad admitida, verificar cabeceras, aviso, catálogo y lectura sintética. Confirmar que los alias no sirven contenido. [Dominios personalizados](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [Comandos Wrangler](https://developers.cloudflare.com/workers/wrangler/commands/)

## CI/CD

El [workflow de validación](../../.github/workflows/laboratorio.yml) se ejecuta para la rama candidata, la rama de integración y PR hacia `laboratorio`. Usa permisos de solo lectura, checkout sin credenciales persistentes, SQLite local, inspección de Wrangler de entrada y generado, unitarias de aislamiento y Playwright. La fase CD queda como diseño para activación posterior: disparador manual desde `refs/heads/laboratorio`, entorno GitHub protegido con revisión humana, SHA validado y concurrencia de uno sin cancelar una publicación en curso. Crear un trabajo de preparación del artefacto sin secretos. El job protegido comprueba inventario aprobado, digest del artefacto y nombre del Worker antes de recibir el token de Editor y ejecutar los dos comandos de versiones. Las migraciones, cambios de Access, DNS y eliminación siguen fuera de ese job.

## Costes, recuperación y eliminación

Presupuesto incremental de **USD 0** si el uso cabe en las cuotas de los planes actuales. Para el piloto, estimar 10 colaboradores, 20 000 solicitudes mensuales, hasta 2 000 diarias, 100 000 filas D1 leídas y 20 000 escritas al mes, y hasta 100 escrituras KV diarias. Las cuotas se comparten con la cuenta, por lo que el presupuesto depende del consumo productivo. Revisar antes de abrir el lab los límites agregados, asientos de Access y minutos de Actions. Limitar el piloto si se aproxima a una cuota. No se contrató ningún plan. [Workers](https://developers.cloudflare.com/workers/platform/pricing/) · [D1](https://developers.cloudflare.com/d1/platform/pricing/) · [KV](https://developers.cloudflare.com/kv/platform/pricing/) · [Access](https://www.cloudflare.com/sase/products/access/)

Para recuperar el lab, cerrar temporalmente el grupo de Access, registrar qué versión y migraciones estaban activas y desplegar la última versión verificada con `versions deploy '<ID_VERSION_LAB_ANTERIOR>@100%'` usando el config efectivo y nombre explícito del lab. Una migración aditiva debe conservar compatibilidad con esa versión. Si hace falta restaurar datos, usar un bookmark previo de Time Travel o un respaldo de la D1 del lab, verificar UUID y ledger y repetir los smoke tests antes de reabrir.

Para retirar el lab, cerrar Access primero y deshabilitar el workflow de publicación si se habilitó. Revocar tokens y quitar solo el dominio personalizado del Worker experimental. Comprobar que el host y los alias no sirven contenido. Luego cotejar inventario, propiedad y referencias de cada recurso, y eliminar por separado Worker, KV y D1 después de aprobar retención o exportación del material sintético. Quitar al final la aplicación específica de Access y el entorno de GitHub del laboratorio. Registrar IDs retirados y comprobar que no hubo cambios en recursos productivos. No usar borrado por prefijos o comodines. Eliminar el estado local solo desde el worktree y con el emulador detenido.


## Evidencia local de LAB-02 antes de separar las autorizaciones

| Comprobación | Resultado |
| --- | --- |
| Build Astro del laboratorio | Correcto. Wrangler efectivo coincide con las listas permitidas. |
| Unitarias de aislamiento | 6/6. Incluyen IDs y bindings productivos, cron y correo, credenciales heredadas, alias, host y validación de JWT RS256 con claves de prueba. |
| Playwright Chromium | 4/4. Dos casos en escritorio y los mismos dos en Pixel 7 emulado. Cubren búsqueda, navegación, aviso, cabeceras, discovery, bloqueo de rutas y lectura de D1. |
| D1 local | Aplicó dos migraciones. Segundo pase sin pendientes. Segunda aplicación de semilla conservó una sola fila. |
| Suite existente y tipos | Unitarias 191/191 y `tsc --noEmit` correcto. La prueba existente de cabeceras necesitó la copia LF del archivo versionado debido al checkout CRLF en Windows. El archivo no cambia en Git. |
| Producción y material histórico | Blob de `wrangler.toml` idéntico a la base. SHA-256 de los dos archivos archivados de LAB-01 idéntico a sus originales. |

Las políticas reales de Access, los permisos de la cuenta compartida y el despliegue quedan pendientes de aprobación y validación remota.
