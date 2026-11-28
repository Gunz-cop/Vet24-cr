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
| HSTS | **No se envía** ni desde la zona ni desde el repo (ver §7) | Comunicaciones |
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
| URL `workers.dev` y vistas previas | `wrangler.toml` no los desactiva | **Pendiente** (ver §7) |

## 3. Cabeceras de seguridad

`public/_headers` solo define CORS, tipos de contenido y `Link` de descubrimiento. **No hay ninguna cabecera de seguridad** en el repo; lo que llega al navegador es lo que añade Cloudflare por defecto (comprobado con `curl -I` el 2026-11-28: ninguna de las de abajo).

| Cabecera | Estado |
| --- | --- |
| `Strict-Transport-Security` | No definida |
| `X-Content-Type-Options` | No definida |
| `X-Frame-Options` / `frame-ancestors` | No definida |
| `Content-Security-Policy` | No definida |
| `Referrer-Policy` | No definida |
| `Permissions-Policy` | No definida |
| Respuestas del panel de administración | `Cache-Control: private, no-store` y `X-Robots-Tag: noindex, nofollow` (`protectResponse`) |

## 4. Panel de administración (`/admin`, `/api/admin`)

Controles confirmados en `src/lib/admin/auth.ts` y `src/middleware.ts`.

| Control | Estado |
| --- | --- |
| **Apagado por defecto:** `ADMIN_ENABLED="false"` y `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` y `ADMIN_SUBJECTS` vacíos. Con eso, el panel responde 503 | Aplicado |
| Cuando se encienda: verifica el JWT de Cloudflare Access con `jose` (RS256, emisor, audiencia y `exp`/`nbf`/`sub` obligatorios) con JWKS remoto en caché | Implementado, sin probar en producción |
| Lista de sujetos autorizados (`ADMIN_SUBJECTS`) | Implementado |
| Solo responde en los orígenes de `ADMIN_ORIGIN`; si no, 403 | Aplicado |
| Mutaciones exigen `Origin` válido, cabecera `X-Vet24-Admin: 1` y `Sec-Fetch-Site: same-origin` | Aplicado |
| Cuerpo de las mutaciones con límite de tamaño | Aplicado |
| Identificador de petición (`X-Request-Id`) en las respuestas de error | Aplicado |

## 5. Endpoints públicos

| Endpoint | Control |
| --- | --- |
| `/api/report-incorrect` (POST) | Valida tipos y longitudes (clínica 200, motivo 120, descripción 5000, contacto 320); límite de 3 reportes por IP cada 15 minutos (consulta a D1 con parámetros); la IP se guarda como hash SHA-256 **sin sal** |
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

## 7. Pendientes

Ordenados por valor frente a esfuerzo. Al resolver uno, se mueve a la tabla que corresponda con su fecha.

1. Confirmar que DNSSEC pasó a `active` y anotar la fecha.
2. **Añadir cabeceras de seguridad** (HSTS, `nosniff`, `frame-ancestors`, `Referrer-Policy`, `Permissions-Policy`) en `public/_headers`. Es el hueco más grande de este sitio y no toca la lógica.
3. Definir una CSP. Hay que contar con los scripts en línea de Astro y con Ezoic, si se usa.
4. Proteger `/api/report-incorrect`: comprobar `Origin`, añadir Turnstile y usar sal en el hash de la IP. Hoy cualquiera puede publicar reportes desde otro sitio y el hash sin sal se puede invertir por fuerza bruta.
5. Cuando se encienda el panel: crear la aplicación en Cloudflare Access, rellenar las cuatro variables y probar el flujo completo. Hoy ese camino está implementado, pero nunca se ejercitó con Access real.
6. Decidir si se desactivan `workers_dev` y `preview_urls`.
7. Añadir Dependabot y un paso de revisión de dependencias al CI.
8. Una prueba que vigile las cabeceras de seguridad.
9. Reglas personalizadas en la zona (límite de peticiones sobre `/api/*`). Hoy no hay ninguna.

## XML y XXE (revisado 2026-11-28)

**Conclusión: no hay superficie de XXE.** Los endpoints del Worker son de solo lectura o reciben JSON (`/api/report-incorrect`, panel de administración). No hay parsers de XML en el código ni en las dependencias.

| Dónde | Qué hace | Riesgo |
| --- | --- | --- |
| `scripts/verification/inspect-inline.mjs` | Script de verificación que usa `DOMParser` dentro de un navegador de pruebas sobre HTML propio | Ninguno |

**Cloudflare:** no hay un ajuste gratuito que configure parsers de XML. XXE se evita en el parser. En este repo no hace falta una regla de zona, porque ningún endpoint acepta XML.

## Sin verificar

No se comprobó en esta revisión; no se debe dar por aplicado ni por ausente:

- Aplicaciones y políticas de Cloudflare Access (el token no mostró ese permiso).
- Reglas del WAF a nivel de cuenta y ajustes de Bot Fight Mode.
- Qué headers añade Ezoic, si se usa (hay un registro de verificación en el DNS).
- Si existe una URL `vet24-cr.<cuenta>.workers.dev` activa.
- Rutas de `src/lib/admin/` más allá de `auth.ts`: autorización por operación, validación de propuestas y escritura en D1.
- La tarea programada (`crons = ["* * * * *"]` en `wrangler.toml`): su código no se revisó.
- Protección de la rama `main` y accesos al repositorio en GitHub.
- Escaneo completo (ASVS por requisito, pruebas de intrusión o análisis de dependencias). Está por decidir si se hace.

## Historial

| Fecha | Cambio |
| --- | --- |
| 2026-11-28 | Primera versión. SSL a strict, TLS mínimo 1.2, HTTPS forzado y DNSSEC activado (pendiente de confirmar). |
| 2026-11-28 | Añadida la revisión de XML y XXE. |
