# LAB-02 · Laboratorio Vet24CR

`authorization: not_granted` · `lab_deployment_authorization: granted` (solo para el despliegue de LAB-04 ya realizado; **no** autoriza despliegues futuros) · H-11 abierta · base histórica `c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4`

## Estado actual (LAB-04.5, 2026-12-08)

Cada fila dice cómo se comprobó. **Remoto** = leído en Cloudflare o en el hostname real durante la auditoría LAB-04.2/04.3 (solo lectura). **Local** = Miniflare, build y Playwright en esta rama. **Declarado** = lo afirma el propietario y no se pudo leer. **Pendiente** = sin comprobar.

| Elemento | Estado | Comprobación |
| --- | --- | --- |
| Infraestructura remota | Operativa: Worker `vet24-cr-laboratorio`, D1 `vet24_db_laboratorio` (`4b8a14c1-54b5-4f7d-97fe-86389b0cfe92`), KV `vet24_sessions_laboratorio` (`385b0e70afe44b75b436e402c33b3495`), sin secretos, cron ni rutas de zona; `workers.dev` y vistas previas apagados (error 1042) | Remoto |
| Dominio | `laboratorio.vet24cr.com` conectado al Worker del lab como dominio personalizado | Remoto |
| Versión y deployment activos | Versión `55c1b0a1-5f46-41ea-afdc-d585fd2cdf48`, deployment `20b6d349-6d8b-473e-ad17-7cd4012ec583`; código equivalente al SHA `2c9d0bf89cce327775158bea0f376d7403cd65c5` de `feat/lab-vet24cr` (35 de 36 módulos idénticos tras normalizar) | Remoto |
| Reversión | Versión cerrada `e4fca367-a743-4cea-9d61-77da45380226` disponible (sin bindings; deployment anterior `73eb3791`). No se ejecutó. Su comportamiento (403 a todo) no se leyó en remoto | Remoto (existencia) · Pendiente (comportamiento) |
| Cloudflare Access | Aplicación `Vet24CR Laboratorio` protege todo el hostname: 35 combinaciones anónimas de ruta y método acaban en el inicio de sesión de Access; las cabeceras falsificadas no pasan. Una sola IdP («Cloudflare») | Remoto |
| Identidades autorizadas | Las dos identidades del propietario | Declarado (la API negó la lectura de políticas) |
| MFA adicional | **Desactivado por decisión explícita del propietario** (riesgo aceptado, H-02). El diseño original pedía MFA del IdP; revisar la excepción antes de invitar a otra persona | Remoto (IdP) · Declarado (decisión) |
| Mínimo privilegio en la subida inicial | **Desviación:** el token temporal «Cloudflare Editor lab Worker (temporal, LAB-03.5.2)» lee scripts, bindings, deployments y cron de todos los Workers de la cuenta, producción incluida; el diseño pedía alcance individual. Su alcance de escritura no se probó | Remoto (lectura) |
| Token temporal | **Pendiente de revocación** (caduca el 2027-01-08). Quitarlo también de los secretos del entorno de agentes que lo tenga guardado | Pendiente |
| Auditoría remota autenticada | **Pendiente.** La vista con sesión (cabeceras, franja, catálogo, D1 sintética, bloqueos) se ejecuta con el script del propietario de la auditoría, sin exportar cookies | Pendiente |
| Código candidato LAB-04.5 | Rama `fix/lab-04-5-consolidacion`. **No desplegado**: lo activo en Cloudflare sigue siendo `2c9d0bf` | Local + CI |

`lab_deployment_authorization: granted` en [inventario.json](inventario.json) refleja la autorización que el propietario dio para el despliegue de LAB-04. No es una autorización permanente: cada despliegue posterior necesita una aprobación explícita nueva del SHA y del manifiesto, y `build.mjs remote` ahora exige además un árbol de trabajo limpio. `authorization` (motor de publicación automática) sigue en `not_granted` y el guard lo exige.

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

El [inventario verificable](inventario.json) define los nombres y, desde LAB-03.5, registra los IDs remotos aprovisionados y la captura de producción efectiva ([evidencia](captura-produccion-2026-12-08.md)), con `authorization: not_granted` y, desde LAB-04, `lab_deployment_authorization: granted`. El guard valida ese inventario completo (también contra colisiones con producción) pero el build remoto sigue exigiendo `lab_deployment_authorization: granted`; el [procedimiento de subida y activación](lab-03-5-procedimiento.md) parte de ahí. La primera autorización corresponde al motor de publicación y el guard exige que siga denegada. La segunda solo permite preparar y verificar la configuración del Worker del lab tras una aprobación explícita. El build remoto requiere además una captura de D1, KV y audiencias efectivos de producción para comprobar colisiones, junto con el TOML versionado. Los IDs de `wrangler.laboratorio.toml` son ficticios y solo se usan en Miniflare. `wrangler.toml` conserva los mismos bytes que en el commit base.

