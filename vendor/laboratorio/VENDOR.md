# Recursos alojados localmente para el laboratorio (LAB-04.5)

Solo los usa el build experimental (`astro.config.laboratorio.mjs` y `scripts/laboratorio/build.mjs`). El build de producción no los lee: Tailwind los excluye (`@source not` en `src/styles/global.css`) y producción sigue cargando Google Fonts y Leaflet desde sus CDN, sin cambios.

Objetivo: que el laboratorio no revele su uso ni la IP de los colaboradores a Google Fonts ni a jsDelivr (hallazgo H-06 de la auditoría LAB-04.2/04.3). Las teselas de OpenStreetMap siguen siendo externas: alojarlas no es razonable y la política de uso de OSM lo permite para tráfico bajo.

## Procedencia

Todos los paquetes se descargaron de `registry.npmjs.org` el 2026-12-08 y se extrajeron sin modificar los archivos copiados.

| Recurso | Paquete npm | SHA-256 del tarball | Licencia |
| --- | --- | --- | --- |
| Outfit (variable, 100–900) | `@fontsource-variable/outfit@5.3.1` | `12354ed63fd9dba1a72937eef81a64980adc72891c116825862e33f5513f1a44` | SIL OFL 1.1 ([texto](fonts/LICENSE-Outfit-OFL.txt)) |
| Plus Jakarta Sans (variable, 200–800) | `@fontsource-variable/plus-jakarta-sans@5.3.1` | `6f98ef8add079b54d8f3ed50ede4b63f8668e736b16c32245b67a97c3b02794b` | SIL OFL 1.1 ([texto](fonts/LICENSE-PlusJakartaSans-OFL.txt)) |
| Leaflet 1.9.4 (`dist/leaflet.js`, `dist/leaflet.css`, `dist/images/*`) | `leaflet@1.9.4` | `84c65a256e50657896f54c33bd857b6849ebe94c817803be818bf32a3dde0b77` | BSD-2-Clause ([texto](leaflet-1.9.4/LICENSE)) |

Se copiaron solo los subconjuntos `latin` y `latin-ext` de cada fuente: cubren el español y los nombres propios del catálogo. La OFL permite redistribuir las fuentes junto con su licencia; no se renombraron ni se modificaron.

`leaflet.js` y `leaflet.css` coinciden byte a byte con los que sirve jsDelivr: sus SHA-256 en base64 son los mismos atributos `integrity` que `src/components/MapaClinicas.astro` ya declara (`sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=` y `sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=`). En el lab, un plugin de Vite cambia solo la URL base a `/vendor/leaflet/1.9.4`; la integridad sigue comprobándose en el navegador, y `tests/laboratorio/site.spec.ts` la recalcula.

## Iconos del laboratorio

`iconos/favicon-lab.svg` es original de este repositorio (matraz oscuro sobre amarillo `#facc15`). `iconos/generar-iconos.mjs` produce `favicon-lab.ico` (16, 32 y 48 px) y `apple-touch-icon-lab.png` (180 px) a partir del SVG con Chromium de Playwright:

```bash
PW_CHROMIUM=/ruta/a/chromium node vendor/laboratorio/iconos/generar-iconos.mjs
```

## Huellas de los archivos versionados

```text
0f53d1c03b3918d744a843b5039001ee31695ca1e255e3914188df81beb461e9  fonts/outfit-latin-ext-wght-normal.woff2
6c18d579fd87c3776be068b762cbc83fde3acb543d49eabd3ade842eb987e887  fonts/outfit-latin-wght-normal.woff2
38e3b8fd8045048eb311d90170a4429ed2c8f405852dc3d91b5af8452758703f  fonts/plus-jakarta-sans-latin-ext-wght-normal.woff2
153fc85b70298beeb1d61a5f723331649e7f23bb77302a66e61cb3e2fbdb5e79  fonts/plus-jakarta-sans-latin-wght-normal.woff2
0e5fcef5d93bfcae273c11c00f0bb453d3b5491860e1ac8b658767b7577c938f  fonts/LICENSE-Outfit-OFL.txt
e07fd1167c2aaaa6fb965dd66e1e73b13c9c95b76b2d648b6e938780f30b37af  fonts/LICENSE-PlusJakartaSans-OFL.txt
db49d009c841f5ca34a888c96511ae936fd9f5533e90d8b2c4d57596f4e5641a  leaflet-1.9.4/leaflet.js
a7837102824184820dfa198d1ebcd109ff6d0ff9a2672a074b9a1b4d147d04c6  leaflet-1.9.4/leaflet.css
53e8dc25862014e4324741ca18fbe3611e11d42ef69f59f86ea8c5389647d4cb  leaflet-1.9.4/LICENSE
066daca850d8ffbef007af00b06eac0015728dee279c51f3cb6c716df7c42edf  leaflet-1.9.4/images/layers-2x.png
1dbbe9d028e292f36fcba8f8b3a28d5e8932754fc2215b9ac69e4cdecf5107c6  leaflet-1.9.4/images/layers.png
00179c4c1ee830d3a108412ae0d294f55776cfeb085c60129a39aa6fc4ae2528  leaflet-1.9.4/images/marker-icon-2x.png
574c3a5cca85f4114085b6841596d62f00d7c892c7b03f28cbfa301deb1dc437  leaflet-1.9.4/images/marker-icon.png
264f5c640339f042dd729062cfc04c17f8ea0f29882b538e3848ed8f10edb4da  leaflet-1.9.4/images/marker-shadow.png
```

Para actualizar una versión: descargar el tarball del registro, comprobar su integridad con `npm view <paquete>@<versión> dist.integrity`, copiar los mismos archivos, actualizar esta tabla y, en el caso de Leaflet, los atributos `integrity` de `MapaClinicas.astro` y la URL del plugin `localLeaflet`.
