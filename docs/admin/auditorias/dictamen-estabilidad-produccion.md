# Dictamen de estabilidad en producción (2026-12-06)

Despliegue de la PR #64: `main` = `c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4`, versión `15d7b693-a3fd-48ee-9f4d-99174dd7525c` al 100 % desde 2026-12-06 03:42:01Z. Complementa [dictamen-predespliegue.md](dictamen-predespliegue.md) (pruebas de humo H1–H11, §2.3). Todo lo ejecutado aquí fue de lectura: ninguna escritura de prueba, migración, cambio de configuración ni modificación de fichas. La PR #63 no se tocó y H-11 sigue abierta.

## 0. Dictamen

**ESTABLE. Sin fallo bloqueante; no se hizo rollback.** El despliegue A (código nuevo con el panel apagado) se comporta como se predijo en el dictamen predespliegue. **Encender el panel sigue en NO-GO** (requisitos de §6 del dictamen predespliegue, sin cambios).

La estabilidad se midió en una ventana corta (unos 4 minutos desde el despliegue). No demuestra estabilidad a las 24 horas: ver §5.

## 1. Estado desplegado (verificado de forma independiente)

| Dato | Evidencia |
| --- | --- |
| `main` = `c482c8d`, fusión de la PR #64 (padres `d48cef6` y `e1a51a1`), 2026-12-06 03:41:20Z | GitHub (REST) |
| El árbol de `main` es idéntico al de `e1a51a1` (diferencia de 0 líneas), el SHA que se auditó | `git diff e1a51a1 origin/main` |
| Versión activa `15d7b693…` al 100 %, anterior `81d8313d-f705-4e0a-abbb-f53b3b61869c` | API de despliegues |
| `ADMIN_ENABLED='false'`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` y `ADMIN_SUBJECTS` vacíos; secretos `REPORT_IP_SALT` y `TURNSTILE_SECRET_KEY`; sin `GITHUB_*` ni `ADMIN_BASE_COMMIT` | API de ajustes del Worker |
| D1: 3 tablas (`num_tables` = 3); no se aplicaron migraciones | metadatos de D1 |
| Access: aplicación «Vet24 administración por rutas» sin cambios (mismos dos destinos, política `allow`) | API de Access |
| CI #212 (`push` a `main`, `c482c8d`): **éxito**, `verify` de 03:41:28Z a 03:44:45Z; pasos `build:no-shorten`, `npm test`, `deploy:dry-run` y `test:e2e` en verde | GitHub (REST) |

## 2. Pruebas de humo H1–H11

| # | Prueba | Resultado | Estado |
| --- | --- | --- | --- |
| H1 | `GET /`, `/clinica/agrovet-don-bosco-quepos/`, `/clinica/agromedica-escazu/`, `/provincia/alajuela/`, `/zona/curridabat/` | 200 en las cinco; HSTS, `nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy` y `Permissions-Policy` presentes. También en `/robots.txt` y `/sitemap-index.xml` (assets estáticos, 200) | **Pasa** |
| H2 | Estado de apertura (turno partido, día omitido, emergencias declaradas, filtro «Abierto ahora», ficha igual que directorio) | `dashboard-open-state.spec.ts` ejecutado contra producción: **5/5**. Cuatro de esas pruebas fallan con el código anterior, así que también confirma que se sirve la versión nueva | **Pasa** (con matiz, §4.3) |
| H3 | `GET /admin` | 503 (`ADMIN_UNAVAILABLE`); `GET /api/admin` sin barra: 503 | **Pasa** |
| H4 | `GET /admin/`, `/admin/nueva`, `/api/admin/clinics/`, `/api/admin/operations/`; `HEAD /admin/` | 302 al inicio de sesión de Access | **Pasa** |
| H5 | `POST /api/admin/clinic-proposals/` sin credenciales y con `Cf-Access-Authenticated-User-Email` y `X-Vet24-Admin` falsificadas | 302 de Access en ambas | **Pasa** |
| H6 | `GET /api/status-override`; `POST` | `GET` 503 `LIVE_NOT_READY` (igual que antes del despliegue); `POST` 405 (el escritor heredado sigue apagado) | **Pasa** |
| H7 | `POST /api/report-incorrect/` con `Origin` ajeno y sin `Origin` | 403 `FORBIDDEN_ORIGIN` en ambos | **Pasa** |
| H8 | Mismo origen, cuerpo válido, sin token y con token falso | 400 `CAPTCHA` en ambos (nunca 503) | **Pasa** |
| H9 | Cuerpo de 25 000 bytes; cuerpo no JSON | 413 `PAYLOAD_TOO_LARGE`; 422 `INVALID_REPORT` | **Pasa** |
| H10 | `reports` sin cambios | 13 filas, `max_id` 13, último `created_at` 2026-11-26 02:18:27, **antes y después** de las pruebas H7–H9 | **Pasa** (sin línea base previa al despliegue, §3) |
| H11 | Registro durante 5 min sin `proposal_runner_failed` ni excepciones | **No se pudo ejecutar como estaba escrita** (§4.1). Sustituida por la analítica de invocaciones: 0 errores | **Parcial** |

## 3. H10 y la ausencia de línea base previa

No existe una medición del recuento de `reports` tomada **justo antes** del despliegue. Lo que hay:

- 13 reportes el 2026-11-30 (registro de seguridad y dictamen anterior).
- Una instantánea tomada a las 03:43:18Z, unos 77 s **después** del despliegue (03:42:01Z): 13 filas, último `created_at` = 2026-11-26.

Como el último reporte es del 26 de noviembre, **ningún reporte pudo escribirse entre el despliegue y la instantánea** (llevaría un `created_at` de 03:42 o posterior), y tampoco entre el 30 de noviembre y hoy. La evidencia permite afirmar que el despliegue no escribió en `reports`; no permite afirmar el recuento exacto del instante previo salvo por esa deducción. Se tomó una segunda lectura tras las pruebas H7–H9 (03:44:47Z) con el mismo resultado. Ambas lecturas fueron `SELECT` a la D1 remota.

## 4. Comprobaciones no realizadas o con límites

### 4.1 H11
`wrangler tail` crea una sesión de seguimiento en Cloudflare y requiere la autenticación de `wrangler`; no se ejecutó. En su lugar se leyó la analítica de invocaciones (API GraphQL, lectura):

- Corte limpio: la última invocación de `81d8313d` fue a las 03:41 (`fetch`) y desde las 03:42 todo es de `15d7b693`.
- 03:42–03:45: el cron `scheduled` tica cada minuto y termina en `success`; las solicitudes `fetch` (7 a las 03:43 y 29 a las 03:44, 36 en total) terminan en `success`; `errors` = 0 en todos los minutos.

Límite: un `success` de analítica no incluye las líneas de `console.error`. El ejecutor de propuestas atrapa sus errores y los registra sin lanzar, así que `proposal_runner_failed` no se vería como error. Que no se produzca se deduce del código (`runProposalRunner` devuelve `CONFIG_MISSING` antes de tocar D1 mientras falten `GITHUB_*`), no de haber leído el registro.

### 4.2 Despliegue automático desde `main`
Queda resuelto el riesgo R7 del dictamen predespliegue, por evidencia indirecta: la versión `15d7b693` se subió a las 03:42:00Z y se desplegó a las 03:42:01Z, **41 segundos después de la fusión** (03:41:20Z), con el mismo tipo de origen que las versiones de vista previa subidas por las ramas anteriores. No se leyó el registro de compilación. Consecuencia que conviene tener presente: **el despliegue no esperó a la CI**; la CI #212 terminó a las 03:44:45Z, 2 minutos y 44 segundos después de que la versión estuviera al 100 %. Hoy es inocuo porque la CI previa de la rama (#211) ya estaba en verde y el árbol era idéntico. Para cualquier cambio de configuración que encienda el panel (variables simples en `wrangler.toml`), significa que fusionar a `main` es encender, sin ventana intermedia.

### 4.3 Límites de H2
El navegador de las pruebas (Chromium, a través del proxy del entorno) se ejecutó con la comprobación de certificados desactivada **solo para esa prueba**, porque Chromium no confía en la CA del proxy; la validez del certificado de producción la verifican las demás pruebas con `curl`, que sí valida. El reloj es simulado en el navegador; el comportamiento con el reloj real no se comprobó.

### 4.4 No comprobado
- Camino exitoso de Turnstile con un widget real (requiere un reporte real y escribe datos): no se hizo, igual que en las verificaciones anteriores.
- Envío de correo del reporte: no se ejecutó (no se escribió ningún reporte).
- Interfaz de administración (panel apagado), validación real del JWT con Access, D1 real bajo carga de reservas: siguen como en el dictamen predespliegue.
- Comparación visual o de rendimiento con la versión anterior: no hay línea base visual. La CPU de `fetch` de la versión nueva (p50 18 ms, p99 122 ms) frente a la anterior (p50 2,6 ms, p99 95 ms) procede de muestras de 25 y 9 solicitudes con tráfico distinto (la nueva incluye las páginas dinámicas de las pruebas); **no es concluyente** y se anota para volver a medir.
- `cf-cache-status: HIT` con `cache-control: private, no-store` en `/zona/curridabat/`: se observó, no se dispone de una línea base anterior para saber si es nuevo.
- `POST /api/report-incorrect` sin barra final responde 308 (conocido y registrado antes; no se tocó).

## 5. Reversión

**No se ejecutó.** Está lista: la versión `81d8313d-f705-4e0a-abbb-f53b3b61869c` existe (creada 2026-11-30 02:39:45Z) y tiene `ADMIN_ENABLED='false'`. Comando para el propietario: `wrangler rollback 81d8313d-f705-4e0a-abbb-f53b3b61869c`, y después repetir H1–H9. Como `main` despliega solo (§4.2), una reversión por sí sola **no se sostiene**: el siguiente push a `main` volvería a desplegar el código nuevo, así que antes habría que pausar las compilaciones automáticas o revertir el commit de fusión. No hay esquema ni datos que revertir (no se aplicaron migraciones).

## 6. Riesgos residuales tras el despliegue

| # | Riesgo | Estado |
| --- | --- | --- |
| R1–R6, R9–R11 | Sin cambios respecto de [dictamen-predespliegue.md](dictamen-predespliegue.md) §5 | abiertos, afectan solo a encender el panel |
| R7 | Despliegue automático desde `main` | **Resuelto como hallazgo**: ocurre, sin esperar a la CI (§4.2) |
| R8 | `workers.dev` y vistas previas activas y con el enlace a la D1 de producción | abierto; cada rama que se sube crea una versión de vista previa (las versiones 325 a 329 se subieron entre el 5 y el 6 de diciembre, coherente con los pushes de la rama; no se comprobó su origen) |
| R12 | Ventana de observación corta (unos 4 min, 36 solicitudes `fetch`) | repetir H1–H9 y la analítica a +1 h y +24 h |

### Comprobación a +1 h y +24 h (lectura)
Repetir H1–H9 (órdenes de este documento), la consulta de invocaciones por minuto desde `2026-12-06T03:42:00Z` con `errors` = 0, y `SELECT COUNT(*), MAX(id), MAX(created_at) FROM reports`. Un aumento del recuento solo es anómalo si el nuevo `created_at` no corresponde a un reporte real recibido.

## 7. Siguiente paso que requiere decisión del propietario

Encender el panel (B) sigue necesitando los seis requisitos del dictamen predespliegue. Dado §4.2, antes hay que decidir cómo se separa «fusionar» de «desplegar» (por ejemplo, una rama de producción protegida a la que Cloudflare compile solo tras la CI en verde).
