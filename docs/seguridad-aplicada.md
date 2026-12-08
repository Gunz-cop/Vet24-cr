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

Ordenados por valor frente a esfuerzo. Al resolver uno, se mueve a la tabla que corresponda con su fecha.

0. ~~Turnstile: exigir `hostname` y poner tiempo máximo a `siteverify`~~ **Implementado el 2026-11-30, auditada, desplegada y verificada (2026-11-30)** (ver §5). Queda aplicar la misma corrección en linkzip.uk si procede.
1. Confirmar que DNSSEC pasó a `active` y anotar la fecha.
2. ~~Crear el secreto `REPORT_IP_SALT`~~ **Hecho el 2026-11-29.** Queda comprobar su efecto con el próximo reporte real: el `ip_hash` guardado debe medir 64 hex y no coincidir con el HMAC calculado con la sal de reserva pública. Al crearlo cambiaron los hashes: el límite de 15 minutos se reinició una vez, sin otro efecto.
3. Definir una CSP. Hay que contar con los scripts en línea de Astro y con Ezoic, si se usa. Probar antes en `Content-Security-Policy-Report-Only`. Va en las dos vías (§3).
4. ~~Turnstile en `/api/report-incorrect`~~ **Implementado el 2026-11-30** (ver §5): el dueño creó el widget y el secreto `TURNSTILE_SECRET_KEY` el 2026-11-29. Auditado y desplegado el 2026-11-30 y de despliegue; tras desplegar, probar un reporte real desde una ficha.
5. **Encender el panel (decisión del dueño):** la aplicación de Access ya existe (ver §4). Falta poner en el Worker `ACCESS_TEAM_DOMAIN` (`long-base-d235.cloudflareaccess.com`), `ACCESS_AUD` (la AUD de esa aplicación), `ADMIN_SUBJECTS` (el identificador del administrador) y `ADMIN_ENABLED=true`, añadir `vet24cr.com/admin` a los destinos de Access, y probar el flujo completo. Ese camino de verificación del JWT está implementado y probado con pruebas unitarias, pero nunca se ejercitó con Access real. El orden, los requisitos previos (migraciones, validación de D1 real, destinos de Access, ventana de quietud) y el interruptor de apagado están en [dictamen-predespliegue.md](admin/auditorias/dictamen-predespliegue.md) (§2.4 y §6).
6. Decidir si se desactivan `workers_dev` y `preview_urls` en `wrangler.toml` (no se tocó; ver §2 y «Sin verificar»).
7. Añadir Dependabot y un paso de revisión de dependencias al CI.
8. Reglas personalizadas en la zona (límite de peticiones sobre `/api/*`). Hoy no hay ninguna.
9. Auditar y desplegar lo marcado «auditada y aprobada (2026-11-29)» (§3 y §5) y comprobar con `curl -I` en producción, tanto en una página dinámica (`/clinica/...`) como en un asset estático.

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
- ~~Si existe una URL `vet24-cr.<cuenta>.workers.dev` activa (y si las vistas previas están activas).~~ **Comprobado el 2026-12-08 (solo lectura, API):** ambas están **activas** (`enabled: true`, `previews_enabled: true`). Sigue pendiente la decisión del dueño (§7.6); no se cambió.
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
- La tarea programada (`crons = ["* * * * *"]` en `wrangler.toml`): su código no se revisó.
- Protección de la rama `main` y accesos al repositorio en GitHub.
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
| 2026-11-30 | Anotado el pendiente de exigir `hostname` en la verificación de Turnstile y de añadir tiempo máximo a `siteverify` (prioridad baja). |
| 2026-11-30 | **Turnstile: `hostname` obligatorio y tiempo máximo de 5 s en `siteverify`** (rama `seguridad/vet24-turnstile-hostname`, `src/lib/turnstile.ts`): sin `hostname` de tipo cadena que coincida → `rejected`; `AbortSignal.timeout(5000)`, y el agotamiento cae en `unavailable`. Pruebas nuevas en `tests/unit/turnstile.test.ts`; dos pruebas existentes pasaron a incluir `hostname: "vet24cr.com"` en la respuesta simulada. **Pendiente de auditoría y sin desplegar.** |
| 2026-11-30 | `seguridad/vet24-turnstile-hostname` auditada de forma independiente (145 pruebas, 16 casos propios de hostname y corte del temporizador a los 5017 ms) e integrada a `main`; verificada en producción sin escribir datos (400 `CAPTCHA`, nunca 503; reportes siguen en 13). |
| 2026-12-05 | **Correcciones de la auditoría posterior** (rama `fix/public-runtime-audit-priority`, sin desplegar; detalle en [correcciones-prioritarias-runtime.md](admin/auditorias/correcciones-prioritarias-runtime.md)): la identidad del panel sale solo del JWT firmado (se elimina el respaldo de `Cf-Access-Authenticated-User-Email`); una reserva de idempotencia 102 de más de 120 s se puede retomar, y quien la retoma pasa a ser su único dueño: la reserva lleva un token privado, la toma lo reemplaza atómicamente y toda escritura de la operación y su estado final comprueban el token en la misma sentencia (un original lento ya no compite con el reintento); una reserva solo finaliza con éxito si su propia mutación ocurrió (reclamo atómico con la precondición de la entidad; dos claves sobre la misma entidad ya no producen un éxito falso) y el replay precede a la consulta de estado mutable; `/api/report-incorrect` lee el cuerpo con tope de 20 000 bytes (413), devuelve un código fijo en los 500, no registra el cuerpo si falta el binding de correo y limpia CR/LF del asunto; `siteverify` usa `redirect: "manual"`. Sin cambios en Cloudflare, en la autenticación ni en la configuración remota. **Pendiente de revisión y de despliegue.** |

