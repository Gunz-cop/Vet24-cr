# LAB-04.6 — Auditoría independiente de LAB-04.5

**8 de diciembre de 2026 (Costa Rica) · NO-GO para consolidar este SHA.** La CI oficial pasó en el mismo commit. Dos fallos del control de entorno y la falta de una garantía de que se use el artefacto verificado justifican mantener el candidato fuera de la base permanente. No se observó una exposición real de secretos ni un acceso remoto indebido.

| Referencia | Valor |
| --- | --- |
| Candidato | `fix/lab-04-5-consolidacion` · `52f0520693ede729962b3f6daab76d464a9970e8` |
| Base histórica para producción | `c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4` |
| CI del candidato | [Vet24CR Laboratorio #48162873980](https://github.com/Gunz-cop/Vet24-cr/actions/runs/48162873980) · éxito · 29/29 controles Node · 32/32 Playwright en los cuatro proyectos · migración y semilla idempotentes |
| Rama de auditoría | `audit/lab-04-6`, derivada directamente del SHA candidato |
| Estado de autorización | `authorization: not_granted` · H-11 abierta · token temporal y auditoría autenticada remota abiertos |

## Hallazgos P0–P3

| Nivel | Hallazgo | Evidencia y condición de cierre |
| --- | --- | --- |
| P0 | Sin hallazgos confirmados | Trabajo acotado al código, builds locales, fixtures sintéticos y CI oficial. |
| P1 | **LAB46-01 · El detector de fugas devuelve el valor detectado y el build lo imprime al fallar.** | `scripts/laboratorio/artifact.mjs` incorpora el segundo objeto completo al mensaje. `build.mjs` pasa ese mensaje a `assertClean`. La sonda encontró el marcador sintético en el mensaje de diagnóstico. Un fallo futuro podría conservar el valor en logs de CI. Emitir un identificador de regla y ubicación sin extractos que contengan valores. Bloquear también la publicación de artefactos de jobs fallidos. |
| P1 | **LAB46-02 · El detector acepta un bundle con una representación inesperada del entorno si encuentra otro bloque válido.** | `checkServerEnv` busca una forma literal concreta y la condición global exige al menos una coincidencia. En dos archivos sintéticos, el bloque legítimo convivió con una segunda representación que contenía el marcador y el guard reportó 1 bloque y 0 problemas. Esto mide sensibilidad al formato, sin atribuir esas salidas al compilador actual. Usar un control estructural con expectativas explícitas sobre los sitios de inyección y un canario independiente sobre todos los bytes empaquetados. Revisar la necesidad de heredar variables como proxies y `NODE_OPTIONS`. |
| P1 | **LAB46-03 · El manifiesto cubre una lectura puntual; la operación posterior vuelve a abrir rutas modificables.** | La sonda verifica bytes de un archivo temporal, lo edita y después lo sustituye por otro archivo. Un consumidor posterior lee los bytes modificados. Un segundo hash detecta cada cambio. Además, `manifest.mjs` separa enumeración, `lstat` y lectura por pathname. El caso reproducido demuestra la separación entre verificación y consumo; la carrera entre `lstat` y apertura se identifica por inspección. Consumir un paquete sellado por digest desde un área sin escritores concurrentes, verificar su identidad en el punto de consumo y validar mediante descriptores cuando corresponda. |
| P2 | **LAB46-04 · Los tests oficiales de temas no confirman el tema activo.** | `site.spec.ts` registra un segundo `addInitScript` sobre la misma página. Ambos scripts quedan registrados y Playwright deja su orden sin definir. Las aserciones de franja comprueban colores constantes entre temas. La sonda usa una prueba y un contexto por tema, verifica la clase de `html` y ejecuta axe. [Documentación de Playwright](https://playwright.dev/docs/api/class-page#page-add-init-script). |
| P2 | **LAB46-05 · OpenStreetMap conserva tráfico automático en escritorio y usa subdominios de teselas.** | `MapaClinicas.astro` inicializa el mapa tras una espera en escritorio y al mostrarlo en móvil. Los navegadores solicitan teselas a `{s}.tile.openstreetmap.org`; el analizador estático de HTML/CSS no lo enumera. La política del proveedor exige `tile.openstreetmap.org` y un Referer válido. Con `strict-origin-when-cross-origin`, una petición HTTPS cruzada real puede comunicar el origen experimental además de la IP y coordenadas de tesela. Definir el contrato de activación y probar las peticiones antes y después de mostrar el mapa. [Política de teselas de OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/) |
| P2 | **LAB46-06 · Tres literales del origen productivo quedan en módulos del servidor experimental.** | El artefacto cliente pasó `scanClient`. La revisión independiente encontró tres literales en módulos de autenticación administrativa, normalización de pathname y validación de origen. El hostname en la base de normalización se descarta al leer `.pathname`. Los otros dos corresponden a código compartido de rutas administradas o deshabilitadas por la frontera del laboratorio. Registrar esas referencias explícitamente o excluir esos módulos del empaquetado experimental para que un nuevo literal quede visible en CI. |
| P2 | **LAB46-08 · La integridad SRI de Leaflet depende del checkout.** | En Windows con `core.autocrlf=true`, `git ls-files --eol` mostró `i/lf w/crlf` para `leaflet.js`. SHA-256 servido `3104b526…` frente al esperado `db49d009…`. El mapa no llegó a emitir solicitudes de teselas en esa ejecución. Tras reconstruir con los bytes del blob, el hash coincidió y Chromium de escritorio emitió solicitudes de teselas. Fijar los bytes vendorizados con atributos Git y verificar JS/CSS en el propio build. |
| P3 | **LAB46-07 · La suite unitaria presupone LF y las pruebas negativas de archivos especiales dependen de la plataforma.** | En Windows con `core.autocrlf=true`, el fixture `public/_headers` deja una prueba en rojo. Con los bytes LF exactos del blob, 191/191. La creación de symlinks de los fixtures produjo EPERM y cinco casos se omitieron por plataforma; la CI Ubuntu registró 29/29. Fijar el formato del fixture o hacer portátil la aserción, y exigir los casos POSIX en Linux. |
| P3 | **LAB46-09 · El peso tipográfico aparente varía por motor.** | En las capturas en Windows, encabezados y textos destacados se ven más finos en WebKit que en Chromium, en ambos temas y perfiles. La franja permanece legible, sin un defecto de solape observado en esa página. La sonda de axe pasó. Falta determinar si la diferencia se reproduce en Safari físico. [Comparación visual](identidad.png). |

## Matriz de cobertura

| Control | Resultado y evidencia |
| --- | --- |
| 1 · H-03 a H-09 y H-12 | Contrasté las correcciones descritas en `0653c53`, `docs/laboratorio/README.md` y el procedimiento. El candidato y la CI carecen del informe histórico con la correspondencia de esos ocho IDs. Su trazabilidad individual queda pendiente. Esta matriz documenta el comportamiento contrastado sin reasignar IDs históricos. |
| 2 · Identidad Chromium y WebKit, ambos temas | CI oficial verde para Chromium y WebKit, escritorio y emulaciones móviles. LAB46-04 limita la evidencia oficial por tema. La sonda independiente comprueba tema efectivo, título, favicon, franja, colores, axe y captura. La sonda pasó los ocho casos visuales y las capturas muestran la diferencia de peso tipográfico descrita en LAB46-09. [Capturas de las ocho combinaciones](identidad.png). |
| 3 · Impacto productivo | Cliente local de producción idéntico entre base y candidato, 299/299 archivos por SHA-256, incluidos nombres. La frontera de runtime pasó en fuente (225 archivos) y bundle (40). La definición de build experimental está en su configuración exclusiva. El diff de `astro.config.mjs`, `wrangler.toml`, `src/worker.ts` y `migrations/` entre base histórica y candidato está vacío. Los cambios de agrupación del servidor y el runtime productivo completo quedan fuera de esta equivalencia; no se hizo una auditoría de producción en vivo. |
| 4 · Rutas, normalización, autenticación, HTTP, assets | El Worker verifica origen y modo antes de entregar contenido, usa JWT RS256 en modo Access y restringe métodos antes de despachar rutas. `run_worker_first` protege el asset routing. Las pruebas oficiales verificaron firma, emisor, audiencia, vigencia, host, denegaciones, codificación y assets locales. La sonda amplía HEAD, assets binarios, variantes codificadas y métodos. La política opera sobre un pathname decodificado y el handler recibe el Request original; exigir pruebas de contrato para esa diferencia y casos de normalización en CI. La auditoría con Access remoto sigue abierta. |
| 5 · Integridad | Pruebas de manifiesto del candidato en Ubuntu, más rutas inválidas, enlace duro, alias de directorio, edición y sustitución posteriores reproducidos localmente. La revisión de aperturas por pathname no acredita una identidad estable del archivo leído ni del paquete consumido. Véase LAB46-03. |
| 6 · Detección de entorno | El build local experimental produjo 2 bloques reconocidos con 0 diagnósticos. El mismo scanner, aplicado fuera del build y sin imprimir valores, contó 2 bloques y 2 diagnósticos tanto en producción base como candidata. La lista de entorno excluye CI y un nombre sintético arbitrario. Véase LAB46-02 para formatos alternativos. |
| 7 · Diagnóstico de fuga | Confirmado con marcador sintético. La sonda solo informa si el valor se reflejó. LAB46-01. |
| 8 · Cambio de representación | Dos casos sintéticos aceptados pese a contener un valor fuera del bloque reconocido. LAB46-02. |
| 9 · IndexNow, publicidad, Linkzip y origen productivo | El build eliminó la clave de IndexNow. El scanner de cliente arrojó cero coincidencias prohibidas y cero hosts de carga automática detectados en HTML/CSS. CI verificó las integraciones prohibidas en las páginas muestreadas. El scanner cubre patrones en archivos de texto conocidos; tres literales productivos de servidor permanecen inventariados en LAB46-06. |
| 10 · OpenStreetMap | Leaflet y fuentes se sirven localmente. Teselas de OSM siguen como dependencia externa. La sonda de escritorio intercepta peticiones y exige que exista al menos una petición de tesela sin abrir el mapa manualmente. La descarga real se aborta en la prueba. LAB46-05. |
| 11 · Unitarias, tipos, builds, artefactos, Playwright | 191/191 unitarias con fixture LF. Tipos con 0 errores y 0 advertencias, 59 hints. Build experimental y dos builds productivos locales correctos. Artefacto local 19 pasadas, 5 fallos al crear symlinks por EPERM y 5 omitidas por plataforma; CI 29/29. CI Playwright 32/32. Playwright independiente 18 aprobadas y 2 omitidas por diseño en los perfiles móviles (teselas automáticas de escritorio). La suite original repetida con Node 24, un worker y los bytes exactos de Leaflet pasó 32/32. Los intentos locales con dos workers perdieron el servidor de desarrollo después de iniciar pruebas. |
| 12 · Workflow permanente | Pruebas y condiciones propuestas abajo. |

## Pruebas permanentes del workflow experimental

1. Mantener los cuatro proyectos Playwright, la matriz de autenticación con JWKS sintético, las pruebas POSIX de integridad, D1 local desde cero y la segunda pasada idempotente. Comprobar los hashes SRI de Leaflet en el build, también desde checkout Windows.
2. Añadir unitarias, tipos, build productivo sin acortador y validación de su frontera. Comparar el cliente productivo con una base exacta para cambios de aislamiento. Probar que el puntero de Wrangler vuelve a su estado anterior tras éxito y error del build experimental.
3. Guardar una prueba de redacción completa desde el detector hasta stdout/stderr, pruebas de representación alternativa y un canario de entorno que deba estar ausente del artefacto. Exigir evidencia de que los controles fallan ante un fixture inválido.
4. Añadir un control del paquete exacto que se consume, con sustitución y cambios posteriores a la verificación en fixtures temporales. Conservar pruebas de symlinks, enlaces duros, FIFOs, sockets, dispositivos y rutas inseguras.
5. Ejecutar cada tema en su propio contexto, confirmar el tema efectivo y conservar las capturas. Probar HEAD, caché y denegación sin sesión para HTML, CSS, JS, fuentes e imágenes, y paridad de política para rutas codificadas y normalizadas. Mantener una regla de tráfico externo que compruebe HTTPS, origen y formato de teselas, con una aserción positiva tras la activación del mapa.
6. Mantener separada la auditoría operativa autenticada del CI sin secretos. Cualquier preparación de despliegue futuro exige una aprobación nueva del SHA y del artefacto sellado.

## Reproducción

Desde el checkout de auditoría, con Node 24 recomendado, dependencias fijadas mediante `npm ci`, sin variables operativas y con Chromium/WebKit instalados.

```text
node docs/laboratorio/lab-04-6/sondas.mjs
npm run test:unit
npm run check
npm run build:no-shorten
npm run check:runtime-boundary
npm run check:runtime-bundle
node scripts/laboratorio/build.mjs
node --test tests/laboratorio/guard.test.mjs tests/laboratorio/manifest.test.mjs tests/laboratorio/artifact.test.mjs
npx --no-install wrangler d1 migrations apply vet24_db_laboratorio --config wrangler.laboratorio.toml --local --persist-to .wrangler-laboratorio
npx --no-install wrangler d1 execute vet24_db_laboratorio --config wrangler.laboratorio.toml --local --persist-to .wrangler-laboratorio --file scripts/laboratorio/seed.sql
node node_modules/playwright/cli.js test --config docs/laboratorio/lab-04-6/playwright.config.ts --workers=1
node docs/laboratorio/lab-04-6/comparar-cliente.mjs <dist/client absoluto base> <dist/client absoluto candidato>
```

Para repetir la comparación productiva, compilar primero cada SHA en un checkout limpio con el mismo Node y formato de checkout, usando el lockfile de cada commit, y pasar ambos directorios al comparador. Se usó `build:no-shorten` para mantener la ejecución local. Las sondas de Playwright independientes se pueden seleccionar añadiendo `browser.spec.ts` al último comando Playwright. Añadir `site.spec.ts` selecciona la suite original. En Windows con conversión automática de fin de línea, la ejecución local verde usó los bytes guardados en Git para `public/_headers` y `vendor/laboratorio/leaflet-1.9.4/leaflet.js`, y recompiló el laboratorio. El SHA de los blobs coincidió con el candidato. El rótulo de las capturas indica `dirty` porque Git detectó la diferencia entre esos bytes LF y el formato de checkout CRLF. La segunda pasada de D1 local confirmó cero migraciones pendientes y una sola fila de semilla. En Windows, el primer build productivo intentó recuperar el fixture público de geolocalización de Miniflare y continuó con el placeholder por un error TLS. Las ejecuciones experimentales posteriores usaron `CLOUDFLARE_CF_FETCH_ENABLED=false` y `WRANGLER_SEND_METRICS=false`.

## Riesgos residuales

- La verificación del cliente productivo por digest y la frontera del bundle reducen el alcance de la incertidumbre. No cubren diferencias del servidor bajo todo el conjunto de peticiones productivas ni prueban el estado de producción remoto.
- La instalación reportó alertas de dependencias (`npm audit --omit=dev`: 12 entradas, 10 altas y 2 moderadas). El conteo no determina aplicabilidad al runtime ni diferencia por sí solo las alertas ya presentes en la base.
- Un navegador emulado con WebKit aporta cobertura del motor. Quedan fuera Safari físico, disponibilidad del proveedor de mapas y Access remoto real.
- Token temporal pendiente, auditoría autenticada remota pendiente y H-11 abierta. `authorization: not_granted`. No se hicieron cambios en recursos de Cloudflare, producción, main o F4. No hubo despliegue ni fusión.
