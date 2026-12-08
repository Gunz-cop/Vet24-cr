# Primer aprovisionamiento remoto de Vet24CR Laboratorio

**Estado de esta revisión** · `authorization: not_granted` · `lab_deployment_authorization: granted` (solo LAB-04) · H-11 abierta

**LAB-04 / LAB-04.5 (2026-12-08):** los pasos 4 y 6 ya se ejecutaron. Leído en remoto por la auditoría LAB-04.2/04.3: versión activa `55c1b0a1-5f46-41ea-afdc-d585fd2cdf48`, deployment `20b6d349-6d8b-473e-ad17-7cd4012ec583`, dominio `laboratorio.vet24cr.com` conectado, Access con una IdP y MFA desactivado por decisión del propietario, alias apagados y reversión `e4fca367` disponible. Del paso 7 se hizo la parte anónima (redirección a Access en 35 casos); **la parte con identidad admitida sigue pendiente**. La credencial de la subida tuvo lectura de toda la cuenta (desviación de mínimo privilegio) y está **pendiente de revocación**. Estado consolidado en [README.md](README.md#estado-actual-lab-045-2026-12-08).

**LAB-03.5 (2026-12-08):** los pasos 2 y 3 (D1, KV, Worker de arranque `e4fca367-a743-4cea-9d61-77da45380226` y aplicación de Access con denegación total) y la migración del paso 5 ya se ejecutaron y están registrados en [captura-produccion-2026-12-08.md](captura-produccion-2026-12-08.md). No se repiten. Lo que sigue pendiente es el paso 4 (build remoto, que exige `granted`), el 6 y el 7: ver [lab-03-5-procedimiento.md](lab-03-5-procedimiento.md).

El procedimiento requiere aprobación explícita antes del primer cambio en Cloudflare. `authorization` corresponde al motor de publicación y permanece en `not_granted`. Una revisión posterior registra `lab_deployment_authorization: granted` para el laboratorio. Ese campo permite al guard preparar y validar Wrangler, sin ejecutar el aprovisionamiento ni habilitar el motor. El primer despliegue será manual, con dos operaciones separadas de upload y activación. El push de `feat/lab-vet24cr` solo ejecuta validación en GitHub Actions. El trigger de producción en Cloudflare se mantiene en `main`, según la verificación directa del propietario.

## 1. Fijar alcance y capturar el estado inicial

Trabajar en un checkout limpio del SHA revisado. Ejecutar `npm ci` y verificar el run verde de **Vet24CR Laboratorio** para ese SHA. Confirmar el ID de la cuenta existente y de la zona `vet24cr.com`. En el panel, guardar el estado inicial del Worker `vet24-cr` y su deployment ID, dominios, rutas, cron, nombres y IDs de bindings, Access y fuente de Workers Builds. Registrar los IDs de los recursos productivos y el SHA remoto de `main`. En **Workers & Pages → vet24-cr → Deployments** identificar el deployment actual y todas las versiones con tráfico. Inspeccionar los bindings de esas versiones y anotar el nombre y UUID de cada D1 y el nombre e ID de cada namespace KV. Cotejar con los recursos de almacenamiento en la cuenta. En **Zero Trust → Access controls → Applications**, recoger las audiencias efectivas de las aplicaciones productivas. Si el panel de configuración muestra cambios pendientes, tomar como referencia las versiones que sirven tráfico. No leer contenido de D1 productiva ni valores de secretos.

```powershell
git status --short
git rev-parse HEAD
git ls-remote origin refs/heads/main
npx --no-install wrangler whoami
npx --no-install wrangler d1 list --config wrangler.laboratorio.toml
npx --no-install wrangler kv namespace list --config wrangler.laboratorio.toml
```

Confirmar que ni el panel ni DNS muestran un Worker, registro, dominio personalizado, ruta o aplicación Access preexistente que gestione `laboratorio.vet24cr.com`. Si encuentra uno, detener el procedimiento y reconciliar el inventario antes de crear o sustituir cualquier recurso. Registrar la lista de alias/versiones y las políticas de previews que afecten al Worker del lab. Reservar la rama `laboratorio` para integración posterior, sin asociar Workers Builds.

| Operación | Permiso mínimo de trabajo |
| --- | --- |
| Inventario | Lectura de cuenta, metadatos Workers, rutas/DNS de la zona, D1, KV y Access, según la consulta. |
| Crear Worker | Workers Admin a nivel de producto para el aprovisionamiento inicial. Retirarlo de la sesión al terminar. |
| Crear y migrar D1 | D1 Write en la cuenta. Operador temporal, aislado de CI, con comprobación de nombre y UUID antes de aplicar o restaurar. |
| Crear KV | Workers KV Storage Write en la cuenta durante el aprovisionamiento. |
| Crear grupo y aplicación | Access: Apps and Policies Write y permisos del grupo/IdP aplicable. Aplicar únicamente al lab. |
| Asociar dominio | Editor del Worker y Workers Routes Write sobre la zona. Si una operación separada modifica DNS, requiere permisos de DNS de la zona. |
| Subir y activar una versión | Editor **individual** del Worker `vet24-cr-laboratorio` ya existente. Sin permisos de ruta/DNS, Access, escritura GitHub, D1 ni KV. |

En una cuenta compartida, el permiso para editar un Worker permite adjuntar recursos de esa cuenta. El control es validar el inventario y el artefacto con revisión humana previa, limitar el token al Worker del lab, usarlo solo en esa sesión y revocarlo al terminar. Un token D1 con alcance de cuenta exige verificación manual del destino. [Permisos de Workers](https://developers.cloudflare.com/workers/authorization/workers/)

## 2. Crear D1 y KV, y preparar Access

Tras la aprobación, crear los dos recursos y registrar los identificadores que devuelve cada comando. Usar el filtro exacto de nombre al comparar las listas. Mantener los IDs fuera de `wrangler.toml`.

```powershell
npx --no-install wrangler d1 create vet24_db_laboratorio --config wrangler.laboratorio.toml --update-config=false
npx --no-install wrangler kv namespace create vet24_sessions_laboratorio --config wrangler.laboratorio.toml --update-config=false
npx --no-install wrangler d1 list --config wrangler.laboratorio.toml
npx --no-install wrangler kv namespace list --config wrangler.laboratorio.toml
```

En **Zero Trust → Access controls → Applications**, crear **Self-hosted and private → Add public hostname** para `laboratorio.vet24cr.com`, sin prefijo de ruta. Nombre `Vet24CR Laboratorio`. Política inicial de denegación por defecto. Crear Allow solo para el grupo dedicado con MFA e IdP autorizados, sesión de ocho horas y sin Bypass. Registrar el emisor HTTPS y la audiencia de la aplicación. Comparar la audiencia contra las aplicaciones productivas del panel, ya que Wrangler no contiene necesariamente los valores desplegados. Mantener la aplicación cerrada al público mientras se prepara el Worker. [Aplicaciones autoalojadas de Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)

## 3. Crear un Worker de arranque cerrado

En Workers & Pages, crear `vet24-cr-laboratorio` en la cuenta confirmada, sin integración Git ni rutas. Si el panel exige un primer despliegue durante la creación, usar un arranque explícito y revisado que responda 403 a todo y carezca de bindings. Ejemplo para los archivos de un directorio descartable, completando solo el account ID aprobado:

```text
# wrangler.bootstrap.toml
name = "vet24-cr-laboratorio"
account_id = "<ACCOUNT_ID_VERIFICADO>"
main = "closed.mjs"
compatibility_date = "2026-06-09"
workers_dev = false
preview_urls = false

# closed.mjs, en archivo separado
export default { fetch() { return new Response(null, { status: 403 }); } };
```

Solo en ese escenario, autorizar por separado el arranque y ejecutar `npx --no-install wrangler deploy --config <RUTA_ABSOLUTA_BOOTSTRAP> --name vet24-cr-laboratorio` con la identidad administrativa temporal. Desde el panel del Worker verificar que **workers.dev** y **Preview URLs/Version URLs** están desactivados, que no hay configuración de Previews automáticos, alias ni rutas, y que el arranque no tiene cron, correo, D1 ni KV. Registrar la versión de arranque como destino de rollback inicial. No activar una protección global que abarque otros Workers de la cuenta. [Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/) · [Access para Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)

## 4. Aprobar inventario y preparar el artefacto

Registrar solo `lab_deployment_authorization: granted` en una revisión separada de [inventario.json](inventario.json). Completar los IDs y la audiencia del laboratorio y `remote.production_effective` con `worker`, `account_id`, `version_ids`, `d1_ids`, `kv_ids` y `access_audiences` de la captura anterior. Antes de compilar, dos personas cotejan D1, KV y Access del lab con las versiones y aplicaciones productivas efectivas, además de los valores versionados. El guard rechaza capturas ausentes o incompletas, otra cuenta y cualquier coincidencia de D1, KV o audiencia. Si cambian las versiones activas, repetir la captura y revisar el inventario antes de publicar. Desde una sesión sin tokens operativos:

```powershell
node scripts/laboratorio/build.mjs remote
if ($LASTEXITCODE -ne 0) { throw 'Build de laboratorio fallido' }
node scripts/laboratorio/verify-remote.mjs
if ($LASTEXITCODE -ne 0) { throw 'Configuraciones fuera del inventario aprobado' }
$labCfg = 'dist-laboratorio/server/wrangler.json'
$labEffective = Get-Content $labCfg -Raw | ConvertFrom-Json
$labEffective | Select-Object name, account_id, workers_dev, preview_urls, assets, d1_databases, kv_namespaces
Get-ChildItem dist-laboratorio -Recurse -File |
  Sort-Object FullName |
  Get-FileHash -Algorithm SHA256
```

Conservar SHA y manifiesto de hashes. Revisar que el config efectivo contiene solo `ASSETS`, `DB` con el UUID del lab y `SESSION` con su ID KV. Verificar `LAB_MODE=access`, ambas banderas falsas, ejecución antes de assets, sin cron, servicios, correo, rutas, bindings remotos de desarrollo ni valores productivos. Usar los mismos bytes para publicar.

## 5. Migrar exclusivamente la D1 del laboratorio

En una sesión distinta con permisos D1, confirmar cuenta y UUID mediante inventario y `d1 info`. Si la base ya tiene datos sintéticos, guardar un bookmark antes del cambio. Para el primer arranque, aplicar las dos migraciones versionadas y la semilla si está autorizada.

```powershell
$labDb = 'vet24_db_laboratorio'
$labDbConfig = 'wrangler.laboratorio.remoto.json'
npx --no-install wrangler d1 info $labDb --config $labDbConfig
npx --no-install wrangler d1 time-travel info $labDb --config $labDbConfig
npx --no-install wrangler d1 migrations list $labDb --config $labDbConfig --remote
npx --no-install wrangler d1 migrations apply $labDb --config $labDbConfig --remote
npx --no-install wrangler d1 execute $labDb --config $labDbConfig --remote --file scripts/laboratorio/seed.sql
npx --no-install wrangler d1 migrations list $labDb --config $labDbConfig --remote
npx --no-install wrangler d1 execute $labDb --config $labDbConfig --remote --command "SELECT clinic_slug, revision, active FROM admin_overrides WHERE clinic_slug = 'lab-clinica-sintetica'"
```

Detenerse ante cualquier fallo. Esperar cero migraciones pendientes, y una fila de revisión 1 y `active=1` si se aplicó la semilla. Revocar la credencial temporal. [Comandos D1](https://developers.cloudflare.com/d1/wrangler-commands/) · [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

## 6. Subir, activar y abrir el dominio

Inmediatamente antes de publicar, repetir `node scripts/laboratorio/verify-remote.mjs` en la sesión sin credenciales. Comprueba tanto el JSON de migraciones como el Wrangler efectivo contra el inventario aprobado. En una sesión con Editor individual, comprobar nombre, cuenta y hashes. Subir la versión sin alias. Comparar el ID y los bindings de la versión que devuelve Cloudflare con el inventario antes de activarla. La segunda orden es una decisión manual explícita.

```powershell
$labCfg = 'dist-laboratorio/server/wrangler.json'
npx --no-install wrangler versions upload --config $labCfg --name vet24-cr-laboratorio
npx --no-install wrangler versions deploy '<ID_VERSION_LAB_VERIFICADA>@100%' --config $labCfg --name vet24-cr-laboratorio
npx --no-install wrangler deployments list --config $labCfg --name vet24-cr-laboratorio
```

Comprobar otra vez ambos alias deshabilitados y que la versión activa es la revisada. Con la aplicación Access ya registrada para el hostname, un operador de zona asocia el dominio mediante **Workers & Pages → vet24-cr-laboratorio → Settings → Domains & Routes → Add → Custom Domain**. Introducir solo `laboratorio.vet24cr.com`. Cloudflare gestiona el registro y certificado del dominio personalizado. Verificar TLS y empezar las pruebas antes de habilitar el grupo completo. [Dominios personalizados](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [Versiones y deployments](https://developers.cloudflare.com/workers/versions-and-deployments/)

## 7. Verificación remota y comparación con producción

- Sin cookies y con identidad fuera del grupo, comprobar `/`, `/favicon.svg`, un CSS real, `/api/catalog.json`, `/robots.txt`, `/admin` y un path inexistente. Se admite redirección a Access o denegación explícita, sin contenido del sitio. Ejemplo sin seguir redirecciones: `curl.exe -sS -D - -o NUL https://laboratorio.vet24cr.com/api/catalog.json`.
- Con identidad admitida, comprobar aviso en móvil y escritorio y respuestas 200 del catálogo, el CSS y la ficha, todas con `X-Robots-Tag: noindex, nofollow, noarchive` y caché privada. Confirmar robots restrictivo, sitemap 404, `GET /admin` 404 y `POST /api/report-incorrect/` 405. Si se sembró la D1, verificar que `GET /api/status-override?slug=lab-clinica-sintetica` devuelve el fixture.
- Probar el hostname `vet24-cr-laboratorio.<SUBDOMINIO_CUENTA>.workers.dev`, el nombre de versión que informa el panel y cualquier alias registrado, por ejemplo `<PREFIJO_VERSION>-vet24-cr-laboratorio.<SUBDOMINIO_CUENTA>.workers.dev`. Deben quedar inaccesibles, incluso con sesión válida del dominio del lab.
- Revisar que el Worker tiene únicamente el dominio previsto, sin cron y sin correo. Comparar deployment ID, rutas, triggers, Access, bindings y credenciales por nombre del Worker productivo con la captura inicial. Comparar SHA remoto de `main` y comprobar por GET que `https://vet24cr.com/` y `/api/catalog.json` mantienen el comportamiento previo. Si hubo cambios concurrentes, documentarlos y verificar su origen antes de cerrar.

## 8. Reversión

Si falla una prueba, desactivar temporalmente el Allow del lab y desvincular su dominio si el acceso anónimo alcanzó contenido. Mantener ambos alias deshabilitados. Con la credencial Editor del lab, volver al arranque cerrado o a la última versión aprobada:

```powershell
npx --no-install wrangler versions deploy '<ID_VERSION_ANTERIOR_LAB>@100%' --config dist-laboratorio/server/wrangler.json --name vet24-cr-laboratorio
```

Si el problema requiere revertir datos, mantener cerrado el lab y comprobar UUID y bookmark antes de una restauración explícita con la credencial de D1:

```powershell
npx --no-install wrangler d1 time-travel restore vet24_db_laboratorio --bookmark '<BOOKMARK_DEL_LAB>' --config wrangler.laboratorio.remoto.json
```

Verificar después ledger, fixture y versión. Revocar las credenciales temporales. Registrar recursos que permanezcan y dejar cerrado el lab hasta que pase el protocolo de validación. El [procedimiento de retiro](README.md#costes-recuperación-y-eliminación) describe cómo eliminar los recursos del lab si se autoriza.