| 2026-12-06 | **Dictamen predespliegue** (detalle en [dictamen-predespliegue.md](admin/auditorias/dictamen-predespliegue.md); sin cambios en Cloudflare, producción ni D1 remota; solo lectura): la aplicación de Access «Vet24 administración por rutas» sigue con los destinos `vet24cr.com/admin/*` y `vet24cr.com/api/admin/*` (faltan `/admin` y `/api/admin` sin barra); el Worker sigue con el panel apagado, sin `GITHUB_*` ni `ADMIN_BASE_COMMIT`; la D1 de producción tiene 3 tablas (`clinic_overrides`, `reports`, `search_analytics`) y ninguna de administración. Veredicto: **GO condicionado** para desplegar la rama con el panel apagado, **NO-GO** para encender el panel hasta cerrar los seis requisitos del dictamen. Comprobado con Miniflare que repetir una solicitud idéntica de `proposal()` tras cambiar el catálogo da 202 (repetición servida) si el cliente envía la ficha completa, y 409 `IDEMPOTENCY_CONFLICT` si cambia un campo no enviado o el serializador de horarios; no se crea ninguna operación nueva. |

| 2026-12-08 | **LAB-03.5**: inventario remoto del laboratorio y captura de producción en solo lectura; `workers.dev` y vistas previas de `vet24-cr` comprobados como activos (sin cambios). Sin cambios en Cloudflare. |
| 2026-12-08 | **Auditoría del laboratorio en vivo** (LAB-04.2/04.3, solo lectura). `laboratorio.vet24cr.com` está conectado a `vet24-cr-laboratorio` (versión `55c1b0a1`, deployment `20b6d349`, código = SHA `2c9d0bf`). Access protege todo el hostname: 35 rutas y métodos anónimos → redirección a Access; las cabeceras falsificadas no pasan. Una sola IdP («Cloudflare») y MFA desactivado por decisión del dueño. Bindings: solo `ASSETS`, la D1 `4b8a14c1…` y el KV `385b0e70…` del lab; sin secretos ni cron; `workers.dev` y vistas previas apagados (1042). Reversión disponible en `e4fca367`. Producción sin cambios (`15d7b693`). Sin cambios en Cloudflare. |
| 2026-12-08 | **LAB-04.5 · consolidación del laboratorio** (rama `fix/lab-04-5-consolidacion`, **sin desplegar**, sin cambios en Cloudflare). Solo afecta al build experimental: franja de entorno con SHA, `[LAB]`, favicon y `theme-color` propios; enlaces, canonical y metadatos al origen del lab; fuentes y Leaflet alojados en el lab; clave de IndexNow retirada; respuestas informativas 400/404/405 solo tras Access (403 sin cuerpo sin sesión); correcciones de contraste; manifiesto que rechaza enlaces, archivos especiales y rutas inseguras; entorno de build cerrado (Astro incrustaba variables del sistema como `_`). El cliente del build de producción es idéntico byte a byte al de `main`. |

## LAB-02 · Controles del laboratorio

Verificados en la rama local `feat/lab-vet24cr`. Configuración y build independientes, D1/KV de emulación, rutas de escritura cerradas, alias deshabilitados en Wrangler y cabecera de no indexación en las respuestas del Worker. El diseño remoto usa Access y una audiencia propia en la cuenta compartida. Ver [inventario, procedimientos y límites del aislamiento](laboratorio/README.md).

La preparación del despliegue exige `lab_deployment_authorization: granted` en inventario revisado y compara D1, KV y audiencias experimentales con los bindings efectivos de producción. En esta entrega ambos permisos están denegados.

**LAB-03.5 (2026-12-08, solo lectura):** aprovisionados y cotejados el Worker de arranque `vet24-cr-laboratorio` (versión `e4fca367-a743-4cea-9d61-77da45380226`, sin bindings, cron ni alias), la D1 `vet24_db_laboratorio` (dos migraciones, una fila sintética), el KV `vet24_sessions_laboratorio` y la aplicación de Access `Vet24CR Laboratorio` con una única política de denegación total. Sus IDs y su audiencia no coinciden con los de producción (versión activa `15d7b693-a3fd-48ee-9f4d-99174dd7525c`). Producción conserva su cron, `EMAIL` e `IMAGES`; el laboratorio no tiene ninguno. Detalle en [captura-produccion-2026-12-08.md](laboratorio/captura-produccion-2026-12-08.md). El guard acepta ahora un inventario remoto preparado sin autorización, pero el build remoto sigue exigiendo `granted`.

