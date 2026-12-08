# LAB-03.5 · Captura de metadatos efectivos (2026-12-08)

`authorization: not_granted` · `lab_deployment_authorization: not_granted` · H-11 abierta · base `cb2325676c79c001081526f065c80f59a0c862bf`

> **Nota LAB-04.5:** captura histórica, previa a la activación. Refleja el estado del 2026-12-08 antes de LAB-04: entonces la autorización estaba en `not_granted`, el hostname estaba libre y Access solo tenía la política de denegación. Hoy `lab_deployment_authorization` vale `granted` (solo para LAB-04), el dominio está conectado y la versión activa del lab es `55c1b0a1-5f46-41ea-afdc-d585fd2cdf48`; ver «Estado actual» en [README.md](README.md). La versión activa de producción leída por la auditoría seguía siendo `15d7b693-a3fd-48ee-9f4d-99174dd7525c` (deployment `d7a83384…`). La credencial de lectura citada en §5.4 y el token de Editor de la subida siguen **pendientes de revocación**.

Origen: consultas **GET** a la API de Cloudflare con un token de lectura, más una única consulta `SELECT` a la D1 del laboratorio. No se escribió nada en Cloudflare, no se leyeron valores de secretos ni contenido de la D1 productiva. Los identificadores alimentan [inventario.json](inventario.json).

## 1. Producción: `vet24-cr` (referencia para el cotejo)

| Dato | Valor efectivo |
| --- | --- |
| Cuenta | `972ab3666747a93c084965dd4585d4cc` (única visible para el token) |
| Zona `vet24cr.com` | `d7d87a829500029645a8f951e26b23cb` |
| Deployment activo | `d7a83384-c9eb-4153-91fe-a870cf67c259` (2026-12-06 03:42 UTC), una sola versión al 100 % |
| Versión activa | `15d7b693-a3fd-48ee-9f4d-99174dd7525c` (n.º 330). Las versiones posteriores (hasta la 356) son cargas de vista previa sin desplegar |
| Bindings de la versión activa | `ASSETS`, `DB` (D1 `7b4ee52b-a58a-403b-a05a-6d406a2c93b3`), `SESSION` (KV `b58bf278db0e4f4da22b87d1f21c0d29`), `EMAIL` (`send_email`), `IMAGES`, secretos `REPORT_IP_SALT` y `TURNSTILE_SECRET_KEY` (solo nombres), variables `ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`, `ADMIN_SUBJECTS` vacías, `ADMIN_ENABLED=false`, `ADMIN_ORIGIN=https://vet24cr.com` |
| Cron | `* * * * *` (coincide con `wrangler.toml`) |
| `workers.dev` / vistas previas | **Ambas activas** (`GET …/scripts/vet24-cr/subdomain`: `enabled: true`, `previews_enabled: true`). Antes figuraba «sin verificar» |
| Dominios personalizados de la cuenta | `vet24cr.com` → `vet24-cr`; sin `laboratorio.vet24cr.com` |
| Aplicaciones de Access (3) | `Vet24 administración por rutas` `4bd4d3b8…4620`; `CuidaTuPerroViejo administración` `841c344a…3320`; `Vet24CR Laboratorio` (ver §2) |

## 2. Laboratorio: recursos aprovisionados

| Recurso | Valor | Cotejo |
| --- | --- | --- |
| Worker `vet24-cr-laboratorio` | Una versión y un deployment: `e4fca367-a743-4cea-9d61-77da45380226` (2026-12-08 05:43 UTC, origen `api`) | **Rollback seguro.** Sin bindings, sin cron, `workers.dev` y vistas previas desactivados, sin dominio, sin rutas de zona |
| D1 `vet24_db_laboratorio` | `4b8a14c1-54b5-4f7d-97fe-86389b0cfe92` | Distinta de `vet24_db` (`7b4ee52b…`) y de las otras tres D1 de la cuenta. Migraciones `0001_admin_panel.sql` y `0002_proposal_runner.sql`; una fila `lab-clinica-sintetica` (revisión 1, activa) |
| KV `vet24_sessions_laboratorio` | `385b0e70afe44b75b436e402c33b3495` | Distinto de `vet24-cr-session` (`b58bf278…`) y del resto |
| Access `Vet24CR Laboratorio` | App `61ad5e35-0849-418a-a105-c689cb92ec3b`, `self_hosted`, host `laboratorio.vet24cr.com`, sesión 8 h | Una sola política: «LAB-03.3 — Denegacion inicial total» (`deny` a todos). **No hay política Allow**: el hostname deniega a cualquiera |
| Audiencia | `6bb9409d5d5c3b7597e5c490d36469454c284781b031f3c02b7107458f2230e5` | Distinta de las dos audiencias productivas |
| Emisor | `https://long-base-d235.cloudflareaccess.com` | Coincide con el del encargo. No se pudo descargar el JWKS desde esta sesión (el proxy bloquea el host); lo ejercitan las pruebas con claves sintéticas |
| DNS / rutas | Sin registro `laboratorio.vet24cr.com` y sin rutas de Workers en la zona | Libre |

## 3. Cotejo de colisiones

Todos los identificadores del laboratorio (D1, KV, audiencia) difieren de los de producción efectivos y de los versionados en `wrangler.toml`. El guard repite la comprobación en cada ejecución (`validateInventory`), y las pruebas cubren cada colisión posible.

## 4. Estado del artefacto remoto

El build remoto exige `lab_deployment_authorization: granted` y **no se ejecutó**: ni se escribió `wrangler.laboratorio.remoto.json` ni se generó `dist-laboratorio` remoto. Evidencia previa, sin artefacto: con una copia **en memoria** del inventario en `granted`, `resolveLabConfig("remote")` produce una configuración con solo `ASSETS`, `DB`, `SESSION`, `account_id` y las variables `LAB_MODE=access`, `LAB_ACCESS_ISSUER` y `LAB_ACCESS_AUD`; sin `triggers`, `send_email`, `services`, `routes`, `images` ni otros bindings, `workers_dev=false` y `preview_urls=false`. El procedimiento para generarlo y subirlo está en [lab-03-5-procedimiento.md](lab-03-5-procedimiento.md).

## 5. Observaciones

1. Producción mantiene `workers.dev` y vistas previas activos. Los alias de vista previa (`feat-f4-2-git-reconciliation`, etc.) existen. Decisión pendiente del dueño (ver `seguridad-aplicada.md`, §7.6).
2. El laboratorio no hereda nada de esto: `workers_dev=false` y `preview_urls=false` ya están confirmados en el Worker de arranque.
3. La captura de producción caduca si alguien despliega `vet24-cr`. Repetirla antes de publicar y, si cambió la versión activa, actualizar `production_effective`.
4. La credencial de lectura usada se guardó en el entorno de la sesión. Revocarla al terminar.
