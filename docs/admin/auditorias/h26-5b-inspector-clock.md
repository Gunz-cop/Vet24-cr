# H26.5b — H26.4-01: vigencia SQL del inspector

Base `5fe23a72bf1a7e713c81ee94be7bdc46dca21c7d`, CI #188 success. El inspector podía reconocer un diario cuando la aplicación veía vigente el lease pero D1 ya lo consideraba vencido. La observación primaria final conserva la comparación del diario y de las revisiones/retiros dentro del batch; añade una sola sentencia que evalúa simultáneamente lease exacto (estado, versión, propietario, inicio, fin), aprobación activa y recibo editorial exacto con `unixepoch('now')`. Vincula intención y sus fechas, y exige que la última fecha confirmada no sea posterior al reloj SQL. El prefijo observado sigue sujeto a sus ventanas de decisión y lease, cronología y huellas. Cualquier gate falso devuelve reconciliación requerida; el reloj de aplicación conserva comprobaciones conservadoras, pero ya no basta para producir coincidencia positiva. No se muta el diario ni se reanuda ninguna operación.

## Pruebas

Cuatro casos Miniflare/fixture: límite inclusivo/exclusivo del lease con reloj de aplicación congelado; caducidad del lease solo en la última sentencia SQL; caducidad simultánea de aprobación y lease en la última sentencia; regresión SQL anterior a la decisión y las fechas del diario. Se comprueban los estados persistidos. Reproducción: `node --test --test-name-pattern=H26.4-01 tests/unit/prepare-simulated-link-blob.test.ts`. CI del incremento pendiente; no se ejecutó suite local completa aquí.

## Límites

El resultado es una observación de D1 en el momento de la consulta, no permiso ni garantía de vigencia al recibirla. No se modifica main, producción, esquema D1 ni se añade escritor real. H-11 abierta, piloto bloqueado. Pendientes H26.4-02, -03, -04. H26.4-06 permanece limitación operativa conocida.