La primera fase admite lectura de catálogo y de estados sintéticos. Los métodos de escritura, panel, reportes, cron, analítica, publicidad y sitemap quedan bloqueados. Se desactiva el acortador y se usan las URLs públicas originales. El build verifica que los assets no incluyan Linkzip, Turnstile o Ezoic. Las pruebas de navegador bloquean cualquier solicitud externa durante el recorrido y registran intentos hacia integraciones. Las referencias públicas a terceros siguen siendo parte del catálogo. El Worker aplica cabecera global `X-Robots-Tag: noindex, nofollow, noarchive`, `Cache-Control: private, no-store` y, solo a peticiones autenticadas, `X-Vet24-Lab-Build` con el SHA del build. El robots del lab excluye todo rastreo.

## Identidad visual y aislamiento (LAB-04.5)

- **Franja superior** «LABORATORIO · ENTORNO EXPERIMENTAL» integrada como primer elemento de la cabecera fija, en amarillo `#facc15` con texto `#111827` (contraste ≈ 11,7:1), con el SHA del build (12 caracteres; el completo en `meta[name="vet24-lab-build"]` y `data-lab-build`). Si el build sale de un árbol con cambios, añade «con cambios sin confirmar». Sustituye al aviso flotante anterior.
- **Pestaña:** prefijo `[LAB]` en el título de todas las páginas, favicon propio (matraz sobre amarillo, SVG, ICO y `apple-touch-icon`) que reemplaza también `/favicon.svg` y `/favicon.ico`, y `theme-color` `#facc15` donde el navegador lo admite.
- **Separación de producción:** los componentes `src/components/lab/LabHead.astro` y `LabBanner.astro` no generan nada; solo `astro.config.laboratorio.mjs` los sustituye por `src/laboratorio/*`. La bandera `IS_LAB` (`src/lib/lab-flag.ts`) se define en tiempo de compilación. El cliente del build de producción es idéntico byte a byte al de `main` `c482c8d`.
- **Enlaces y metadatos:** canonical, `og:url`, `twitter:url`, JSON-LD y enlaces internos usan `SITE_ORIGIN`; los enlaces absolutos a `https://vet24cr.com/` del contenido Markdown se vuelven relativos en el build del lab. Discovery (`llms.txt`, `api-catalog`, OpenAPI, `api/readme.md`) apunta al lab.
- **Retirado del artefacto:** `_redirects`, la clave de IndexNow de producción (archivo raíz `.txt` cuyo contenido es su nombre) y cualquier rastro de Ezoic, Linkzip, Turnstile, Google Fonts, jsDelivr, IndexNow o Google Analytics: `build.mjs` falla si aparecen o si un HTML/CSS carga recursos de terceros. El inventario de hosts referenciados queda en `dist-laboratorio/hosts-externos.json`.
- **Terceros:** Outfit, Plus Jakarta Sans y Leaflet 1.9.4 se sirven desde el propio lab ([procedencia y licencias](../../vendor/laboratorio/VENDOR.md)); Leaflet conserva su SRI. Las únicas peticiones externas del navegador son las teselas de OpenStreetMap del mapa. Los enlaces del catálogo a sitios de clínicas, Waze, WhatsApp, Google Maps y fuentes del blog se conservan: son navegación iniciada por el usuario, no cargas automáticas.
- **Respuestas informativas:** tras superar Access, las rutas deshabilitadas (404), las escrituras (405, con `Allow: GET, HEAD`) y las rutas mal codificadas (400) devuelven una página HTML con la franja o JSON en `/api/*`, sin recursos externos. Los códigos y las cabeceras de seguridad no cambian. Sin sesión, el Worker sigue respondiendo 403 sin cuerpo ni cabecera de build. `GET /api/status-override` sin `slug` mantiene su 503 `LIVE_NOT_READY` original (sondeo cerrado a propósito, compartido con producción).
- **Contraste:** `src/laboratorio/lab.css` corrige los fallos de axe en ambos temas (tokens del tema claro más oscuros; texto oscuro sobre turquesa y rojo más profundo en botones de emergencia del tema oscuro; textos atenuados; subrayado de enlaces en párrafos). Son candidatos a promoverse a producción en una tarea propia.

## Cuenta compartida y control de credenciales

