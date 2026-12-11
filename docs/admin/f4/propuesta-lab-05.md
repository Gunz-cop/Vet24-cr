# LAB-05 · Propuesta de integración funcional experimental de F4

**Estado:** diseño conceptual. Nada integrado. 2026-12-10, actualizado con LAB-05.0 ([PR #67](https://github.com/Gunz-cop/Vet24-cr/pull/67), `4047c8f`).
**Decisión del dueño, 2026-12-10:** aceptadas la importación selectiva (§3) y la incorporación futura del adaptador (§4.1). La ejecución no está autorizada. Ver [limitaciones conocidas](limitaciones-conocidas.md).
**Condición de entrada:** F4 aceptado por H42.2 sobre un SHA exacto ([criterios A1–A10](../auditorias/h41/consolidacion-h41.md#6-criterios-de-aceptación-de-f4-actualizados)).
**H-11 abierta. `authorization: not_granted`.**

## 1. Propuesta

LAB-05.0 ya existe: es el prototipo visual de fichas verificadas, con seis organizaciones ficticias y su contrato de presentación. Este documento trata de lo que viene después: llevar F4 a ese laboratorio sin duplicar el prototipo.

El piloto ejecuta el recorrido completo de F4 como **herramienta local de Node**, con datos sintéticos, fuera del Worker del laboratorio. No crea rutas web, bindings ni migraciones remotas, y el sitio experimental queda igual.

El resultado útil es responder a una pregunta: ¿puede un editor recorrer de principio a fin la investigación, la decisión y la propuesta de cambio de una ficha, y entender cada resultado y cada bloqueo?

## 2. Arquitectura

~~~text
 scripts/laboratorio/f4/          (nuevo, solo Node)
 ┌───────────────────────────────────────────────────────────┐
 │ cli ─► recorrido ─► informe (códigos cerrados)            │
 │            │                                              │
 │         sesión: crea, posee y destruye todo lo demás      │
 └────────────┼──────────────────────────────────────────────┘
              ▼
 scripts/clinics/                 (F4, importado sin cambios)
   puente editorial ─► expediente y continuidad ─► coordinador
              │                   │                    │
              ▼                   ▼                    ▼
       motor simulado     D1 temporal + testigo   Git bare temporal

 ═══════════ frontera: check:engine-boundary ════════════════
 src/worker-laboratorio.ts        (sin cambios, no importa F4)
~~~

| Pieza | Responsabilidad | Límite |
| --- | --- | --- |
| **Sesión** | Crear base temporal, esquemas, testigo, almacén y fixtures Git; destruirlos al terminar | Una sesión es un proceso. No persiste entre ejecuciones. |
| **Escenarios** | Sedes y respuestas inventadas, con dominios `.example` | Sin catálogo real ni red |
| **Recorrido** | Encadenar los casos de uso en orden | No contiene reglas de negocio: viven en `core.ts` |
| **Informe** | Traducir resultados a una lista cerrada de códigos y recuentos | Sin URLs, teléfonos, notas, rutas ni valores del expediente |

**Reglas de la sesión**

- El testigo lo posee la sesión y se comparte por referencia. Nunca se recrea para una identidad existente.
- Una fixture Git por propuesta. Tras usarse, o ante `reconcile_required`, se descarta y se crea otra. No se reintenta el envío.
- Máximo 64 expedientes. Para el piloto bastan entre 5 y 10 sedes sintéticas.
- Ante incertidumbre, la sesión se detiene e informa; no repara.

## 3. Cómo incorporar F4

**Vía aceptada: importación selectiva, no fusión de la rama.**

| | Fusionar la rama F4 | Importar solo F4 |
| --- | --- | --- |
| Cambios | 356 archivos, 190 commits | 52 archivos nuevos; 2 ya existen idénticos |
| Conflictos con el laboratorio | 4: `package.json`, lockfile, ficha de clínica y registro de seguridad | Ninguno de código |
| Efectos ajenos a F4 | 36 fichas, panel, Turnstile, Worker y cron | Ninguno |

Los 54 archivos son el cierre de dependencias calculado sobre el candidato H42.1 y comparado con `4047c8f`: módulos, dos apoyos de prueba, cuatro esquemas SQL y las suites H38, H40 y H42. Ninguno existe en el laboratorio con otro contenido. Faltan dos paquetes de desarrollo, `parse5` 8.1.1 y `yaml` 2.9.0. El control de frontera se añade aparte. El cálculo se repite sobre el SHA que se acepte.

Se copian desde el SHA aceptado y se comprueba que son idénticos a ese SHA. Las únicas adaptaciones previstas son las cuatro de la [consolidación §5](../auditorias/h41/consolidacion-h41.md#5-trabajo-pendiente-estrictamente-necesario). Cualquier otra corrección se hace en la rama F4 y se vuelve a importar.

Esta vía se probó en una copia desechable de `b983fdb`, antes de H42.1 y de LAB-05.0: tipos, build experimental, frontera y recorrido completo aprobados.

## 4. Incrementos

Cada incremento es un PR propio hacia `laboratorio`, reversible por separado.

| Paso | Contenido | Termina cuando |
| --- | --- | --- |
| **05.1 Importar** | Módulos, dependencias, migración 0003 reubicada, trabajo de CI propio | Los archivos coinciden con el SHA aceptado; CI del laboratorio y de F4 aprobadas; el motor no aparece en el paquete |
| **05.2 Sesión** | Crear, abrir y destruir el contexto | Dos sesiones seguidas no comparten nada y no quedan directorios temporales, tampoco tras un error |
| **05.3 Flujo editorial** | Investigar, registrar, decidir y proponer | Los escenarios 1–5 dan el código esperado |
| **05.4 Coordinador** | Simular el envío, observar, respaldar y restaurar | Los escenarios 6–8 dan el código esperado, con un solo envío por fixture |
| **05.5 Informe y ficha** | Resumen por consola y exportación local con la forma de `Profile` (§4.1) | Una persona ajena al desarrollo explica cada resultado sin leer el código |

**Escenarios**

1. Candidatos aprobados que llegan a una propuesta.
2. Solo se aprueban campos privados: no hay propuesta.
3. Un valor retirado no puede aprobarse.
4. Un hallazgo posterior invalida una aprobación.
5. La ficha cambió desde la investigación: propuesta bloqueada.
6. Recorrido completo hasta `verified`.
7. Respaldo vigente restaurado que continúa; uno antiguo, rechazado.
8. Git no disponible: resultado incierto explicado, sin segundo envío.

05.3 no usa el coordinador, pero se recomienda no adelantarlo: conviene importar un único SHA aceptado.

### 4.1 Relación con el contrato de LAB-05.0

El contrato vive en `src/laboratorio/fichas/model.ts`. F4 no lo redefine ni lo importa en su núcleo: un adaptador de la herramienta local traduce el resultado. El Worker sigue sin conocer F4.

**Estados**

| Situación en F4 | Estado de la ficha |
| --- | --- |
| Candidato aprobado y vigente | `confirmed` |
| Candidato pendiente de decisión | `unconfirmed` |
| Aprobación invalidada por un hallazgo posterior | `unconfirmed`, sin valor |
| Rechazado, retirado o sin candidatos | `unknown`, sin mostrar el valor |
| Sin equivalente hoy | `outdated` y `not-offered` |

`not-offered` exige una negativa expresa con fuente. F4 no la registra y **nunca debe deducirse** de una ausencia ni de un rechazo.

**Campos**

| Contrato | Cobertura de F4 |
| --- | --- |
| `contacts` | Teléfonos y WhatsApp existen como candidatos privados. El contrato solo prevé línea de atención y correo. |
| `location` | Provincia y dirección, como candidatos privados. Falta el cantón. |
| `hours` | El motor los compara, pero no entran en el expediente. |
| `availability`, `services` | Sin cobertura. |
| — | Web, Facebook e Instagram, lo único que F4 puede proponer, no tienen sitio en el contrato. |
| `source`, `lastVerified` | F4 guarda referencias opacas. El escenario sintético aporta el tipo de fuente y la fecha. |

La coincidencia es parcial. Para el piloto basta con mostrar `contacts` y `location` desde F4 y dejar el resto en los datos de LAB-05.0. El contrato necesita incorporar los enlaces web y sociales ([L3](limitaciones-conocidas.md#l3--enlaces-web-y-sociales)); se acuerda con quien mantiene LAB-05.0. Ampliar F4 con horarios y servicios es una decisión posterior.

**Sedes.** Los escenarios reutilizan organizaciones de LAB-05.0, en lugar de crear otro juego. Una sucursal equivale a un expediente: seis organizaciones son siete expedientes, muy por debajo del límite de 64.

## 5. Laboratorio local frente a producción

| Aspecto | Suficiente en LAB-05 | Necesario en producción (no autorizado) |
| --- | --- | --- |
| Base de datos | Miniflare temporal | D1 real: atomicidad, latencia, límites y cortes verificados |
| Testigo | En memoria, por sesión | Servicio duradero e independiente de la base, con control de acceso |
| Marca de envío | Archivo exclusivo en la fixture (H42.1) | Marca equivalente en el destino Git real |
| Clave de integridad | Pública, de prueba | Secreto custodiado y con rotación |
| Identidad | Rol declarado por el programa | Persona autenticada y roles en el servidor |
| Fuentes | Respuestas inventadas | Adquisición revisada, permisos y límites por sitio |
| Destino Git | Repositorio bare temporal | Ejecutor aislado con permisos mínimos |
| Autorización | Siempre `not_granted` | Control de publicación sobre base y cambio exactos (F5) |
| Historial | Se destruye con la sesión | Retención, auditoría externa y resumen incremental |
| Capacidad | Hasta 64 sedes | Catálogo completo (112 hoy) y margen |
| Recuperación | Descartar y crear otra sesión | Procedimiento operado y ensayado |
| Eventos de revisión 0003 | Fuera del respaldo | Dentro de la continuidad, o publicación negada tras restaurar |

Superar LAB-05 no demuestra nada de la columna derecha.

## 6. Dependencias

1. H42.1 y H42.2 completados con dictamen favorable.
2. PR #66 fusionado en `laboratorio`, para partir de una base consolidada. Decisión del dueño.
3. PR #67 (LAB-05.0) resuelto: aporta el contrato de presentación. Decisión del dueño.
4. Autorización expresa de LAB-05.1.

El piloto no requiere desplegar el laboratorio. Los pendientes remotos de LAB-04.9 (Safari físico, Access autenticado, revocación del token temporal) siguen su propio curso y no lo bloquean.

**CI.** Las suites H38 y H40 suman casi tres minutos de pruebas en Linux, y H42 añade la suya. Un trabajo separado evita alargar `validar`, que hoy tarda unos ocho minutos con un límite de veinte. El ejecutor debe ser un script de Node: `test:dossier:d1` usa sintaxis que no funciona en la consola de Windows.

## 7. Fuera de alcance

Rutas o panel web para F4, datos reales, red, D1 remota, secretos, PR reales, F5 y despliegue. Una interfaz en el Worker se valoraría después de LAB-05 y con un diseño propio, porque hoy la frontera prohíbe que el motor llegue al sitio.
