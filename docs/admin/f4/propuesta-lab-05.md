# LAB-05 · Propuesta de integración funcional experimental de F4

**Estado:** diseño conceptual. Nada integrado. 2026-12-10.
**Condición de entrada:** F4 aceptado por H42.2 sobre un SHA exacto ([criterios A1–A10](../auditorias/h41/consolidacion-h41.md#6-criterios-de-aceptación-de-f4-actualizados)).
**H-11 abierta. `authorization: not_granted`.**

## 1. Propuesta

LAB-05 ejecuta el recorrido completo de F4 como **herramienta local de Node**, con datos sintéticos, fuera del Worker del laboratorio. No crea rutas web, bindings ni migraciones remotas, y el sitio experimental queda igual.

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

**Recomendación: importación selectiva, no fusión de la rama.**

| | Fusionar la rama F4 | Importar solo F4 |
| --- | --- | --- |
| Cambios | 356 archivos, 190 commits | 45 archivos nuevos; 2 ya existen idénticos |
| Conflictos con el laboratorio | 4: `package.json`, lockfile, ficha de clínica y registro de seguridad | Ninguno de código |
| Efectos ajenos a F4 | 36 fichas, panel, Turnstile, Worker y cron | Ninguno |

Los 47 archivos son el cierre de dependencias del coordinador, la continuidad, el adaptador Git, el almacén de revisiones y los dos apoyos de prueba. A ellos se suman las suites, las migraciones privadas y el control de frontera.

Se copian desde el SHA aceptado y se comprueba que son idénticos a ese SHA. Las únicas adaptaciones previstas son las cuatro de la [consolidación §5](../auditorias/h41/consolidacion-h41.md#5-trabajo-pendiente-estrictamente-necesario). Cualquier otra corrección se hace en la rama F4 y se vuelve a importar.

Esta vía se probó en una copia desechable: tipos, build experimental, frontera y recorrido completo aprobados.

## 4. Incrementos

Cada incremento es un PR propio hacia `laboratorio`, reversible por separado.

| Paso | Contenido | Termina cuando |
| --- | --- | --- |
| **05.0 Importar** | Módulos, dependencias, migración 0003 reubicada, trabajo de CI propio | Los archivos coinciden con el SHA aceptado; CI del laboratorio y de F4 aprobadas; el motor no aparece en el paquete |
| **05.1 Sesión** | Crear, abrir y destruir el contexto | Dos sesiones seguidas no comparten nada y no quedan directorios temporales, tampoco tras un error |
| **05.2 Flujo editorial** | Investigar, registrar, decidir y proponer | Los escenarios 1–5 dan el código esperado |
| **05.3 Coordinador** | Simular el envío, observar, respaldar y restaurar | Los escenarios 6–8 dan el código esperado, con un solo envío por fixture |
| **05.4 Informe** | Resumen por consola y, si resulta útil, HTML local ignorado por Git | Una persona ajena al desarrollo explica cada resultado sin leer el código |

**Escenarios**

1. Candidatos aprobados que llegan a una propuesta.
2. Solo se aprueban campos privados: no hay propuesta.
3. Un valor retirado no puede aprobarse.
4. Un hallazgo posterior invalida una aprobación.
5. La ficha cambió desde la investigación: propuesta bloqueada.
6. Recorrido completo hasta `verified`.
7. Respaldo vigente restaurado que continúa; uno antiguo, rechazado.
8. Git no disponible: resultado incierto explicado, sin segundo envío.

05.2 no usa el coordinador, pero se recomienda no adelantarlo: conviene importar un único SHA aceptado.

## 5. Laboratorio local frente a producción

| Aspecto | Suficiente en LAB-05 | Necesario en producción (no autorizado) |
| --- | --- | --- |
| Base de datos | Miniflare temporal | D1 real: atomicidad, latencia, límites y cortes verificados |
| Testigo | En memoria, por sesión | Servicio duradero e independiente de la base, con control de acceso |
| Marca de envío | Archivo en la fixture | Marca equivalente en el destino Git real |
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
3. Autorización expresa de LAB-05.0.

LAB-05 no requiere desplegar el laboratorio. Los pendientes remotos de LAB-04.9 (Safari físico, Access autenticado, revocación del token temporal) siguen su propio curso y no lo bloquean.

**CI.** Las suites H38 y H40 suman casi tres minutos de pruebas en Linux. Un trabajo separado evita alargar `validar`, que hoy tarda unos ocho minutos con un límite de veinte. El ejecutor debe ser un script de Node: `test:dossier:d1` usa sintaxis que no funciona en la consola de Windows.

## 7. Fuera de alcance

Rutas o panel web para F4, datos reales, red, D1 remota, secretos, PR reales, F5 y despliegue. Una interfaz en el Worker se valoraría después de LAB-05 y con un diseño propio, porque hoy la frontera prohíbe que el motor llegue al sitio.