El rol Editor individual permite publicar versiones del Worker del lab con un token separado. Cloudflare permite adjuntar recursos de la misma cuenta con ese rol, incluso si el token carece de permisos directos sobre D1 o KV. Por eso el control de bindings de LAB-02 exige inventario revisado, lista permitida y validación del artefacto antes de invocar Cloudflare. La cuenta compartida deja ese riesgo residual si una credencial se usa fuera del flujo o se modifica el artefacto después de revisarlo. Mantener la publicación automática deshabilitada hasta aprobar este alcance. [Roles de Workers y permisos de bindings](https://developers.cloudflare.com/workers/authorization/workers/)

El aprovisionamiento y las migraciones remotas pueden requerir permisos de cuenta. Si Cloudflare no permite el alcance individual necesario para D1, mantener la migración como operación manual supervisada. Usar una credencial operativa efímera y separada, verificar el UUID del lab antes de actuar y revocar la credencial al terminar. El workflow carece de esa credencial. El guard local rechaza nombres de credenciales operativas conocidas y archivos privados de entorno. El guard no puede inferir, por el valor de un token, sus permisos reales. Verificar el alcance en Cloudflare antes de aprobar cualquier secreto.

## Ejecución local

Desde este worktree, sin archivos de entorno privados ni tokens operativos:

```powershell
npm ci
node scripts/laboratorio/build.mjs
node --test tests/laboratorio/guard.test.mjs tests/laboratorio/manifest.test.mjs tests/laboratorio/artifact.test.mjs
npx --no-install wrangler d1 migrations apply vet24_db_laboratorio --config wrangler.laboratorio.toml --local --persist-to .wrangler-laboratorio
npx --no-install wrangler d1 execute vet24_db_laboratorio --config wrangler.laboratorio.toml --local --persist-to .wrangler-laboratorio --file scripts/laboratorio/seed.sql
npx --no-install playwright test --config playwright.laboratorio.config.ts
```

Playwright usa Chromium (proyectos `escritorio` y `móvil`, Pixel 7) y WebKit (proyectos `webkit-escritorio` y `webkit-iphone`, iPhone 15 Pro). Instalarlos con `npx --no-install playwright install chromium webkit` si faltan; con `--project` se ejecuta un subconjunto. Si Chromium ya está instalado fuera de Playwright, `PW_CHROMIUM=<ruta>` lo usa. WebKit en Linux aproxima Safari; no sustituye una comprobación en un iPhone real. Las pruebas cubren franja, título, favicon, `theme-color`, SHA, solapes y desbordes en ambos temas, axe WCAG 2.1 AA, Leaflet local con SRI, tráfico externo (solo teselas OSM, abortadas), integraciones prohibidas, respuestas informativas y 403 sin sesión. Para iniciar el sitio manualmente, usar `npx --no-install wrangler dev --config dist-laboratorio/server/wrangler.json --ip 127.0.0.1 --port 8797 --persist-to .wrangler-laboratorio`. El modo local admite solo loopback. La compilación escribe en `dist-laboratorio` y restaura el puntero de compilación de Wrangler para evitar que un comando productivo por defecto elija el build del lab.

D1 arranca desde las migraciones versionadas `0001_admin_panel.sql` y `0002_proposal_runner.sql`. La semilla idempotente crea una fila en `admin_overrides` para `lab-clinica-sintetica`. Este slug se lee en `GET /api/status-override?slug=lab-clinica-sintetica`. Los fixtures no extraen tablas ni backups de producción. Para cambios futuros, ensayar la migración sobre D1 vacía y sobre el esquema previo, conservar el orden y verificar `d1_migrations`. [Comandos de D1](https://developers.cloudflare.com/d1/wrangler-commands/)

## Política de Cloudflare Access

Estado real: ver «Estado actual». Lo que sigue es el diseño de referencia; la configuración aplicada se aparta de él en el MFA (desactivado por decisión del propietario) y usa una sola IdP.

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

Proponer la revisión que registra `lab_deployment_authorization: granted`, los IDs reales y la captura productiva en `inventario.json`. Conservar `authorization: not_granted`. Verificar que todos los recursos pertenecen al laboratorio. Preparar Access antes de conectar el subdominio. En una sesión sin credenciales operativas, el siguiente comando genera el build remoto y valida su configuración efectiva. Con el inventario actual (`granted`, consumido por LAB-04) compila si el árbol está limpio: ejecutarlo no autoriza publicar el resultado.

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

## Determinismo del artefacto (LAB-04.5)

Dos builds del mismo commit, en la misma ruta y máquina, producen hoy 348 de 349 archivos idénticos. El restante es el chunk `entrypoints_*.mjs` del servidor, y solo difiere en el manifiesto serializado de Astro:

1. **Clave de server islands** (`key`): Astro la genera aleatoria en cada build para cifrar las props de las islas. No se fija: hacerlo pondría en el repositorio una clave criptográfica solo para aparentar reproducibilidad.
2. **Orden de la lista `assets`**: depende del orden en que termina el prerenderizado en paralelo. El contenido es el mismo.

Causas adicionales entre máquinas o rutas distintas:

3. **Rutas absolutas** del directorio de compilación (`rootDir`, `srcDir`, `outDir`…) en ese mismo manifiesto y en `server/wrangler.json`. Astro las usa en tiempo de ejecución para resolver scripts, así que reescribirlas después de compilar rompe el prerenderizado (se probó con un plugin `renderChunk` y se descartó).
4. **Fin de línea CRLF** en checkouts de Windows con `core.autocrlf`.

Corregido en esta entrega: Astro incrustaba en el bundle de servidor variables de entorno de la máquina de build cuyo nombre aparece en un módulo que usa `import.meta.env` sin punto (por ejemplo `_`, que bash fija a la ruta del último comando: `{ _: "/usr/bin/env" }`, o `CI`, que GitHub Actions fija a `true`). El build de producción sigue haciéndolo: hoy solo con valores inocuos, pero una variable con un nombre que aparezca en el código acabaría en el bundle productivo (riesgo residual anotado en `docs/seguridad-aplicada.md`). El build del lab ahora se lanza con una lista cerrada de variables (`buildEnv`), la bandera `IS_LAB` sustituye a `import.meta.env?.PUBLIC_VET24_LAB` y `build.mjs` falla si el objeto de entorno del bundle contiene algo más que las variables públicas conocidas.

Consecuencia operativa, sin cambios: se aprueban **bytes exactos**. El artefacto revisado y su manifiesto SHA-256 son los que se suben, sin recompilar (`lab-03-5-procedimiento.md` §1–2). Para comparar después un despliegue con un SHA de Git, usar una comparación normalizada (clave, orden de `assets` y rutas), como la de la auditoría.

El manifiesto (`scripts/laboratorio/manifest.mjs`) rechaza ahora enlaces simbólicos (a archivo, a carpeta o en la raíz), enlaces duros, FIFOs, sockets, dispositivos y rutas con `..`, barras invertidas, rutas absolutas o caracteres de control; inspecciona cada entrada con `lstat` sin seguir enlaces. `tests/laboratorio/manifest.test.mjs` reproduce cada caso.


## Evidencia local de LAB-04.5 (2026-12-08)

Rama `fix/lab-04-5-consolidacion` sobre `feat/lab-vet24cr` `2c9d0bf`. Nada de esto se ejecutó contra Cloudflare.

| Comprobación | Resultado |
| --- | --- |
| Build del laboratorio | Correcto. Wrangler efectivo dentro de las listas permitidas; clave IndexNow retirada; sin orígenes productivos ni integraciones prohibidas; ninguna carga automática de terceros desde HTML/CSS; entorno del bundle limitado a variables públicas |
| Build de producción | Cliente idéntico byte a byte a `main` `c482c8d` (`diff -rq`). Servidor: mismas diferencias de agrupación de chunks y rutas que ya tenía `2c9d0bf`, más el chunk `seo` que resuelve `SITE_ORIGIN` a `https://vet24cr.com` |
| Unitarias del laboratorio | `guard` 11/11, `manifest` 13/13 (enlaces simbólicos, enlaces duros, FIFO, socket, dispositivo, saltos de línea, barras invertidas, rutas), `artifact` 5/5 |
| Suite unitaria completa y tipos | 191/191; `astro check` y `tsc --noEmit` sin errores |
| D1 local | Base vacía: dos migraciones aplicadas; segunda pasada «No migrations to apply»; semilla aplicada dos veces, una sola fila `lab-clinica-sintetica` (revisión 1) |
| Playwright del laboratorio | Chromium escritorio y Pixel 7: 16/16. WebKit (escritorio e iPhone 15 Pro) se ejecuta en CI |
| Accesibilidad | axe WCAG 2.1 AA: 0 infracciones en 9 páginas, temas claro y oscuro, 1366 px y 390 px (antes: 688 nodos con contraste insuficiente) |
| e2e de producción | 104 superadas, 11 fallidas, 11 omitidas, **las mismas 11 que en `main`**: pruebas del mapa que no pueden cargar Leaflet desde jsDelivr porque la red de la sesión lo bloquea |
| Determinismo | Dos builds seguidos: 348 de 349 archivos idénticos; el restante difiere solo en la clave de server islands y el orden de `assets` |

## Seguridad del artefacto LAB-04.7

Ver [procedimiento local y modelo de amenaza](lab-04-7.md).
