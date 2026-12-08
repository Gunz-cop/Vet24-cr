# LAB-04.7.1 — Revalidación independiente

8 de diciembre de 2026, Costa Rica.

## Dictámenes

| Decisión | Dictamen | Alcance |
| --- | --- | --- |
| A · Consolidar `laboratorio` | **GO** | El SHA `d51a3c9565b0d913ff73aa8dccfc44242776a7df` es apto como base de desarrollo experimental en un entorno de compilación confiable. |
| B · Experimentar localmente | **GO** | Datos sintéticos, bindings locales y consumo simulado. En pruebas sin tráfico externo, interceptar las teselas de OSM como en la suite independiente. |
| C · Futuro despliegue remoto | **Pendiente, sin autorización** | H-11 abierta, `authorization: not_granted`, token temporal pendiente de revocación y auditoría autenticada remota abierta. |

## 1 · Evidencia histórica

El tip remoto de `fix/lab-04-7-artifact-security` coincidía con el SHA solicitado. `317ec0d37b1e51cbc1dec019b6c4a97462bc4ff4` es ancestro del candidato y su padre inmediato es `52f0520693ede729962b3f6daab76d464a9970e8`. El diff de todo `docs/laboratorio/lab-04-6/` es vacío entre el commit de auditoría original y el candidato, incluidas las sondas, la configuración de Playwright y el comparador.

Los tres resultados negativos históricos proceden del [informe original](../lab-04-6/informe.md) y de los resultados consignados en [LAB-04.7](../lab-04-7.md). Esta revisión contrastó esa evidencia y ejecutó comprobaciones defensivas sobre el candidato. **La reproducción local de los tres defectos sobre `52f0520` queda sin verificar en esta revalidación.** El GO se apoya en las regresiones del candidato, la CI exacta y la revisión de los controles.

## 2 · LAB46-01 — Confidencialidad de diagnósticos

**P1 suficientemente corregido para A y B.** Las sondas nuevas verifican stdout vacío y el texto exacto de stderr para TOML inválido, configuración incompatible, JSON de paquete inválido, digest incorrecto y compilación fallida. El compilador de prueba escribe un marcador sintético a stdout y un fragmento de código a stderr. El CLI devuelve únicamente `LAB_ASTRO_BUILD`. Los fixtures AST con errores de sintaxis o propiedades solo devuelven regla, nombre de fixture y posición. El wrapper reduce la lista a un código y un recuento. La regresión existente también comprueba el tratamiento de excepciones genéricas.

En el éxito, el build local devolvió `LAB_BUILD_OK` y la CI registró la identidad y el digest del paquete, el recuento de archivos y el digest de la entrada. La conclusión cubre los puntos de entrada auditados y la salida del compilador que estos capturan. El workflow de CI carece de un paso que suba el artefacto experimental.

## 3 · LAB46-02 — Inspección estructural

**P1 suficientemente corregido para A y B.** La salida real del compilador fijado pasó en Linux y Windows. El build exige dos bloques reconocidos sin diagnósticos. El sello exige además que cada bloque reconocido incluya todos los campos esperados, el SHA aprobado y el indicador de árbol limpio. No se identificó una vía de exposición en la salida observada del compilador fijado.

- El AST admite claves literales y calculadas con literal, llamadas por acceso de propiedad o por índice literal y paréntesis. Rechaza duplicados, valores inesperados, spreads o miembros distintos de asignaciones en bloques reconocidos, y el segundo argumento distinto de un objeto vacío. Las sondas ejercen dos sitios y comprueban el rechazo de bloques incompletos en el modo de sellado.
- La cobertura depende del formato. Un cambio de compilador que deje menos de dos sitios reconocidos falla por recuento. Un tercer sitio con una representación completamente distinta puede quedar fuera de los marcadores del AST aunque se mantengan los dos sitios originales. Las expresiones calculadas dinámicamente y las escrituras posteriores quedan fuera de un análisis que identifica literales por su forma. Esto es un riesgo residual ante cambios del compilador. Un compilador capaz de introducir código arbitrario queda fuera del modelo de confianza.
- La sanitización reduce por lista permitida el entorno que llega al compilador. La sonda comprueba que se excluyen el canario, opciones de Node, proxies y nombres no permitidos. El canario se busca por bytes en todos los archivos regulares de la salida desde el proceso padre, sin depender del tipo sintáctico. Solo acredita la ausencia de ese valor literal. La CI y el build local usaron valores sintéticos. La comprobación positiva de rechazo al encontrar un canario incrustado queda sin verificar dinámicamente.

