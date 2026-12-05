# H26.5c — H26.4-02: contrato transversal de Linkzip

Base `6c118f459e473eaa2160daab7318655f2931c504`, CI #189 success. El contrato compartido `src/lib/linkzip-cache-contract.ts` valida mapas planos, dominio exacto Linkzip, alias textualmente únicos, claves seguras, 4096 entradas y 256 KiB de bytes UTF-8 estrictos. El lector reconoce cada token de clave antes de construir el objeto: rechaza duplicados incluso con escapes Unicode equivalentes. No normaliza claves ni alias ni consulta red. Se aplica al CLI (bytes Git y comparación byte a byte), verificador administrativo (después de comprobar SHA), preflight de procedencia sintética, autorización de propuestas, planificador de normalización y build (config antes del loader JSON); ficha pública comprueba el mapa importado. Cache original intacto: 43 asociaciones, 43 alias únicos, también en snapshots históricos del gate mecánico.

## Validación

Ocho nuevas pruebas: cinco del contrato (incluidos casos adversariales y conexión del build), una del lector administrativo, una del CLI, una de procedencia Git exacta con D1 local que comprueba que no se reserva el diario. Reproducción: `node --test tests/unit/linkzip-cache-contract.test.ts tests/unit/verified-link-cache.test.ts tests/unit/linkzip-privacy.test.ts tests/unit/prepare-simulated-link-blob.test.ts`. CI del incremento pendiente. No se ejecutó suite completa localmente en este entorno.

## Límites

La unicidad textual no prueba el destino remoto, ni evita efectos del proveedor fuera de Git. El control de build cubre el flujo soportado de Astro; no protege contra quien modifica deliberadamente el gate o sus dependencias. Los mapas ya parseados no pueden revelar claves perdidas: se requiere validar bytes originales en las fronteras de entrada. Sin llamadas reales, sin cambios en caché, producción o main. Pendientes H26.4-03 (hallazgos negativos caducados) y H26.4-04 (alias como destino editorial directo); H26.4-06 limitación operativa conocida. H-11 abierta, piloto bloqueado.

## Ajuste de regresión CI #190

CI #190 (46498735955) falló únicamente en la expectativa de una prueba anterior de autorización editorial: un alias de `short.example.org` ahora produce `invalid`, no `hold`. Build y comprobación de tipos aprobados. Se conserva la prueba de invalidación del recibo con un alias sintético válido de Linkzip y se añade una aserción explícita para el dominio inválido. No se relaja el contrato ni se modifica código funcional. CI de corrección pendiente.
