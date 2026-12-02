# Evaluación H-09: reducir las 63 incidencias de URL antes de iniciar el plazo

- **Commit:** `67861200861bab1d48e8f92e0870f846a5c7929e`.
- **Herramienta:** `node scripts/clinics/plan-url-normalization.ts HEAD [--page-preserving]`. Es una simulación: no escribe archivos.
- **Qué comprueba por ficha:**
  - se reemplaza solo el escalar YAML del campo y se conserva el resto de bytes;
  - el lector estricto queda sin errores;
  - los demás campos y el cuerpo son idénticos;
  - el `href` que genera la página pública y su entrada en el acortador.

## Resultado

Las 63 incidencias afectan a 34 fichas: 24 de `web`, 21 de `facebook` y 18 de `instagram`. Hay dos tipos: 45 sin esquema (`dominio.cr`, `facebook.com/pagina`) y 18 con la forma `@usuario`. No hay ningún `http://`.

| Estrategia | Normalizables | Bloqueadas | `href` público igual | Enlace acortado igual | Texto mostrado igual |
| --- | --- | --- | --- | --- | --- |
| Canónica (`normalizeClinicLink`) | 63 | 0 | 40 | 40 | 0 |
| Conserva la página (`--page-preserving`) | 63 | 0 | **63** | **63** | 0 |

## Corrección a la auditoría

El informe H-09 de #56 suponía que la frontera pública ya aplicaba `normalizeClinicLink`. **No es así.** `src/pages/clinica/[slug].astro:116-123` hace tres cosas:

- construye el `href` con su propia regla: `https://` + valor, o `https://instagram.com/` + usuario;
- lo acorta mediante `src/linkzip-cache.json`, buscando por esa cadena exacta (61 de las 63 tienen entrada en la caché);
- **muestra el valor crudo** como texto (líneas 832, 846 y 860).

Por eso la forma canónica cambia 23 enlaces de `web`: añade la barra final y la búsqueda en el acortador falla. La estrategia que conserva la página escribe exactamente el `href` que ya se genera. Pasa el lector estricto y deja los 63 enlaces y las 63 claves del acortador intactos.

Otros consumidores del valor crudo que también cambiarían: `src/lib/agent-content.ts:183-185` (API de catálogo), `src/lib/agent-markdown.ts:125-127` (espejo Markdown) y `src/pages/api/clinics-links-manifest.json.js:8`. Pasarían a mostrar la URL completa, que es más útil para un agente.

## Decisión (2026-11-29)

El mantenedor acepta como estrategia preferente **eliminar las 63 incidencias antes del bootstrap**. La línea de fichas (otro agente) se encarga del saneamiento y de separar el valor almacenado de su presentación pública. Con eso se resuelve la cuestión editorial del texto mostrado sin cambiar el `href`. El bootstrap empezará con `entries: []`. Este documento y el simulador quedan como referencia para verificar esa PR: los mismos 63 casos, 0 bloqueados y el `href` y la clave del acortador idénticos.

## Recomendación original

**Sí conviene reducir a cero antes del bootstrap**, con la estrategia que conserva la página:

1. Con 63 entradas, todas vencerían el mismo día, 30 días después de `createdAt`. A partir de entonces fallaría cada PR del repositorio, incluidas las que no tocan fichas (G5 de la auditoría). Las correcciones serían las mismas 63, hechas con prisa.
2. El cambio es mecánico y verificable: el mismo `href`, la misma clave del acortador, el mismo resto de bytes y el lector estricto limpio. Sigue el patrón ya usado en el saneamiento de las 26 fichas (manifiesto con SHA-256 antes y después).
3. Con `entries: []`, el bootstrap fija solo el baseline y no arranca ninguna cuenta atrás.

**Decisión editorial necesaria:** el texto visible pasa de `dominio.cr` o `@usuario` a la URL completa en las 63 apariciones. Si no se acepta, la alternativa es mostrar el host en `[slug].astro`, que es un cambio de presentación fuera de este alcance. Normalizar no verifica nada: un enlace puede seguir roto o ser de otra sede, y eso lo revisa I03.

Esta PR **no modifica fichas**. La aplicación corresponde a la línea de fichas en una PR propia, con manifiesto.

## Revisión de integración — preparación del saneamiento

CI 46315352036: 259/259 unitarias, 108 E2E, 11 omitidas; simulador original 63/63 href y claves preservados. El nuevo plan usa `clinicPageHref` compartido con la página Astro y `clinicLinkLabel` para separar representación móvil y almacenamiento; lee caché comprometida en la revisión solicitada. `--exclude-gocha` aplaza solo el enlace web de Gocha por #61; no normalizarlo ni restaurar Medical Care. Se emiten rutas, blobs, SHA256 y campos del plan para revisión y reproducción. No se han escrito fichas. La representación de URLs ya completas puede abreviarse también; los consumidores JSON/Markdown mantienen valores almacenados, el formato de transporte no constituye verificación de contenido. El acortador conserva claves exactas; no se invoca API. Falta verificar CI y cambios reales byte a byte antes de declarar deuda cero.