## 4 · LAB46-03 — Integridad de consumo

**P1 suficientemente corregido para A y B.** Primero se verifica el digest del payload y la identidad del commit. El consumidor valida el formato canónico y coteja el manifiesto con los bytes decodificados. Después de materializar en un directorio temporal, toma una instantánea, coteja el manifiesto y valida TOML y JSON efectivo desde sus buffers. El simulador recibe ese mapa de buffers y calcula el hash de entrada desde él. Sus resultados permanecen iguales tras modificar el checkout usado para el sellado.

| Comprobación | Evidencia |
| --- | --- |
| Digest incorrecto, payload modificado, SHA incorrecto | El CLI y las regresiones existentes rechazan el cambio. Sustituir el archivo de paquete conservando la aprobación original se rige por la misma comprobación del digest del payload completo. |
| Duplicados y colisiones | Las regresiones existentes cubren rutas duplicadas. Las nuevas cubren diferencias de mayúsculas, prefijos archivo/directorio y normalización Unicode. |
| Configuración incompatible | El paquete de prueba con entrada efectiva incompatible falla incluso cuando su digest coincide. |
| Checkout posterior al sellado | La regresión reemplaza la entrada y elimina la configuración del checkout, y el simulador devuelve exactamente el mismo resultado desde el paquete aprobado. |
| Materialización | Edición, sustitución y eliminación antes de la verificación materializada fallan por manifiesto. Los casos ejercitan el verificador directamente, sin ejecutar una carrera. |

**Riesgo residual frente a la misma identidad del SO.** El AST vuelve a abrir JavaScript por ruta después de cotejar los hashes. La validación de configuración también consulta por ruta la presencia de migraciones. En un directorio estable, los buffers entregados, lo inspeccionado y la configuración validada corresponden a la misma instantánea. Un escritor con el mismo usuario puede intervenir entre enumeración, apertura y relectura. Puede romper esa correspondencia aun cuando el simulador conserve en memoria los buffers aprobados. Los modos de creación y la limpieza temporal reducen exposición ordinaria y su efecto depende de las ACL del host. La aprobación independiente del SHA y del digest sigue siendo una precondición. El cálculo y uso del digest dentro de un mismo job verifica el flujo.

## 5 · Regresiones y controles complementarios

