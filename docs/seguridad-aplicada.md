# Seguridad aplicada

Registro vivo de los controles de seguridad que **ya están aplicados** en `vet24cr.com`, para no repetir la auditoría cada vez que alguien pregunte «¿qué tenemos?». Se consulta aquí primero; solo se va a Cloudflare o al código para confirmar un dato dudoso.

- **Referencia:** OWASP ASVS 5.0. Los capítulos se citan de forma orientativa; todavía no hay una matriz formal requisito por requisito.
- **Alcance:** este repo (sitio Astro y Worker `vet24-cr`) y la zona `vet24cr.com` de Cloudflare.
- **Regla de mantenimiento:** quien cambie un control (en el repo o en la zona) actualiza la tabla y la fecha en la misma tarea. Lo no comprobado va en «Sin verificar», nunca en las tablas de arriba.
- **Última revisión completa:** 2026-11-28. Origen: lectura del código y de la API de Cloudflare ese día.

## 1. Zona de Cloudflare (`vet24cr.com`)

Se cambia en el panel o por la API, no en el repo. Valores leídos de la API el 2026-11-28.

| Control | Estado | ASVS (orientativo) |
| --- | --- | --- |
| Modo SSL/TLS | Full (strict). Estaba en Flexible; cambiado el 2026-11-28 | Comunicaciones |
| Always Use HTTPS | Activado el 2026-11-28 (estaba apagado; la redirección ya la hacía el Worker) | Comunicaciones |
| TLS mínimo | 1.2. Estaba en 1.0; cambiado el 2026-11-28. TLS 1.3 activo | Comunicaciones |
| Automatic HTTPS Rewrites | Activado | Comunicaciones |
| Encrypted Client Hello | Activado | Comunicaciones |
| HSTS | Se envía desde el repo (`max-age=31536000`, sin `includeSubDomains` ni `preload`); ver §3. **auditada y aprobada (2026-11-29)**; la zona no lo añade | Comunicaciones |
| DNSSEC | Activado el 2026-11-28 (de `disabled` a `pending`). El dominio está en Cloudflare Registrar, que publica el registro DS solo. **Confirmar que pasó a `active`** | Configuración |
| Reglas gestionadas del WAF (conjunto gratuito) | Activas | Configuración |
| Protección DDoS de capa 7 | Activa | Disponibilidad |
| Normalización de peticiones | Activa | Validación |
| Browser Integrity Check | Activado | Configuración |
| Nivel de seguridad | Medio | Configuración |
| Dominio del Worker | `vet24cr.com` apunta al Worker `vet24-cr` (dominio personalizado). `www` es un CNAME con proxy al raíz y redirige con 301 | Configuración |
| Correo: SPF, DKIM y DMARC | SPF y DKIM en `cf-bounce`; DMARC `p=reject`. No hay MX en el dominio raíz (no recibe correo) | Configuración |

## 2. Worker y despliegue (en el repo)

| Control | Dónde | Estado |
| --- | --- | --- |
| `run_worker_first` limitado a las rutas dinámicas (`/clinica/*`, `/provincia/*`, `/zona/*`, `/admin`, `/api/admin`, y los endpoints retirados) | `wrangler.toml` | Aplicado |
| Redirección canónica (host y HTTPS) en el middleware; los endpoints `/api/*` no se redirigen para no convertir una mutación en GET | `src/middleware.ts` | Aplicado |
| CI en cada push y PR con permisos `contents: read` | `.github/workflows/ci.yml` | Aplicado |
| El CI ejecuta build, tipos, pruebas, simulacro de despliegue y e2e con Playwright | `.github/workflows/ci.yml` | Aplicado |
| URL `workers.dev` y vistas previas | `wrangler.toml` no define `workers_dev` ni `preview_urls` (comprobado 2026-11-28); no se cambió. Decisión del dueño; no se verificó si el alias está activo | **Pendiente** (ver §7) |

## 3. Cabeceras de seguridad

**auditada y aprobada (2026-11-29)** (implementadas el 2026-11-28 en la rama `seguridad/vet24-cabeceras-reportes`, desplegadas el 2026-11-29 y verificadas en producción lo indicado en §6b).

Hay **dos vías y hay que tocar ambas** con la misma lista:

- Assets estáticos: bloque `/*` de `public/_headers`. Cloudflare **no** aplica `_headers` a las respuestas que genera el Worker.
- Respuestas del Worker (rutas de `run_worker_first`, páginas dinámicas, endpoints, redirecciones, panel): `SECURITY_HEADERS` en `src/lib/security-headers.ts`, aplicada en `src/worker.ts` a toda respuesta.

`tests/unit/security-headers.test.ts` falla si las dos listas divergen, si falta alguna cabecera o si se rompen `Link`/CORS. Las cabeceras existentes (`Link`, CORS, `Cache-Control` y `X-Robots-Tag` del panel) se conservan.

| Cabecera | Valor | Estado |
| --- | --- | --- |
| `Strict-Transport-Security` | `max-age=31536000` (sin `includeSubDomains` ni `preload`) | Implementada, auditada y aprobada (2026-11-29) |
| `X-Content-Type-Options` | `nosniff` | Implementada, auditada y aprobada (2026-11-29) |
| `X-Frame-Options` | `SAMEORIGIN` | Implementada, auditada y aprobada (2026-11-29) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Implementada, auditada y aprobada (2026-11-29) |
| `Permissions-Policy` | `geolocation=(self), microphone=(), camera=()` | Implementada, auditada y aprobada (2026-11-29). **Desvío:** se pidió `geolocation=()`, pero el sitio usa `navigator.geolocation` (orden por cercanía y SOS) y con `()` fallaban 7 pruebas e2e; `(self)` sigue bloqueando iframes de terceros |
| `Content-Security-Policy` | No definida (ver §7) | **Pendiente** |
| Respuestas del panel de administración | `Cache-Control: private, no-store` y `X-Robots-Tag: noindex, nofollow` (`protectResponse`) | Aplicado, conservado |

## 4. Panel de administración (`/admin`, `/api/admin`)

Controles confirmados en `src/lib/admin/auth.ts` y `src/middleware.ts`.

| Control | Estado |
| --- | --- |
| **Apagado por defecto:** `ADMIN_ENABLED="false"` y `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` y `ADMIN_SUBJECTS` vacíos. Con eso, el panel responde 503 | Aplicado |
| **Cloudflare Access ya protege el panel en el borde** (comprobado el 2026-11-29 por la API y con `curl`): aplicación «Vet24 administración por rutas», tipo autoalojada, sesión de 24 h, destinos `vet24cr.com/admin/*` y `vet24cr.com/api/admin/*`, con una política que permite un solo correo del dueño. `/admin/…` y `/api/admin/…` redirigen al inicio de sesión de Access para cualquier visitante. Los valores desplegados del Worker confirman que el panel sigue apagado: `ADMIN_ENABLED=false`, `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD` vacíos y ningún sujeto en `ADMIN_SUBJECTS` | Aplicado y verificado |
| `/admin` **sin barra final** no entra en la regla de Access (`/admin/*`): llega al Worker, que responde 503 porque el panel está apagado. Cuando se encienda, la verificación del JWT en el Worker lo rechazaría igualmente (defensa en profundidad), pero conviene añadir `vet24cr.com/admin` como destino de la aplicación de Access | **Pendiente** (menor) |
| Cuando se encienda: verifica el JWT de Cloudflare Access con `jose` (RS256, emisor, audiencia y `exp`/`nbf`/`sub` obligatorios) con JWKS remoto en caché | Implementado, sin probar en producción |
| Lista de sujetos autorizados (`ADMIN_SUBJECTS`) | Implementado |
| Solo responde en los orígenes de `ADMIN_ORIGIN`; si no, 403 | Aplicado |
| Mutaciones exigen `Origin` válido, cabecera `X-Vet24-Admin: 1` y `Sec-Fetch-Site: same-origin` | Aplicado |
| Cuerpo de las mutaciones con límite de tamaño | Aplicado |
| Identificador de petición (`X-Request-Id`) en las respuestas de error | Aplicado |

## 5. Endpoints públicos

