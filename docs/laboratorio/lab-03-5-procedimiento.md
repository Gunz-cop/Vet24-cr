# LAB-03.5 · Procedimiento exacto: subir y activar la versión revisada

`authorization: not_granted` · `lab_deployment_authorization: granted` (consumida por LAB-04; no autoriza despliegues futuros) · H-11 abierta

**Estado (actualizado en LAB-04.5, 2026-12-08):** este procedimiento se ejecutó en LAB-04 para el SHA `2c9d0bf89cce327775158bea0f376d7403cd65c5`. Resultado leído en remoto por la auditoría LAB-04.2/04.3: versión activa `55c1b0a1-5f46-41ea-afdc-d585fd2cdf48`, deployment `20b6d349-6d8b-473e-ad17-7cd4012ec583`, y `laboratorio.vet24cr.com` ya conectado con Access delante. Por tanto, lo que §4 dice de «inalcanzable, sin dominio» describe el momento de la activación, no el estado actual. La subida inicial usó un token con lectura de toda la cuenta (desviación de mínimo privilegio, H-01), **pendiente de revocación**. Rollback: la versión de arranque `e4fca367-a743-4cea-9d61-77da45380226` (disponible, no ejecutada). Evidencia previa en [captura-produccion-2026-12-08.md](captura-produccion-2026-12-08.md).

Para un despliegue nuevo (por ejemplo el candidato de LAB-04.5) hace falta una aprobación nueva y explícita del propietario para ese SHA y ese manifiesto; el valor `granted` del inventario no basta. Antes de §1, repetir la captura de producción y usar un token nuevo, de caducidad corta y limitado a «Workers Scripts: Edit» sobre `vet24-cr-laboratorio`.

## 0. Autorización (decisión del dueño, fuera de esta entrega)

Una revisión separada cambia únicamente `lab_deployment_authorization` a `granted` en [inventario.json](inventario.json). `authorization` sigue en `not_granted`. Antes, repetir la captura de producción (§1 de la captura): si la versión activa de `vet24-cr` ya no es `15d7b693-a3fd-48ee-9f4d-99174dd7525c`, actualizar `production_effective`. Esperar CI verde de **Vet24CR Laboratorio** para el SHA resultante.

## 1. Preparar el artefacto (sesión sin tokens)

Checkout limpio del SHA aprobado. Sin variables `CLOUDFLARE_*`, `GITHUB_TOKEN` ni `GH_TOKEN` (el guard aborta si existen).

```powershell
git rev-parse HEAD
git status --short
npm ci
node scripts/laboratorio/build.mjs remote
node scripts/laboratorio/verify-remote.mjs
node scripts/laboratorio/manifest.mjs write dist-laboratorio.sha256
```

`build.mjs remote` aborta si `git status --porcelain` no está vacío (incluidos archivos sin seguimiento) y si el inventario no está en `granted`. El manifiesto rechaza enlaces simbólicos, enlaces duros, archivos especiales y rutas inseguras. Revisar `dist-laboratorio/server/wrangler.json`: solo `ASSETS`, `DB` `4b8a14c1-54b5-4f7d-97fe-86389b0cfe92`, `SESSION` `385b0e70afe44b75b436e402c33b3495`, `account_id` `972ab3666747a93c084965dd4585d4cc`, `LAB_MODE=access`, ambas banderas en `false`. Anotar el SHA de Git y el SHA-256 del manifiesto (lo imprime el último comando). `dist-laboratorio.sha256` está ignorado por Git: guardarlo fuera del repositorio para la sesión siguiente.

## 2. Subir la versión (sesión con Editor individual del Worker del lab)

Token solo con Editor del Worker `vet24-cr-laboratorio`. Mismo checkout y mismos bytes: no recompilar.

```powershell
node scripts/laboratorio/manifest.mjs check dist-laboratorio.sha256
npx --no-install wrangler whoami
npx --no-install wrangler versions upload --config dist-laboratorio/server/wrangler.json --name vet24-cr-laboratorio --message "LAB-03.5 <SHA_GIT_12>"
```

Anotar `<ID_VERSION_LAB>`. Subir no activa nada. Si el manifiesto no coincide, detenerse.

## 3. Verificar la versión subida antes de activarla

```powershell
npx --no-install wrangler versions view '<ID_VERSION_LAB>' --config dist-laboratorio/server/wrangler.json --name vet24-cr-laboratorio
```

Debe mostrar exactamente: `ASSETS`, `DB` (`4b8a14c1…0cfe92`), `SESSION` (`385b0e70…3495`), `LAB_MODE=access`, `LAB_ACCESS_ISSUER=https://long-base-d235.cloudflareaccess.com`, `LAB_ACCESS_AUD=6bb9409d…30e5`. Ningún cron, `send_email`, `services`, `images` ni ID de producción (`7b4ee52b…`, `b58bf278…`). Cualquier diferencia: no activar.

## 4. Activar

```powershell
npx --no-install wrangler versions deploy '<ID_VERSION_LAB>@100%' --config dist-laboratorio/server/wrangler.json --name vet24-cr-laboratorio
npx --no-install wrangler deployments list --config dist-laboratorio/server/wrangler.json --name vet24-cr-laboratorio
```

La versión queda activa pero inalcanzable: `workers.dev` y las vistas previas están desactivados y no hay dominio. Confirmar que `vet24-cr` conserva el deployment `d7a83384-c9eb-4153-91fe-a870cf67c259` (o el que corresponda tras la nueva captura).

## 5. Después (fuera de esta entrega)

Dominio y Access siguen su orden en [aprovisionamiento-remoto.md](aprovisionamiento-remoto.md) §6–7: política Allow del grupo con MFA, luego asociar `laboratorio.vet24cr.com` por un operador de zona y probar. Hoy Access deniega a todos.

## 6. Reversión

```powershell
npx --no-install wrangler versions deploy 'e4fca367-a743-4cea-9d61-77da45380226@100%' --config dist-laboratorio/server/wrangler.json --name vet24-cr-laboratorio
```

Vuelve al arranque cerrado (403 a todo, sin bindings). La D1 no se revierte: la versión nueva solo lee. Revocar el token de Editor al terminar.

## 7. Bytes exactos

El build no es reproducible byte a byte: la clave de server islands de Astro es aleatoria y el orden de la lista de assets varía (detalle en [README.md](README.md#determinismo-del-artefacto-lab-045)). Por eso §2 compara contra el manifiesto escrito en §1 sobre **los mismos archivos**, sin recompilar. Si hubo que recompilar, el manifiesto anterior ya no vale: se revisa y se aprueba el nuevo.