[CI oficial 48176709778](https://github.com/Gunz-cop/Vet24-cr/actions/runs/48176709778) verde para el SHA exacto. Linux pasó 191 unitarias, 36 pruebas del laboratorio sin omisiones, validación de tipos, build productivo, frontera de runtime, build experimental con canario, sellado, consumo y segunda pasada idempotente de D1 local. Windows con `core.autocrlf=true` pasó la prueba de bytes y SRI de Leaflet. En local, las 12 pruebas seleccionadas del candidato, las cinco sondas nuevas y el build experimental con canario pasaron con Node 26.14.0. La CI usó Node 24.

| Nivel | Hallazgo restante | Estado |
| --- | --- | --- |
| P0 | Exposición real o afectación remota | Sin hallazgos confirmados en el alcance revisado. |
| P1 | LAB46-01, LAB46-02 y LAB46-03 | Suficientemente corregidos para A y B bajo el modelo de confianza declarado. |
| P2 | LAB46-04 · Tema efectivo | La suite original pasó 32/32 y conserva el uso de dos scripts de inicialización en la misma página. La independiente pasó 18 casos y omitió dos por diseño. Verificó tema claro y oscuro con contextos separados, clase de HTML y axe en Heredia para los cuatro perfiles Chromium y WebKit. La cobertura efectiva por tema queda comprobada para esa página. [Orden de scripts en Playwright](https://playwright.dev/docs/api/class-page#page-add-init-script) |
| P2 | LAB46-05 · Teselas OSM | Confirmado el tráfico automático de escritorio y el uso de subdominios. La prueba independiente intercepta y aborta las peticiones. Las dos omisiones corresponden a perfiles móviles para esa prueba de escritorio. El código debe ajustarse a la URL del proveedor y al contrato de activación antes de operación remota. [Política de teselas](https://operations.osmfoundation.org/policies/tiles/) |
| P2 | LAB46-06 · Literales productivos en servidor | La búsqueda local encontró los tres módulos esperados, ligados a autenticación administrativa, normalización de paths y validación de origen. Su presencia se confirmó. No se observó tráfico hacia producción. Sigue pendiente hacer explícito el inventario de esas referencias en CI. |
| P2 | LAB46-08 · Bytes de Leaflet | Cerrado para los checkouts comprobados. Atributos Git y SRI se verificaron en ambas plataformas. |
| P3 | LAB46-07 · LF y archivos especiales | `public/_headers` está fijado con `-text` y Linux ejecutó la suite de laboratorio completa. Windows acreditó la prueba de bytes. La suite unitaria completa de Windows y la creación de enlaces especiales en ese host quedan sin verificar. |
| P3 | LAB46-09 · Peso tipográfico por motor | Diferencia visual histórica. Las comprobaciones actuales de tema y axe pasaron. La reproducción visual en Safari físico sigue pendiente. |

La atribución individual de H-03 a H-09 y H-12 sigue pendiente del informe histórico correspondiente.

### Comparación productiva

Comparé builds locales sin acortador de `c482c8de2d6e58d8252c2e1d94bcccfa71b5e2d4` y del candidato con Node 26.14.0 y el lockfile de cada commit. Los 299 nombres coinciden. Coincidieron 291 hashes. Los ocho archivos que difieren coinciden al normalizar CRLF a LF. La base se extrajo con `core.autocrlf=false` y el candidato heredó `core.autocrlf=true`. `_headers` coincidió byte a byte en esta ejecución. La comparación previa de LAB-04.7 reportó 298 hashes iguales y una diferencia de finales de línea en `_headers`. En ambos resultados coinciden las directivas de `_headers`. La equivalencia binaria global es falsa en ambas comparaciones.

El diff de `astro.config.mjs`, `wrangler.toml`, `src/worker.ts` y `migrations/` respecto de la base histórica es vacío. Esta comparación cubre el cliente generado y el diff indicado. La equivalencia completa del runtime productivo y de producción en vivo queda sin verificar.

## 6 · Condiciones para un futuro despliegue remoto

Pendientes una autorización nueva y explícita del SHA y del digest, un publicador real auditado que consuma una instantánea inmutable o descriptores validados, un ejecutor aislado con identidad dedicada y ACL verificadas, y límites de recursos para la entrada. Deben verificarse los bindings y la audiencia efectivos en el flujo remoto, cerrarse la auditoría autenticada remota y resolverse el token temporal con mínimo privilegio. El estado de H-11 y `authorization: not_granted` sigue vigente. En esta revisión se usaron fixtures sintéticos y servicios locales. La publicación se limita a la rama de auditoría.

## Repetición de las sondas nuevas

Desde el checkout de auditoría, con dependencias del lockfile instaladas.

```text
node --test docs/laboratorio/lab-04-7-1/sondas.test.mjs
node docs/laboratorio/lab-04-7-1/comparar-productivo.mjs <dist/client base> <dist/client candidato>
```

El comparador emite resultados independientes para identidad binaria y equivalencia de `_headers` tras normalizar finales de línea. Su código de salida admite diferencias explicadas exclusivamente por CRLF/LF. El JSON identifica cada ruta divergente y sus dos hashes.