**Sin verificar en remoto (a fecha de LAB-03.5, superado por lo siguiente):** política Allow de Access (no existía), roles efectivos del token de publicación, hostname y DNS (libres, sin asociar), JWKS del emisor desde el Worker, artefacto remoto (no compilado) y recuperación.

**LAB-04 (2026-12-08, leído en remoto por la auditoría LAB-04.2/04.3):**

| Control del laboratorio | Estado | Cómo se comprobó |
| --- | --- | --- |
| Despliegue | Versión `55c1b0a1-5f46-41ea-afdc-d585fd2cdf48`, deployment `20b6d349-6d8b-473e-ad17-7cd4012ec583`, código equivalente al SHA `2c9d0bf` | API (lectura) y comparación normalizada del código |
| Dominio | `laboratorio.vet24cr.com` → `vet24-cr-laboratorio`; sin rutas de zona | API (lectura) |
| Access | Todo el hostname detrás de Access; anónimo → redirección al inicio de sesión en 35 casos; JWT y cabeceras falsificadas rechazados; una IdP | Peticiones reales sin sesión |
| MFA adicional | **Desactivado por decisión explícita del dueño.** Riesgo aceptado mientras el lab sirva el catálogo público y datos sintéticos; revisar antes de invitar a otra persona | IdP leída por API; decisión declarada |
| Identidades admitidas | Dos identidades del dueño | Declarado; la API negó leer las políticas |
| Alias | `workers.dev` y vistas previas del lab apagados (error 1042) | Peticiones reales |
| Bindings | Solo `ASSETS`, D1 y KV del lab; sin secretos, cron, `EMAIL` ni `IMAGES` | API (lectura) |
| Reversión | Versión cerrada `e4fca367` disponible, no ejecutada | API (lectura) |
| Producción | Sin cambios: deployment `d7a83384…`, versión `15d7b693…`, cron `* * * * *` | API (lectura) |

**LAB-04.5 (2026-12-08, local y CI; no desplegado):** controles nuevos del artefacto experimental, comprobados en Miniflare, Playwright (Chromium escritorio y Pixel 7; WebKit en CI) y pruebas unitarias. Ver [README del laboratorio](laboratorio/README.md#identidad-visual-y-aislamiento-lab-045). Hasta que el dueño apruebe y active una versión nueva, **nada de esto está en `laboratorio.vet24cr.com`**.

**Sin verificar (laboratorio):**

- La vista autenticada real (cabeceras con sesión, catálogo, D1 sintética remota y bloqueos tras Access): pendiente del script del dueño.
- Las políticas de Access, incluidas las dos identidades admitidas: la API respondió 403.
- El comportamiento de la versión de reversión `e4fca367` (403 a todo según el diseño): no se leyó su código.
- El contenido de la D1 y del KV remotos del lab (el token disponible no tenía permiso).
- La redirección `http://` → `https://` del hostname del lab.
- Safari real en iOS: las pruebas usan WebKit en Linux como aproximación.
- Ninguno de los controles de LAB-04.5 en remoto (no desplegados).

**Pendiente (laboratorio):**

- **Revocar el token temporal** «Cloudflare Editor lab Worker (temporal, LAB-03.5.2)» (caduca el 2027-01-08). La subida inicial se hizo con él y tiene lectura de todos los Workers de la cuenta, producción incluida: **desviación de mínimo privilegio** respecto del diseño (Editor individual). Quitarlo también de los secretos del entorno de agentes donde esté guardado. Su alcance de escritura no se probó.
- Si se necesita otro despliegue: token nuevo, de horas, con «Workers Scripts: Edit» solo sobre `vet24-cr-laboratorio`, y aprobación explícita del SHA y del manifiesto. `lab_deployment_authorization: granted` en el inventario **no** autoriza despliegues futuros.
- Promover a producción, en una tarea propia, las correcciones de contraste que hoy solo aplica el lab.
- **Producción (preexistente, fuera de LAB-04.5):** Astro incrusta en el bundle de servidor las variables de entorno de la máquina de build cuyo nombre aparece como subcadena en un módulo que usa `import.meta.env` sin punto (comprobado en el build local de producción con `{ _: "/usr/bin/env" }`; en GitHub Actions apareció `{ CI: "true" }` en el build del lab, y en el de producción no se comprobó). Hoy los valores son inocuos, pero conviene compilar producción con un entorno limitado, como ya hace el lab (`buildEnv` en `scripts/laboratorio/artifact.mjs`).

`authorization: not_granted`. `lab_deployment_authorization: granted` (solo LAB-04). H-11 abierta.

**LAB-04.7:** entorno reducido, inspección estructural, diagnósticos con códigos y simulación del consumo aprobado. Ver [procedimiento](laboratorio/lab-04-7.md). H-11 abierta.