| Endpoint | Control |
| --- | --- |
| `/api/report-incorrect` (POST) | Valida tipos y longitudes (clínica 200, motivo 120, descripción 5000, contacto 320); límite de 3 reportes por IP cada 15 minutos (consulta a D1 con parámetros). **auditada y aprobada (2026-11-29)** (2026-11-28): solo acepta `Origin: https://vet24cr.com` (`http://localhost:*` solo en desarrollo); otro `Origin` o ausencia de `Origin` → 403 `FORBIDDEN_ORIGIN`, también para curl y similares (decisión deliberada: el formulario del sitio siempre envía `Origin`; la cabecera es falsificable fuera de un navegador, así que esto frena el abuso desde otras webs, no a un script). La IP se guarda como HMAC-SHA-256 con la sal `REPORT_IP_SALT` (`src/lib/report-guard.ts`). El secreto `REPORT_IP_SALT` **existe en producción desde el 2026-11-29** (se creó por la API de Cloudflare a petición del dueño); si faltara, se usaría una sal de reserva pública que no protege contra fuerza bruta. Su efecto sobre un reporte real aún no se ha observado (ver el Historial) |
| `/api/report-incorrect` (POST) — **Turnstile** | **Implementado el 2026-11-30; auditada y aprobada; desplegada y verificada en producción el 2026-11-30** (rama `seguridad/vet24-turnstile`). Orden: `Origin` → cuerpo → Turnstile → límite por IP y guardado; no sustituye a los otros controles. Módulo puro `src/lib/turnstile.ts` (verifica contra `siteverify` con `secret`, `response` y `remoteip` = `CF-Connecting-IP`; `fetch` inyectable). Token ausente o vacío → `missing-token` sin llamar a la red; `success:false` o `hostname` distinto de `vet24cr.com` → `rejected`; red caída, respuesta no JSON o estado no 2xx → `unavailable`. El endpoint responde 400 `{"error":"CAPTCHA"}` (ausente o rechazado) y 503 `{"error":"CAPTCHA_UNAVAILABLE"}`. **Falla cerrado:** sin el secreto `TURNSTILE_SECRET_KEY` responde 503 y registra `console.error`; solo con `import.meta.env.DEV` usa la clave secreta de prueba de Cloudflare. **Clave pública del sitio** (no es secreta, está en el código, `src/lib/turnstile.ts`): `0x4AAAAAAGY6BYsR5oe2nf5P`; en desarrollo se usa la de prueba `1x00000000000000000000AA`. **Secreto `TURNSTILE_SECRET_KEY`:** lo creó el dueño en el Worker el 2026-11-29; nunca está en el repo y esta tarea no lo leyó. Formulario (`src/pages/clinica/[slug].astro`): widget con `api.js` (`async defer`, render explícito), el botón no envía sin token (muestra un aviso), el token va como `turnstileToken` y el widget se reinicia tras cualquier error. Un token de prueba en producción no pasaría: las claves de prueba devuelven `hostname: example.com`, que solo se admite en desarrollo |
| `/api/report-incorrect` (POST) — **Turnstile: `hostname` obligatorio y tiempo máximo** | **2026-11-30 — auditada, desplegada y verificada (2026-11-30)** (rama `seguridad/vet24-turnstile-hostname`). Tras `success:true`, `verifyTurnstile` exige que `hostname` exista, sea una cadena y coincida con `vet24cr.com` (con `allowDevHostnames`, también `localhost` y `example.com`); ausente, `null`, vacío, no cadena o distinto → `rejected`. La llamada a `siteverify` lleva `signal: AbortSignal.timeout(5000)` (`TURNSTILE_VERIFY_TIMEOUT_MS`); si se agota o falla la red, el `catch` devuelve `unavailable` (comprobado en pruebas con `TimeoutError` y `AbortError`). Pruebas en `tests/unit/turnstile.test.ts` |
| `/api/clinic-overrides/` | En la rama del motor, lectura de avisos públicos por sedes del catálogo, campos permitidos y `Cache-Control: no-store`. Pendiente de despliegue y verificación en producción. |
| `/api/status-override` | Solo `GET` y `HEAD` |
| `/api/analytics`, `/api/cron-check-links` | Retirados: responden 410 |
| `/api/catalog.json`, `/api/openapi.json`, `/llms.txt` | Datos públicos de solo lectura, CORS abierto |
| Métodos | `Access-Control-Allow-Methods: GET, HEAD` en todo el sitio |

## 6. Cambios de esta revisión (2026-11-28)

- SSL de Flexible a Full (strict). Comprobado antes: el único origen es el Worker; `www` es un CNAME al raíz.
- TLS mínimo de 1.0 a 1.2.
- Always Use HTTPS activado.
- DNSSEC activado (`pending`, a la espera del DS).
- Comprobado después: `http://` y `www` redirigen con 301 a `https://vet24cr.com/`, el sitio responde 200 y `/api/catalog.json` responde 200.

## 6b. Auditoría y verificación en producción (2026-11-29)

La ejecutó un auditor distinto de quien implementó. Se ejecutaron `npm run check` (0 errores), `npm test` (132 de 132), `npm run build:no-shorten`, y las pruebas e2e de Playwright (108 pasan, 0 fallan; 11 saltadas) con el Worker en local, y se leyó el diff completo. Se reprodujo `/api/report-incorrect` en local: origen ajeno, sufijo engañoso (`vet24cr.com.evil.example`), `localhost` en el build de producción y sin `Origin` dan 403; con origen válido guarda, y a la cuarta petición responde 429; el `ip_hash` guardado no coincide con SHA-256(ip) sin sal. Integrado a `main` y comprobado en producción:

| Qué | Resultado |
| --- | --- |
| Las cinco cabeceras en `/`, `/api/catalog.json`, `/llms.txt` y el 404 | Presentes. `Permissions-Policy: geolocation=(self), microphone=(), camera=()` |
| `POST /api/report-incorrect/` con `Origin` ajeno y sin `Origin` | 403 `FORBIDDEN_ORIGIN` |
| Páginas y API públicas | 200 |

**Incidente durante la verificación:** antes del despliegue, una petición de prueba con cuerpo `{}` y origen ajeno a producción devolvió 200 y **guardó un reporte vacío** («Sin clínica indicada», `contact` vacío) y probablemente envió un correo. Se hizo por descuido del auditor al preparar la comparación «antes». **Resuelto el 2026-11-29:** a petición del dueño se eliminó esa fila (id 14, creada el 2026-11-29 01:11:10). Se borró con una condición por `id`, `clinic_name`, `created_at` y `contact`, y afectó a 1 fila; quedan 13 reportes. No se tocó la fila id 11 (2026-09-06, motivo `verification`), que es anterior y ajena a la prueba.

**No verificado en producción:** que el formulario real de «reportar un dato incorrecto» siga funcionando con el filtro de origen (probar con un reporte real desde una ficha de clínica) y que la geolocalización funcione en el navegador con la nueva `Permissions-Policy`. El secreto `REPORT_IP_SALT` ya está creado (2026-11-29).

## 7. Pendientes

0. ~~Turnstile: exigir `hostname` y poner tiempo máximo a `siteverify`~~ **Implementado el 2026-11-30, auditada, desplegada y verificada (2026-11-30)** (ver §5). Queda aplicar la misma corrección en linkzip.uk si procede.

Ordenados por valor frente a esfuerzo. Al resolver uno, se mueve a la tabla que corresponda con su fecha.

1. Confirmar que DNSSEC pasó a `active` y anotar la fecha.
2. ~~Crear el secreto `REPORT_IP_SALT`~~ **Hecho el 2026-11-29.** Queda comprobar su efecto con el próximo reporte real: el `ip_hash` guardado debe medir 64 hex y no coincidir con el HMAC calculado con la sal de reserva pública. Al crearlo cambiaron los hashes: el límite de 15 minutos se reinició una vez, sin otro efecto.
3. Definir una CSP. Hay que contar con los scripts en línea de Astro y con Ezoic, si se usa. Probar antes en `Content-Security-Policy-Report-Only`. Va en las dos vías (§3).
4. ~~Turnstile en `/api/report-incorrect`~~ **Implementado el 2026-11-30** (ver §5): el dueño creó el widget y el secreto `TURNSTILE_SECRET_KEY` el 2026-11-29. Auditado y desplegado el 2026-11-30 y de despliegue; tras desplegar, probar un reporte real desde una ficha.
5. **Encender el panel (decisión del dueño):** la aplicación de Access ya existe (ver §4). Falta poner en el Worker `ACCESS_TEAM_DOMAIN` (`long-base-d235.cloudflareaccess.com`), `ACCESS_AUD` (la AUD de esa aplicación), `ADMIN_SUBJECTS` (el identificador del administrador) y `ADMIN_ENABLED=true`, añadir `vet24cr.com/admin` a los destinos de Access, y probar el flujo completo. Ese camino de verificación del JWT está implementado y probado con pruebas unitarias, pero nunca se ejercitó con Access real. El orden, los requisitos previos (migraciones, validación de D1 real, destinos de Access, ventana de quietud) y el interruptor de apagado están en [dictamen-predespliegue.md](admin/auditorias/dictamen-predespliegue.md) (§2.4 y §6).
6. Decidir si se desactivan `workers_dev` y `preview_urls` en `wrangler.toml` (no se tocó; ver §2 y «Sin verificar»).
7. Añadir Dependabot y un paso de revisión de dependencias al CI.
8. Reglas personalizadas en la zona (límite de peticiones sobre `/api/*`). Hoy no hay ninguna.
9. Auditar y desplegar lo marcado «auditada y aprobada (2026-11-29)» (§3 y §5) y comprobar con `curl -I` en producción, tanto en una página dinámica (`/clinica/...`) como en un asset estático.

