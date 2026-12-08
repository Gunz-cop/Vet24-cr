# Artefacto remoto del laboratorio, candidato `2c9d0bf89cce327775158bea0f376d7403cd65c5`

Conservación del artefacto aprobado (LAB-03.5). **No recompilar:** el build embebe rutas absolutas del directorio de compilación, así que otra compilación da otro SHA.

- `lab-artefacto-2c9d0bf.tar.gz`: `dist-laboratorio/`, `wrangler.laboratorio.remoto.json` y `dist-laboratorio.sha256`. SHA-256 `b4d2e1c5e0495194500c414f40a38e04203be11a31bf6a1b0d827ec9cb63af13`.
- `manifiesto-2c9d0bf.sha256`: copia del manifiesto (334 archivos). SHA-256 `cb37d81bb868c0f32132490ae57e483282f4436800a21761f918c5313db025fd`.
- `captura-pre-subida.json`: captura de solo lectura de producción y laboratorio previa a la subida.

Uso: `sha256sum -c SHA256SUMS`; extraer el tarball en un directorio vacío; ahí, `node <repo>/scripts/laboratorio/manifest.mjs check dist-laboratorio.sha256` (el script del SHA aprobado).