10. **Gate de integridad de fichas (deuda y revisión territorial).** Implementado y probado, pero **no activo**: no hay workflow, CODEOWNERS ni check requerido. Juzga cada PR con el validador de la merge-base (`pull_request_target`, sin ejecutar código de la PR) y admite un único bootstrap verificable. Activación por fases, incluida la protección de `main` sin bypass para administradores: [ADR-001](admin/deuda/ADR-001-gate-deuda.md). Al activarlo, pasarlo a una tabla con su fecha.

## XML y XXE (revisado 2026-11-28)

**Conclusión: no hay superficie de XXE.** Los endpoints del Worker son de solo lectura o reciben JSON (`/api/report-incorrect`, panel de administración). No hay parsers de XML en el código ni en las dependencias.

| Dónde | Qué hace | Riesgo |
| --- | --- | --- |
| `scripts/verification/inspect-inline.mjs` | Script de verificación que usa `DOMParser` dentro de un navegador de pruebas sobre HTML propio | Ninguno |

**Cloudflare:** no hay un ajuste gratuito que configure parsers de XML. XXE se evita en el parser. En este repo no hace falta una regla de zona, porque ningún endpoint acepta XML.

## Resultado de la verificación de Turnstile en producción (2026-11-30)

Auditado de forma independiente y desplegado. Comprobado sin guardar datos (la tabla `reports` siguió con 13 filas, último id 13):

| Qué | Resultado |
| --- | --- |
| `POST /api/report-incorrect/` con cuerpo válido y **sin** token | 400 `CAPTCHA` |
| Con un token **falso** | 400 `CAPTCHA` (el secreto real está configurado; un 503 habría indicado secreto ausente o Cloudflare caído) |
| Con `Origin` ajeno | 403 `FORBIDDEN_ORIGIN` (sigue evaluándose antes del captcha) |
| La ficha `/clinica/agromedica-escazu` | Incluye la clave pública `0x4AAAAAAGY6BYsR5oe2nf5P` |
| `/`, ficha, `/api/catalog.json`, cabeceras de seguridad | 200 y presentes |

**Observaciones de la auditoría:** (1) la llamada a `siteverify` no tiene tiempo máximo (en linkzip.uk sí lo tiene); falla cerrado igualmente, pero conviene añadirlo. (2) En el build de producción el hostname devuelto por Cloudflare debe ser `vet24cr.com`: por eso las claves de prueba solo funcionan en desarrollo. (3) En los tests de extremo a extremo, una prueba de geolocalización (`tier2-boundaries` n.º 28) falló una vez al correr con todas las demás y pasó 6 de 6 sola: es inestable por tiempos y no depende de esta rama.

## Sin verificar

No se comprobó en esta revisión; no se debe dar por aplicado ni por ausente:

- Aplicaciones y políticas de Cloudflare Access: **ya comprobadas para Vet24** (ver §4, 2026-11-29). Siguen sin comprobarse las de los otros sitios (no hay aplicaciones de Access para ellos).
- Reglas del WAF a nivel de cuenta y ajustes de Bot Fight Mode.
- Qué headers añade Ezoic, si se usa (hay un registro de verificación en el DNS).
- Si existe una URL `vet24-cr.<cuenta>.workers.dev` activa (y si las vistas previas están activas).
- Las cabeceras en producción: ya se comprobaron en producción el 2026-11-29 (ver §6b).
- Si Cloudflare o Ezoic añaden o duplican alguna de estas cabeceras en el borde, y cómo se comporta HSTS con el proxy de Ezoic, si lo hay.
- El efecto real de `REPORT_IP_SALT` sobre un reporte guardado (el secreto existe, comprobado en la lista de secretos del Worker, pero no se escribió un reporte de prueba).
- El endpoint `/api/report-incorrect` de extremo a extremo con D1 y correo reales: las pruebas del `Origin` y de la sal son de unidad (el módulo importa `cloudflare:workers`, que Node no carga).
- El camino **exitoso** de Turnstile con el widget real en producción (un reporte completo con token válido): no se probó para no guardar datos ni enviar correo. El 2026-11-30 se comprobó que el secreto real funciona (cuerpo válido sin token o con token falso → 400 `CAPTCHA`, nunca 503) y que los reportes siguieron en 13. Falta que el dueño envíe un reporte real desde una ficha de clínica y lo borre si quiere.
- Con `wrangler dev` sobre el build de producción el camino «token válido → guardado» no es alcanzable con claves de prueba (el hostname `example.com` se rechaza a propósito); se probó con `astro dev`, donde `import.meta.env.DEV` es true.
- El formulario llama a `/api/report-incorrect` sin barra final: con `trailingSlash: always`, `astro dev` responde 404 y el Worker un 308 (que el navegador reenvía como POST con cuerpo). No se cambió (fuera de alcance) ni se verificó en producción.
- Que `X-Frame-Options: SAMEORIGIN` y `Permissions-Policy` no afecten al widget en producción: en local el widget de prueba se incrusta bien, pero esas cabeceras solo las añade el Worker de producción en el borde; no se comprobó contra `vet24cr.com`.
- Rutas de `src/lib/admin/` más allá de `auth.ts`: autorización por operación, validación de propuestas y escritura en D1.
- Las correcciones del 2026-12-05 (identidad por JWT, reservas 102, límites de `report-incorrect`, `redirect: "manual"` en Turnstile) solo se probaron en local (unitarias y Miniflare); no se verificaron contra Cloudflare Access ni contra siteverify reales.
- La propiedad de las reservas de idempotencia (token en `response_json`, escrituras condicionadas dentro de `db.batch`) se probó sobre SQLite local (`node:sqlite` y Miniflare). No se comprobó contra D1 real que `db.batch` aplique el lote entero de forma atómica con estas sentencias ni que `meta.changes` cuente igual; es el comportamiento documentado de D1, pero no se observó. Tampoco se observó la ventana de coexistencia de versiones del Worker durante un despliegue real (detalle y riesgos residuales en el informe, §4).
- El flujo de JWT con un token real de Cloudflare Access (`nbf`, `aud` y `sub`/correo contra `ADMIN_SUBJECTS`): nunca se envió uno a este Worker.
- Si fusionar a `main` despliega por sí solo con Workers Builds: la API de compilaciones respondió «Invalid token» el 2026-12-06.
- El esquema de `reports` y `clinic_overrides` de producción frente a `migrations/0001_admin_panel.sql` (las crea con `IF NOT EXISTS`, sin comparar columnas) y el efecto de aplicar `0001`/`0002` en la D1 remota.
- Qué hace la interfaz de administración ante un 409 `IDEMPOTENCY_CONFLICT` por cambio de hash tras un despliegue de catálogo (el servidor se probó; la interfaz no).
- `report-incorrect` mantiene un correo personal como destinatario por defecto en el código y acepta reportes con los tres campos vacíos: son decisiones del propietario, no se tocaron.
- ~~La tarea programada (`crons`)~~: ya no existe; `wrangler.toml` no tiene `[triggers]` y `src/worker.ts` no define `scheduled` (retirado por H-11; comprobado en la auditoría posterior del 2026-12-05).
- Protección de la rama `main` y accesos al repositorio en GitHub. Hay una configuración propuesta en el [ADR-001](admin/deuda/ADR-001-gate-deuda.md); no se aplicó ni se leyó la configuración remota.
- H34: que fusionar el candidato a `main` retire el cron de un minuto en Cloudflare (se esperaría al desplegar sin `[triggers]`; no se observó). Las garantías del motor corregidas en H34 (línea base, invalidación, reloj, congelación v3, filtro de enlaces) solo están probadas en simulación local; la entropía de la semilla, la clave HMAC real, el almacenamiento real del expediente y la autoridad de publicación H-11 no existen todavía.
- H35/H36: **H33-04 estuvo solo parcialmente cerrado** tras H34 (H35-01: una muestra escogida a mano verificaba contra el catálogo completo). H36 lo cierra **en simulación** para la relación pool↔catálogo (congelación v4). Siguen sin demostrar: el orden de compromiso pool↔semilla, el *grinding* y la entropía de la semilla y la custodia de la clave (necesitan sello temporal o baliza externa).
- H36: las garantías del expediente (rechazo sin efectos, reloj aceptado, integridad en reposo, revisiones/CAS, registro de protecciones) solo están probadas sobre el adaptador **simulado**: reloj atestiguado por el rol del llamador, clave HMAC de **fixture pública**, registro en memoria y CAS en memoria. Un retroceso completo del almacenamiento **no** se detecta sin una referencia externa de confianza, que no existe todavía. La atomicidad de `db.batch` en D1 no se observó.
- H36: el control `check:engine-boundary` analiza importaciones por expresiones regulares (no un parser completo) y el modo bundle busca marcadores derivados del motor; un acceso que no deje ni importación literal ni marcador (por ejemplo, código copiado a mano en `src/`) no lo detecta.
- H37: la atomicidad de `db.batch`, la clasificación de errores por mensaje, la restricción de 1 MiB y el reloj de la base se observaron **solo en Miniflare** (SQLite local). Siguen sin verificar en D1 remota: el comportamiento ante cortes, la latencia, el aislamiento y los mensajes de error.
- H37: la clave HMAC sigue siendo de **fixture pública**. El HMAC da integridad y autenticidad frente a quien no tiene la clave, **no confidencialidad**: los cuerpos del expediente y sus marcadores privados están en claro en D1.
- H37: el testigo de retroceso es simulado (en memoria o en el proceso de prueba); no existe todavía una referencia externa de confianza. Sin testigo, un retroceso completo del almacenamiento a un estado anterior auténtico sigue sin detectarse. Un testigo que se queda atrás permite retroceder hasta la última versión que observó.
- H37: los escritores del registro de protecciones y retiros no están autenticados (cualquiera con acceso a la base puede escribir eventos). Los retiros de 0003 se comparan por `href` exacto y por `host`, no por equivalencia semántica.
- H37: `committed()` solo resuelve un resultado incierto dentro de una ventana de 1024 versiones; fuera de ella responde `commit_outcome_unknown`. (H40: el almacén de continuidad conserva el registro completo; la ventana sigue siendo el valor por defecto fuera de él.)
- H40: la continuidad integral, el testigo y la cuarentena Git están probados **solo en fixture local** (Miniflare, repos bare temporales, testigo en memoria del proceso de prueba). El testigo no es una autoridad: no hay testigo externo real, ni durabilidad, ni autenticación de quien lo llama. La auditoría del expediente y los eventos de revisión 0003 quedan fuera de la unidad de continuidad. El almacén simulado (en memoria) no tiene capa de continuidad. Ninguna de estas garantías se observó en D1 remota.
- H41 (2026-12-10, revisión independiente **parcial**, solo fixture local): no se sostienen dos garantías descritas en §H40. El envío único de la ref falla si se pierden a la vez base y testigo y se usa otro UUID; la cuarentena Git falla si no se persisten ni la marca del testigo ni la compensación. Además, `.raw()` lee fuera del lote verificado. F4 no está aceptado ni integrado, así que no afecta a producción ni al laboratorio. Corregido en la rama `fix/h42-1-f4-correctivo` (siguiente punto).
- H42.1 (2026-12-10, solo fixture local): las correcciones de los dos P1 y de `.raw()` están probadas **por quien las implementó**. Falta la revisión independiente H42.2; hasta entonces F4 no está aceptado. La marca de envío protege frente a la pérdida de base y testigo, no frente a una copia o restauración del directorio de la fixture, a quien pueda escribir en él ni a un corte de energía. [Informe H42.1](admin/auditorias/h42/informe-h42-1.md).
- Escaneo completo (ASVS por requisito, pruebas de intrusión o análisis de dependencias). Está por decidir si se hace.

## Historial

| Fecha | Cambio |
| --- | --- |
| 2026-11-28 | Primera versión. SSL a strict, TLS mínimo 1.2, HTTPS forzado y DNSSEC activado (pendiente de confirmar). |
| 2026-11-28 | Añadida la revisión de XML y XXE. |
| 2026-11-28 | Cabeceras de seguridad en `public/_headers` y en el Worker (HSTS sin `includeSubDomains`, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` con `geolocation=(self)`); sin CSP. `/api/report-incorrect`: comprobación de `Origin` y hash de IP con sal (`REPORT_IP_SALT`, sal de reserva si falta). Todo **auditada y aprobada (2026-11-29)**. Turnstile y `workers_dev` sin tocar. |
| 2026-11-29 | Comprobado por la API que Cloudflare Access protege `/admin/*` y `/api/admin/*`, que el panel sigue apagado y que el Worker no tenía secretos. Anotado el hueco menor de `/admin` sin barra. |
| 2026-11-30 | **Turnstile en `/api/report-incorrect` y en el formulario de reporte** (rama `seguridad/vet24-turnstile`): módulo `src/lib/turnstile.ts`, verificación entre la validación del cuerpo y el límite por IP, widget con clave pública `0x4AAAAAAGY6BYsR5oe2nf5P`, secreto `TURNSTILE_SECRET_KEY` (creado por el dueño el 2026-11-29; no está en el repo). Falla cerrado. **Pendiente de auditoría y sin desplegar.** Probado en local solo con claves de prueba de Cloudflare (ver «Sin verificar»). |
| 2026-11-29 | **Creado el secreto `REPORT_IP_SALT`** en el Worker `vet24-cr` (valor aleatorio de 64 caracteres generado en el momento, no guardado en ningún sitio; creado con la API de Cloudflare a petición del dueño). Verificado que existe (aparece en la lista de secretos), que el sitio sigue sirviendo y que el filtro de origen sigue dando 403. **Su efecto no se probó escribiendo un reporte de prueba** (para no enviar un correo ni dejar datos): se comprobará con el próximo reporte real, cuyo `ip_hash` debe seguir midiendo 64 hex y dejar de coincidir con el HMAC calculado con la sal de reserva pública. |
| 2026-11-30 | `seguridad/vet24-turnstile` auditada de forma independiente (sin bloqueantes: 142 pruebas unitarias, e2e 109 pasan, falla cerrado sin secreto, con secreto que rechaza no se guarda nada) e integrada a `main`. Verificada en producción sin guardar datos. |
| 2026-11-29 | Propuesto el gate de deuda de fichas con validador de confianza y bootstrap verificable (ADR-001). Sin activar; sin cambios en la configuración remota. |
| 2026-11-30 | Anotado el pendiente de exigir `hostname` en la verificación de Turnstile y de añadir tiempo máximo a `siteverify` (prioridad baja). |
| 2026-11-30 | **Turnstile: `hostname` obligatorio y tiempo máximo de 5 s en `siteverify`** (rama `seguridad/vet24-turnstile-hostname`, `src/lib/turnstile.ts`): sin `hostname` de tipo cadena que coincida → `rejected`; `AbortSignal.timeout(5000)`, y el agotamiento cae en `unavailable`. Pruebas nuevas en `tests/unit/turnstile.test.ts`; dos pruebas existentes pasaron a incluir `hostname: "vet24cr.com"` en la respuesta simulada. **Pendiente de auditoría y sin desplegar.** |
| 2026-11-30 | `seguridad/vet24-turnstile-hostname` auditada de forma independiente (145 pruebas, 16 casos propios de hostname y corte del temporizador a los 5017 ms) e integrada a `main`; verificada en producción sin escribir datos (400 `CAPTCHA`, nunca 503; reportes siguen en 13). |
| 2026-12-05 | **Correcciones de la auditoría posterior** (rama `fix/public-runtime-audit-priority`, sin desplegar; detalle en [correcciones-prioritarias-runtime.md](admin/auditorias/correcciones-prioritarias-runtime.md)): la identidad del panel sale solo del JWT firmado (se elimina el respaldo de `Cf-Access-Authenticated-User-Email`); una reserva de idempotencia 102 de más de 120 s se puede retomar, y quien la retoma pasa a ser su único dueño: la reserva lleva un token privado, la toma lo reemplaza atómicamente y toda escritura de la operación y su estado final comprueban el token en la misma sentencia (un original lento ya no compite con el reintento); una reserva solo finaliza con éxito si su propia mutación ocurrió (reclamo atómico con la precondición de la entidad; dos claves sobre la misma entidad ya no producen un éxito falso) y el replay precede a la consulta de estado mutable; `/api/report-incorrect` lee el cuerpo con tope de 20 000 bytes (413), devuelve un código fijo en los 500, no registra el cuerpo si falta el binding de correo y limpia CR/LF del asunto; `siteverify` usa `redirect: "manual"`. Sin cambios en Cloudflare, en la autenticación ni en la configuración remota. **Pendiente de revisión y de despliegue.** |

| 2026-12-06 | **Dictamen predespliegue** (detalle en [dictamen-predespliegue.md](admin/auditorias/dictamen-predespliegue.md); sin cambios en Cloudflare, producción ni D1 remota; solo lectura): la aplicación de Access «Vet24 administración por rutas» sigue con los destinos `vet24cr.com/admin/*` y `vet24cr.com/api/admin/*` (faltan `/admin` y `/api/admin` sin barra); el Worker sigue con el panel apagado, sin `GITHUB_*` ni `ADMIN_BASE_COMMIT`; la D1 de producción tiene 3 tablas (`clinic_overrides`, `reports`, `search_analytics`) y ninguna de administración. Veredicto: **GO condicionado** para desplegar la rama con el panel apagado, **NO-GO** para encender el panel hasta cerrar los seis requisitos del dictamen. Comprobado con Miniflare que repetir una solicitud idéntica de `proposal()` tras cambiar el catálogo da 202 (repetición servida) si el cliente envía la ficha completa, y 409 `IDEMPOTENCY_CONFLICT` si cambia un campo no enviado o el serializador de horarios; no se crea ninguna operación nueva. |
| 2026-12-06 | **H34** (rama `fix/h34-consolidacion-h33`, sin desplegar): merge de `main` (#64) en el candidato del motor conservando el escritor legacy cerrado; el cron de `main` y `scheduled()` quedan fuera del candidato por servir solo al ejecutor legacy; correcciones H33-01…H33-09 en código local simulado. Sin cambios en Cloudflare, D1 remota ni producción. Ver §H34. |
| 2026-12-07 | **H36 · F4.0** (rama `feat/f4-0-dossier-domain`, sin fusionar ni desplegar): correcciones H35-01…H35-05 en código local simulado; expediente privado reorganizado en núcleo puro, puertos y servicio con contrato asíncrono; **nuevo control de CI `check:engine-boundary` / `check:engine-bundle`** (el runtime no puede importar ni alcanzar el motor). H33-04 reclasificado. Sin cambios en Cloudflare, D1 remota, producción ni runtime. Ver §H36. |
| 2026-12-07 | **H40 · continuidad integral F4** (rama local `fix/h40-f4-continuidad-invariantes`, sin push, sin PR, sin desplegar): correcciones H39-01…H39-07 solo en fixture local. Migración privada `scripts/clinics/dossier/migrations/0011_fixture_continuity.sql` fuera de `migrations/`; sin cambios en `src/`, `public/`, `wrangler.toml`, workflows, Cloudflare, D1 remota ni producción. Ver §H40. |
| 2026-12-08 | **H40.1 · cierre técnico** (rama `fix/h40-f4-continuidad-invariantes`, **publicada** con autorización explícita, solo esa rama; sin PR, sin fusionar, sin desplegar). **Cambio de CI:** `.github/workflows/ci.yml` añade la rama a `on.push.branches`; ningún otro paso, permiso ni disparador cambia. Antes de publicar, el responsable confirmó por la API de Cloudflare que solo existe el disparador de producción sobre `main`, que las compilaciones de ramas no productivas están desactivadas y que `ADMIN_ENABLED=false`. CI oficial en Linux en verde. Campaña de mutación: 269 mutantes, 0 supervivientes no equivalentes. Sin cambios de código del fixture, ni en `src/`, `public/`, `wrangler.toml`, Cloudflare, D1 remota o producción. Ver §H40. |
| 2026-12-10 | **H42.1 · correctivo F4** (rama `fix/h42-1-f4-correctivo`, publicada con autorización explícita; sin PR, sin fusionar, sin desplegar): marca de envío irreversible en la fixture Git, fase de observación con propietario y `.raw()` rechazada. **Cambio de CI:** `ci.yml` añade la rama a `on.push.branches`; nada más. Sin migraciones ni cambios en `src/`, `public/`, `wrangler.toml`, Cloudflare, D1 remota o producción. Ver §H42.1. |
| 2026-12-07 | **H37 · F4.1** (rama `feat/f4-1-dossier-d1`, espejo `claude/dossier-d1-persistence-bc778z`; sin fusionar ni desplegar): adaptador D1 **local** del expediente privado probado solo en Miniflare. Migración privada `scripts/clinics/dossier/migrations/0009_private_dossier.sql`, **fuera** de `migrations/` y sin binding en `wrangler.toml`. Manifiesto de filas sellado en la cabecera, retiros del registro como marcas hasheadas compatibles con 0003, guarda del registro y auditoría dentro de la confirmación, taxonomía de fallos y `commit_outcome_unknown`, reloj de servidor y testigo externo de retroceso. Sin cambios en `src/`, `public/`, Cloudflare, D1 remota ni producción. Ver §H37. |

### Candidato de control de adquisición P1 (inactivo)

Revisión del 2026-11-29. El candidato Node exige grant por URL exacta, sede y procedencia, con vigencia y permiso de reutilización. DNS IPv4 cancelable, conexión por IP fijada, validación TLS del host, límites de respuesta y prohibición de redirecciones comprobados por pruebas sintéticas y HTTPS local. El control sigue inactivo y fuera del Worker. En «Sin verificar» para el piloto real quedan la política de salida, los grants editoriales y la revisión de privacidad antes de persistir resultados. [Auditoría de adquisición](auditorias/motor-fichas/transporte-revisado-p1.md)

### Validación de enlaces de propuestas (candidato inactivo)

Adaptador puro de diagnóstico por campo ligado a snapshot, sin red ni escrituras; no conectado al API/runner. En Sin verificar: autoridad del repositorio privado de revisiones, revalidación antes de encolar/escribir, alias del acortador, proyección pública de evidencia y pruebas de integración. No se considera control aplicado.

### Registro privado de revisiones de enlaces (candidato inactivo)

Migración 0003 y repositorio D1 interno: hashes de href/host, referencias opacas, snapshots, CAS de eventos, revocación y retiros sin reactivación. No contiene cuerpos de fuente ni URLs crudas; hashes no anonimizan. No aplicado en D1 remoto ni conectado a API/runner. Sin verificar: autenticación y autorización de escritores, aislamiento y retención D1 real, revalidación ante revocación, proyección de evidencia pública H-11 y resistencia a escrituras directas de DB.

### Autorización editorial y revalidación de enlaces (candidato inactivo)

Roles por subject autenticado y configuración privada del servidor; actor no tomado del formulario. Recibo privado ligado a snapshot/campos/revisiones, reconsulta D1 antes de cada futura operación; no MAC ni autorización global. Sin verificar: integración de guard/roles y configuración real, persistencia privada del recibo, carrera entre D1 y GitHub, proyección H-11, pruebas end-to-end. No conectado a rutas ni runner y no desplegado.

### API de diagnóstico de enlaces (candidato deshabilitado)


## Diagnóstico administrativo de solo lectura (candidato)

POST `/api/admin/link-diagnostics/` para fichas existentes, detrás del guard Access y rol propose por subject. Por defecto deshabilitado; requiere ADMIN_LINK_DIAGNOSTICS_ENABLED=true y registro privado ADMIN_EDITORIAL_ROLES_JSON (no se configuraron). Valida esquema estricto, slug único, snapshot local, SHA de ficha en GitHub y blob SHA del caché comprometido; consulta solo D1 y API GitHub configurada, nunca URL aportada. Respuesta de códigos por campo, sin recibo privado, URLs, actor ni referencias. No encola ni escribe D1/Git, no concede autorización global. Prueba del Worker compilado: falta migración, snapshot incorrecto, autoafirmación inválida, diagnóstico hold y ninguna mutación. No se conecta aún al botón de guardar ni al runner; la propuesta legacy permanece sin este control, por lo que no activar escritura del flujo nuevo. Falta integración con UI, revalidación de outbox, control de carrera D1/Git y proyección H-11. Sin despliegue/configuración remota.

### Diagnóstico visual administrativo (candidato)

Consulta explícita de solo lectura, mapeo de códigos cerrados y render por textContent; respuestas viejas invalidadas al editar, timeout y cancelación. No modifica autorización de guardado, sin producción. Pendientes integración de escritura y control de coste de API; CI del Worker compilado añadida, no declarar aprobada hasta verificar.

### Verificación del caché de diagnóstico (candidato)


## Hito 23d — fallo de integración del diagnóstico y comprobación del caché

CI 46334055522: 288/288 unitarias; Worker compilado 2/3, falla el contrato D1 al esperar 200 tras migración (503 genérico), E2E no ejecutadas. No se confirma causa raíz: el catch anterior ocultaba etapa. Se sustituye dependencia de import JSON ?raw y metadato SHA por verificación de bytes Contents API (base64, tamaño, blob SHA-1 Git, path/tipo/encoding), equivalencia exacta con el JSON del bundle y timeout AbortController; fixture devuelve metadatos completos. Dos pruebas de equivalencia y contrapruebas. Códigos internos cerrados de etapa sin valores ni errores externos. Límite de respuesta se comprueba tras lectura de API fija confiable, no es límite de streaming. CI pendiente; no declarar corregido hasta verificar. Sin cambios en main, Turnstile, fichas, D1 remoto ni escritor.

### Frontera de publicación H-11 (candidato inactivo)

Proyector Node solo de enlaces existentes: verifica blob y equivalencia, no copia cuerpo/evidencia privada ni escribe Git. No representa control de privacidad integral ni prueba autoridad; H-11 sigue abierta, escritor legacy no conectado, pendientes pruebas de marcador en solicitudes Git, outbox, revalidación y revisión independiente. [Contrato](admin/frontera-publicacion-privada.md).

- CI 46334497461: 290/290 unitarias, Worker 2/3. Los códigos nuevos sitúan el fallo en cache_fetch, no se confirma todavía causa raíz. Se cambia redirect:error a manual (ninguna redirección se sigue, status no 2xx falla), separa etapa cache_body/cache_json y amplía fixture: contador de solicitudes, 302, hash alterado, comprobación de que ausencia de migración alcanza D1 y no falla por transporte. No rebajar expectativa 200 ni desactivar prueba. CI pendiente.

- CI 46334758619 y 46334864840: 292/293 unitarias, falla caso positivo de proyección CRLF (blocked, sin código en aserción); Worker y E2E no ejecutados. Se conserva prueba positiva CRLF y se añade LF, imprime motivo cerrado si falla. Se compara mapa Astro por entradas propias (no prototipo del contenedor), y se exige además equivalencia de datos completos mediante clinicSchema.strict antes/después contra lector estricto, sin normalizar finales de línea ni relajar comparación de cuerpo/bytes. Se distinguen fallos de parseo, equivalencia Astro y lector estricto; causa raíz por confirmar en CI. No se activa escritor.

### Outbox de publicación de enlaces (diseño, sin aplicar)

Cola segregada y aprobación específica, CAS/lease, revalidación y reconciliación antes de efectos Git; sin código ni migración nueva, legacy no modificado. Sin verificar: implementación, transición legacy, retención, atomicidad no disponible entre D1/GitHub, gate de merge y auditoría. [Contrato](admin/frontera-publicacion-privada.md).

- CI 46337015166 (#157): tipos aprobados, 292/294 unitarias, ambos positivos CRLF/LF fallan astro_projection_mismatch. Causa probable identificada en comparación del contenido con modo empty-with-spaces: relleno de posiciones de frontmatter cambia al cambiar longitud del escalar. Proyector utiliza modo remove para comparar cuerpo Astro sin relleno; mantiene comparación exacta de cuerpo lector estricto, mapas, schema y bytes esperados. Añade regresión específica que demuestra diferencia de padding y detección de cambio de cuerpo. Pendiente ejecución CI; no afirmar resuelto. Worker compilado sigue pendiente de ejecutar. No añadir funcionalidad hasta estabilizar.

### Outbox segregado D1 (candidato inactivo)


## Hito 24c — primera unidad del outbox privado (inactivo)

Base estable aeb54fe, CI 46337955947 success: 295/295 unitarias, 3/3 Worker, verificador URL y dry-run aprobados; 109 E2E primera ejecución + una flaky de proximidad aprobada, 11 omitidas. Se confirma corrección de padding Astro LF/CRLF y contrato del Worker. Migración aditiva 0004, tablas separadas intención/estado, permiso publish_links sin asignación real, escritura interna de sobre estricto con UUID servidor, aprobación única, hash canónico, plazo máximo 24h y batch transaccional. CAS de lease 120s acotado a vencimiento, hold por caducidad y cuarentena reconcile_required sin reintento automático. Cuatro pruebas Miniflare, CI pendiente. El módulo no acredita por sí solo aprobación humana, origen del artefacto ni hashes contra bytes, no revalida D1/roles para efectos Git y no ejecuta red. No hay endpoints, cron, avance de etapas remotas ni migración aplicada. La autoridad debe venir del futuro servicio privado de aprobación exacta y revalidación antes de cada efecto. No cambia legacy ni resuelve H-11. Pendiente prueba de filas legacy, operación de efectos, retención y auditoría. No activar producción.

### Endurecimiento Turnstile (solo rama, pendiente CI)


## Hito 24d — sincronización de main y endurecimiento Turnstile

CI 46338815768 success: 299/299 unitarias, 3/3 Worker, 110 E2E aprobadas, 11 omitidas, 0 flaky. Main 1eb0e5b solo añadió dos líneas al registro (hostname ausente y timeout pendientes); blobs de Turnstile y pruebas sin cambios respecto de b0e2bdb. Se incorpora main como segundo padre y se preserva su nota. En rama de integración se exige hostname exacto string incluso en dev (allowlist dev existente), se cancela fetch/lectura a los 5s con AbortController y se rechazan 3xx sin seguirlos. Tres pruebas nuevas (hostname ausente/mal tipado, redirect, timeout simulado) y ajuste del caso positivo. No se consulta secreto ni se envía reporte real; CI pendiente y no desplegado. No se modifica main ni linkzip.uk; pendiente del mantenedor coordinar cambio con otros repos. No activar el flujo de publicación.

### Comprobación previa a blob (simulación, inactiva)


## Hito 24e — comprobación previa al primer blob (simulación)

Se añade scripts/clinics/prepare-simulated-link-blob.ts: lectura primary de intención/lease, comprobación de actor publish_links, aprobación referenciada, base y ruta, reproyección de bytes desde fuente comprometida, SHA256 y SHA1 Git, revalidación D1 del recibo y segunda lectura de intención/lease. Reloj conservador: si la comprobación final cruza segundo se abstiene y requiere recomputar; no reanuda leases vencidas. Cuatro pruebas D1 locales con artefacto real sintético: bytes exactos, revocación, permisos/base/ruta/alias/lease, hash fabricado. Sin callbacks de escritura, sin Git real, sin persistencia de efecto ni transición de estado; se devuelve solo artefacto para simulación. El contexto de base/caché y aprobación sigue siendo dependencia confiable a implementar y auditar, no se prueba aquí contra GitHub ni se valida una aprobación humana independiente. No elimina carrera posterior al retorno. Falta registrar intención de efecto con CAS, simular pérdida de respuesta y reconciliar, después integrar escritor aislado. CI pendiente; Turnstile 85cd7c6 también pendiente. Sin despliegues ni migraciones remotas.

## Hito 24f — conciliación de Turnstile con main actualizado

Main d48cef6 incorpora la corrección auditada según su registro: hostname obligatorio y timeout 5s. Se integra como segundo padre, conservando las cuatro actualizaciones documentales y todas las pruebas de main, además de las pruebas de redirect y cancelación efectiva de nuestra rama. Se mantiene AbortController con temporizador hasta fin de lectura, redirect manual y constante pública TURNSTILE_VERIFY_TIMEOUT_MS de main; diferencia deliberada respecto a AbortSignal.timeout en main. No se reproduce ni verifica en producción lo informado por el mantenedor, no se consulta secreto ni se realizan reportes. CI 46342074626 success (302 unitarias, 3 Worker, 109 E2E + una flaky, 11 omitidas); 46342292450 success (306 unitarias, 3 Worker, 110 E2E, 11 omitidas, sin flaky). Nueva CI pendiente. Main no modificado. Se sigue con diario de efectos simulados, no escritura real.

### Diario de efectos simulados (inactivo)


## Hito 24g — diario de primera operación simulada (inactivo)

Migración 0005 exclusiva de simulación (no registro real de efectos). Reserva atómica por operationId con lease/version y huellas exactas de intención; unique impide repetir incluso si queda prepared. Revalidación y reproyección antes/después de respuesta local falsa; 3 resultados sintéticos confirmed/lost_response/wrong_blob. Ante respuesta perdida o SHA distinto, reconcile_required, sin retry. Si falla persistencia de cuarentena, prepared sigue bloqueando reejecución; no se afirma que el estado se haya guardado. No hay transporte Git, callback de efectos, cron, permisos o transición del outbox. No se persisten bytes, enlaces ni datos de fuente en diario. Cuatro pruebas nuevas con D1: concurrencia, respuesta perdida, SHA erróneo, revocación antes de reserva. CI pendiente. Falta prueba de revocación entre etapas, reconciliación de objetos reales (todavía no autorizada), verificación de fuente/base/caché y aprobación humana, transición legacy y H-11. No aplicar migración remota. No confundir simulated_verified con blob real ni autorización de publicación.

### Cálculo de objetos Git simulados (inactivo)


## Hito 24h — cálculo verificable de árbol y commit simulados

CI 46343037395 y 46343172210 success; última 312/312 unitarias, 3/3 Worker, 109 E2E + una flaky aprobada al reintento, 11 omitidas. Se añade plan-simulated-git-objects.ts: comprueba hash SHA-1 de bytes del commit base, reconstruye árbol raíz desde manifiesto plano de hojas, verifica hash contra commit (distingue commit/tree), exige path y blob original exactos, compara SHA-1 y SHA-256 del artefacto y confirmación simulada, sustituye un único blob con resto del árbol intacto, calcula commit sintético de padre único e identidad/mensaje fijos. Sin red, subprocess ni escrituras en módulo. Tres pruebas con Git nativo en repos temporales aislados, comparación de hash y diff exacto, manifiestos incompletos/duplicados/solapados, path y blob incorrectos. Alcance SHA-1, hasta 8192 hojas, 32 niveles, nombres UTF8, modos admitidos; no soporta árboles vacíos explícitos o manifiestos que no reconstruyan la raíz. El planificador no valida por sí mismo permisos, procedencia, base actual ni diario D1: requiere integración y revalidación futura. No es un ejecutor ni crea ramas o PR; CI pendiente. No aplicar migraciones ni publicar, H-11 abierta.

### 2026-11-30 · CAS editorial del diario sintético (H26-02)

El candidato local condiciona reserva y confirmación a la huella exacta del recibo, las últimas revisiones, ausencia de retiros por URL y dominio y vigencia según el reloj D1. Un resultado incierto exige reconciliación manual. En «Sin verificar» quedan D1 remoto, los adaptadores reales de publicación y la frontera de datos privados H-11. [Contrato y contrapruebas](admin/frontera-publicacion-privada.md#hito-262--cas-del-recibo-editorial)

### Adquisición revisada H28.2d/e (candidata, no activada)

En la rama de corrección: presupuesto por grupo de host, deduplicación estricta del plan, separación monotónica de intentos y cierre de la corrida si el transporte no confirma cancelación. El lote marca cruces de links entre sedes solo en el resultado interno. Las garantías son locales a una corrida y tienen las limitaciones descritas en el [informe](admin/auditorias/h28-2de-revision-funcional.md). Sin verificar: adaptación operativa, revisión independiente, despliegue y publicación H-11.

### Preintegración H28.2f (candidata, sin activar)

El preflight privado y el lote comparten el presupuesto por grupo de hosts y el rechazo de recursos duplicados; el adaptador comparte la sintaxis exacta de URL y el límite por grupo. No se emiten grants desde un plan bloqueado. Si el transporte no confirma la cancelación, la corrida permanece bloqueada y el lote conserva el valor vigente en lugar de devolver propuestas basadas en datos parciales, incluidas las de sedes anteriores. La señal de interrupción contiene solo un código cerrado. Sin verificar: revisión independiente, puente a operación real y frontera de publicación H-11. Ver [informe H28.2f](admin/auditorias/h28-2f-preintegracion.md).

### Aceleración H28.3–H31 (candidata, sin activar)

Sin cambios en controles de Cloudflare, cabeceras, panel de administración ni endpoints públicos. Cambios solo en código de investigación local (`scripts/clinics/`) y pruebas: el retiro de valores bloquea más notaciones (solo bloquea, nunca propone); el informe sintético añade `runStatus`, `linkWarnings` y cobertura consolidada con códigos y enteros fijos; el ensayo de 112 sedes usa el transporte revisado con dependencias inyectadas y sin red; el expediente privado y el puente editorial son módulos simulados que ningún archivo de runtime, build ni CI importa (comprobado por prueba de grafo), con marcadores privados ausentes de bytes proyectados, objetos Git simulados, texto de PR, auditoría y salidas públicas. El escritor legacy sigue retirado e inerte. **H-11 sigue abierta**; #46, #45 y #57 sin implementar. Sin verificar: revisión independiente, CI del SHA final, E2E con configuración de CI, integración D1+Git, gate de publicación y ejecutor aislado. Ver [relevo](admin/auditorias/relevo-aceleracion-codex.md) y el [inventario de puertas H-11](admin/auditorias/h31-preparacion-frontera-privada.md).

### Auditoría posterior a H28.3–H31 (implementador, 2026-12-05; no es independiente)

Hallazgos que afectan a lo que este registro presenta como aplicado (detalle y verificación en [auditoria-posterior-aceleracion.md](admin/auditorias/auditoria-posterior-aceleracion.md)); ningún control se cambió en esta rama:

- **Panel de avisos (P1, reproducido):** un aviso con mensaje o `schedule` pero sin cierre se guarda con `is_temporarily_closed=1` y sin caducidad (`src/lib/admin/api.ts`, línea de `active`). Los endpoints públicos lo publican como cierre temporal. Pendiente de corrección en rama aparte.
- **Identidad del panel (P2, reproducido):** `auth.ts` acepta como respaldo la cabecera `Cf-Access-Authenticated-User-Email` cuando el JWT no trae `email`. Hoy exige un JWT válido de la AUD; es latente.
- **Idempotencia del panel (P2, estático):** una reserva en estado 102 no caduca.
- **`/api/report-incorrect` (P2/P3):** el manejador POST no tiene pruebas; la prueba de «no seguir redirecciones» de Turnstile no detecta la mutación `redirect: "follow"`; el `catch` final devuelve `err.message`; hay un correo personal como destinatario por defecto y el cuerpo con el contacto se registra si falta el binding de correo.
- **§5 de este registro:** `Access-Control-Allow-Methods` solo está en el bloque `/*` de `public/_headers` (activos), no en las respuestas del Worker; y `run_worker_first` también incluye `/` y `/api/clinic-overrides`.
- **Sin verificar:** nada de lo anterior se probó en producción.


### H32 · Consolidación de controles simulados del motor (2026-12-05)

La rama candidata amplía las comprobaciones de CI y liga las decisiones del expediente simulado a su sede, snapshot y procedencia. La exportación exige el rol de editor de fixture. Su almacenamiento y sus roles pertenecen a la simulación. H-11 sigue abierta. Alcance y evidencia en el [informe H32](admin/auditorias/h32-consolidacion-aceleracion.md).

### H34 · Corrección de H33 y reconciliación con `main` (2026-12-06)

Rama `fix/h34-consolidacion-h33` (sin fusionar ni desplegar). Detalle y evidencia en el [informe H34](admin/auditorias/h34-consolidacion-h33.md).

- **Integración con `main` (merge 2359dd1):** se conservan las correcciones públicas de #64 (`reservation.ts`, identidad solo por JWT, límites de `report-incorrect`, `redirect: "manual"` y tiempo máximo en Turnstile). El escritor legacy sigue cerrado: `proposal()` y `retryOperation()` responden 410 `LEGACY_PROPOSALS_RETIRED` sin leer el cuerpo ni tocar D1/GitHub (prueba estática en `admin-reservation-keys.test.ts`).
- **Cron:** `main` aún define `[triggers] crons = ["* * * * *"]` y `scheduled()`, que solo llamaba al ejecutor legacy de propuestas (`clinic_proposals` y GitHub). En el candidato no existen ni el cron ni `scheduled`; ninguna función legítima depende de ellos (`/api/cron-check-links` es una ruta HTTP retirada con 410, no un cron). Al fusionar esta rama, `main` perdería ese cron.
- **Motor (código local de investigación, no runtime):** la línea base del expediente se verifica contra los bytes del snapshot; la evidencia negativa posterior invalida aprobaciones; las operaciones rechazadas no mueven el reloj; el manifiesto de congelación v3 separa dominios, compromete el pool y re-deriva la selección; filtro semántico de enlaces por campo; abstención ante señales secundarias compartidas entre sedes; revisiones de horario ligadas a su base.
- **Sin verificar:** la entropía de la semilla de congelación (se declara `caller_supplied_unverified` y `entropy: not_demonstrated`), una clave HMAC real y su custodia, el almacenamiento y los roles reales del expediente (siguen simulados), la autoridad de publicación H-11, D1 remota y producción. El filtro semántico de enlaces es una lista de denegación: no sustituye la revisión humana. **H-11 sigue abierta.**

### H36 · F4.0, preparación del dominio para persistencia privada (2026-12-07)

Rama `feat/f4-0-dossier-domain` (espejo `claude/f4-0-dossier-domain-6yvauv`), desde la cabeza integrada de #65 (`3408fe2`). Sin fusionar ni desplegar; sin cambios en `src/`, `public/`, `wrangler.toml`, Cloudflare, D1 remota ni producción. Detalle en el [informe H36](admin/auditorias/h36-f4-0-dominio.md) y la [matriz de correcciones](admin/auditorias/h36-matriz-correcciones.md).

- **Hallazgos H35 registrados y corregidos en simulación:** H35-01 (P1, pool no ligado al catálogo → congelación v4 con `catalogCommitment`, exclusiones autorizadas y deriva explícita que nunca es `ok`); H35-02 (P2, vencimiento irreversible desde una operación rechazada → reloj aceptado y atestiguado, rechazos sin efectos); H35-03 (P2, truncado de valores retirados → sin truncado, `complete:false` cubre el campo, reserva de hallazgos y saturación bloqueante); H35-04 (P3, restauración legacy sin integridad → sin ruta legacy, HMAC en reposo y en la exportación, retroceso solo con referencia externa); H35-05 (P3, Google Maps regional y `g.page` → familia Google estructural; sigue siendo **lista de denegación**, no prueba semántica).
- **Defectos hallados por la campaña de mutación H36 y corregidos:**
  - una corrida sin espacio se rechazaba entera y descartaba su hallazgo negativo; ahora se omiten candidatos y nunca hallazgos (`skippedCapacity`);
  - una corrida sin línea base no consultaba el registro; ahora falla cerrado (`baseline_unverified`).

  Campaña final: 120 mutantes, 118 muertos, 2 equivalentes y 0 supervivientes. CI 47760980532 en verde.
- **H33-04:** reclasificado de «parcialmente cerrado (H35-01)» a «cerrado en simulación para pool↔catálogo», con los límites externos de la semilla y la clave abiertos (ver «Sin verificar»).
- **Control nuevo (CI):** `npm run check:engine-boundary` (grafo transitivo de importaciones desde `src/**` y `astro.config.*`, falla cerrado ante importaciones no literales o sin resolver) y `npm run check:engine-bundle` (marcadores del motor en `dist/`). 15 controles negativos en `tests/unit/h36-frontera-motor.test.ts`.
- **Arquitectura:** [ADR-F4-001](admin/f4/adr-f4-001-nucleo-puro-y-puertos.md), [contrato asíncrono](admin/f4/contrato-dossier-store.md), [especificación del adaptador D1 para H37](admin/f4/especificacion-adaptador-d1-h37.md) (no implementado).
- **Invariantes conservadas:** `authorization: 'not_granted'`, escritor legacy retirado (410), sin `[triggers]` ni `scheduled`. **H-11 sigue abierta.**

### H37 · F4.1, persistencia privada del expediente sobre D1 local (2026-12-07)

Rama `feat/f4-1-dossier-d1` (espejo `claude/dossier-d1-persistence-bc778z`), desde `f4f3740` (H36). Sin fusionar ni desplegar. Sin cambios en `src/`, `public/`, `astro.config.mjs`, `wrangler.toml`, Cloudflare, D1 remota ni producción. Detalle en el [informe H37](admin/auditorias/h37-f4-1-d1.md), la [matriz de paridad](admin/auditorias/h37-matriz-paridad.md) y el [ADR-F4-002](admin/f4/adr-f4-002-persistencia-d1.md).

- **Adaptador D1 local** (`scripts/clinics/dossier/d1.ts`):
  - una confirmación es **un** `db.batch` que contiene la guarda de versión, la guarda del registro, las guardas de revisión por fila, las escrituras, la cabecera, el registro de confirmaciones y la auditoría;
  - una guarda que falla aborta el lote (inserción de `NULL` en `dossier_cas_guard`);
  - la cabecera se actualiza solo si `version` coincide, y el lote exige `changes === 1`.
- **Migración privada:** `scripts/clinics/dossier/migrations/0009_private_dossier.sql`, fuera de `migrations/`. Solo la aplican las pruebas sobre Miniflare. `wrangler.toml` no gana binding, `migrations_dir` ni cron (prueba en `h37-f4-1-d1.test.ts`).
- **Controles nuevos del expediente** (en el servicio único; valen para el almacén simulado y para D1):
  - **integridad estructural:** la cabecera sella el manifiesto `dossierId → {revision, seal}`. Se detectan el borrado, el intercambio, la fila anterior auténtica y la restauración parcial (`integrity_failure`);
  - **testigo de retroceso** (`RollbackWitness`, simulado): `rollback_detected` si la cabecera retrocede respecto de la última observada;
  - **registro persistente** de protecciones y retiros. Los retiros se guardan como **marcas hasheadas**, nunca en claro, y los de 0003 se leen por `href`/`host`;
  - **carreras con el registro:** la confirmación lleva una guarda de su revisión, de modo que un retiro concurrente nunca deja viva una aprobación;
  - **auditoría atómica:** la auditoría de una operación aceptada viaja en el mismo lote. Si la auditoría de un rechazo falla, la respuesta es `audit_unavailable`;
  - **taxonomía de fallos:** `storage_unavailable`, `storage_constraint`, `integrity_failure` y `commit_outcome_unknown`. Un resultado incierto se resuelve releyendo el registro de confirmaciones y nunca se informa como éxito ni como rechazo;
  - **reloj de servidor:** `serverClock` / `d1DatabaseClock` ignoran el `now` del llamador.
- **Campaña de mutación H37:** 171 mutantes (los 120 de H36 más 51 de guardas nuevas, D1 incluidas), 167 muertos, 4 equivalentes (B08, K02, D02, D15) y **0 supervivientes**. El único superviviente intermedio (V03: la comprobación del `dossierId` de la fila quedaba tapada por el manifiesto) se cerró con una prueba de defensa en profundidad. CI #222 (47876251797) en verde sobre `a9c8890`, incluida la paridad sobre D1/Miniflare.
- **Paridad:** 100 pruebas (H31–H36, regresiones H35 y H37) pasan con las mismas aserciones en los dos almacenes. CI ejecuta `npm run test:dossier:d1`.
- **Invariantes conservadas:** `authorization: 'not_granted'`, escritor legacy retirado (410), sin `[triggers]` ni `scheduled`. **H-11 sigue abierta.**
- **Sin verificar:** ver la lista general («H37»).

### H38 · F4.2, Git y D1 de fixtures (2026-12-07)

El adaptador opera sobre repositorios bare temporales y el protocolo usa Miniflare local. La transacción de refs comprueba la base y crea un testigo con la rama de prueba. El diario verifica versiones del expediente y registro, usa generaciones de lease y retira confirmaciones contradictorias por CAS. Una revocación tras la última guarda D1 puede coincidir con una escritura Git efectiva. La prueba conserva esa evidencia y deja el expediente sin un resultado utilizable de H38. La inspección nativa cubre objetos referenciados y sueltos. `authorization: 'not_granted'`. **H-11 sigue abierta.** [ADR-F4-003](admin/f4/adr-f4-003-reconciliacion-git-d1.md)

**Sin verificar.** Despliegues, D1 remota, autoridad de publicación, autenticación de escritores, control de un tercero sobre el directorio o la base, y durabilidad frente a pérdida de energía. [Informe H38](admin/auditorias/h38-f4-2-git-reconciliation.md)

### H42.1 · Correctivo del coordinador Git (2026-12-10, fixture local)

Corrige lo que H41 refutó de §H40. Controles, **solo en fixture**:

- **Un envío por fixture.** El derecho se consume en el testigo y además en un archivo creado en modo exclusivo dentro de la fixture Git. Sin base ni testigo, otro UUID no reserva, no escribe objetos y no envía.
- **Observación con propietario.** Tras el envío, toda observación ocurre en una fase que abre y cierra el mismo intento. Si se vio evidencia adversa y no pudo registrarse, la fase queda abierta y nada vuelve a confirmar. Coste aceptado: un proceso que muere observando deja su fixture en cuarentena permanente.
- **`.raw()`** se rechaza en la base de continuidad.

`authorization: 'not_granted'`. **H-11 sigue abierta.** Pendiente de H42.2. [Informe H42.1](admin/auditorias/h42/informe-h42-1.md) · [ADR-F4-004 §13](admin/f4/adr-f4-004-continuidad-integral.md)

### H40 · Continuidad integral F4 (2026-12-07, fixture local)

> Dos garantías de este apartado (envío único con UUID nuevo y cuarentena sin marca) fueron refutadas por H41. Ver §H42.1.

Rama local `fix/h40-f4-continuidad-invariantes`, sin push ni despliegue. Controles nuevos, **solo en fixture**: el expediente, el registro de protecciones y retiros, los retiros 0003 y el diario Git forman una unidad de continuidad con identidad y secuencia; cada escritura y lectura cubierta se compara con un testigo externo (en memoria); el respaldo operativo es un sobre integral que se rechaza si es antiguo, ajeno, parcial o documental; una restauración documental nunca produce proyección utilizable; el derecho a enviar la ref de un fixture se consume una sola vez y no vuelve con una restauración, un reinicio ni un UUID nuevo; la evidencia negativa Git es pegajosa. La aprobación de un sustituto invalida de forma permanente la aprobación sustituida; el registro propio es un reemplazo serializable con CAS e id de transición; D15 se comprueba sobre la UPDATE de la cabecera. `authorization: 'not_granted'`. **H-11 sigue abierta.** [ADR-F4-004 §11](admin/f4/adr-f4-004-continuidad-integral.md) · [Informe H40](admin/auditorias/h40/implementacion-h40.md)

**H40.1 (2026-12-08).** Rama publicada (solo esa rama) y añadida a la CI oficial. En Linux pasan, en verde:
- unitarias completas;
- paridad D1 sin omisiones;
- admin;
- e2e con AR3;
- aceptación sintética;
- ensayo integral;
- los cuatro controles de frontera.

La campaña de mutación sobre los controles H40 da 258 muertos, 11 equivalentes justificados y 0 supervivientes, y D15 queda cubierto. Las pruebas nuevas K01–K03 aíslan cada barrera de defensa en profundidad: guarda de secuencia, paso único, identidad, reexportación, derecho de envío y evidencia negativa. Los riesgos residuales explícitos, como los eventos de revisión 0003 y `dossier_audit` fuera del sobre integral, o el historial completo sin retención, están en [riesgos-residuales.md](admin/auditorias/h40/riesgos-residuales.md). [ADR-F4-004 §12](admin/f4/adr-f4-004-continuidad-integral.md)

**Sin verificar.** Ver la lista general («H40»).
- Testigo real.
- D1 remota.
- Durabilidad.
- Autenticación de escritores y de quien llama al testigo.
- Configuración de Workers Builds: la confirmó el responsable por la API de Cloudflare; no se observó en esta tarea.
