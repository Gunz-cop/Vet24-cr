# CLI de simulación sintética

`npm run research:simulate` ejecuta seis escenarios sintéticos: contacto de sede, ausencia de web, sede distinta, acceso limitado, valor retirado y contactos contradictorios. Dos ejecuciones con reloj fijo producen el mismo resultado. El adaptador de JSON-LD, identidad por sede y reconciliación se ejecutan juntos; los perfiles sociales se devuelven como candidatos no verificados. No se persisten sidecars, no se consultan sitios reales, no se modifican fichas ni se proponen urgencias. No es el piloto P1 de seis clínicas reales, ni mide precisión de investigación. No habilitar la escritura o ejecución de red sin transporte revisado, identidad y procedencia independientes, controles de privacidad y pruebas de extremo a extremo. La CI solo publica el informe sintético como artefacto temporal.

## H27.1 — Evaluación funcional ampliada

Se conservan los seis escenarios originales y se añaden marca compartida, grafo de sedes mixtas, permiso candidato, teléfono como autoancla, URL de otra página y entidades duplicadas. El oráculo compara llamadas esperadas, resultados de adquisición e identidad, fechas de enfriamiento, valor actual y candidatos exactos, acción y motivo, y perfiles sociales no verificados. El reporte CLI v2 y el artefacto CI exportan únicamente códigos, nombres de fixtures y recuentos. Se distinguen fuentes objetivo aceptadas, falsas coincidencias de otra sede, fuentes desconocidas aceptadas y abstenciones por clase de referencia sintética. No se reporta precisión real ni se consulta red. `npm run research:simulate` sigue siendo exclusivamente sintético.

## H27.2 — Reconciliación de candidatos sociales

Facebook e Instagram se reconcilian por separado únicamente con baseline explícito, sin agregar perfiles a los hechos ni producir `propose`. Se conserva el valor original al coincidir, se bloquea retiro, y un perfil nuevo/conflictivo/protegido o identidad insuficiente requiere revisión. Cada registro contribuyente debe identificar la sede sin usar su URL como ancla. La coincidencia no acredita titularidad del perfil. Cuatro casos integrados elevan la evaluación a 16; reporte v3 agrega acciones, motivos y recuentos por campo, sin valores de perfil. No se altera el catálogo ni el flujo editorial.

## H27.3 — Reconciliación web

Solo se evalúa una URL exacta recuperada con permiso public_fact, identidad resuelta y designación explícita de su registro como candidato web; una página de contacto no se promueve por ser fuente. Se excluye el ancla URL al comprobar identidad. Se conserva la ficha, se aplican retiros explícitos por href/host y la política de acortadores, y cualquier propuesta nueva requiere revisión editorial. No se sigue redirect ni se deriva home. Cinco casos elevan el reporte v4 a 21 escenarios; se exportan únicamente códigos y recuentos. Sin red real ni autoridad de publicación.

## H27.4 — Reconciliación de identidad y dirección

Captura opcional en memoria de nombre, zona y dirección de una única entidad adquirida con permiso public_fact e identidad resuelta. No se incorporan textos nuevos al resultado ordinario de adquisición, ni a los hechos de evidencia. Solo campos con baseline explícito; se elimina el ancla del campo evaluado para cada fuente antes de considerar coincidencia o discrepancia. Toda modificación queda protegida y en revisión, nunca como propuesta. No se infiere provincia ni coordenadas. Cinco escenarios adicionales: cambio de nombre y dirección, autoancla, otra sede y zonas contradictorias. Reporte v5 con códigos y recuentos exclusivamente; sin red real ni persistencia.

## H27.5 — Simulación multisedes y cobertura

La CLI sintética v6 conserva los 26 escenarios individuales y añade un lote secuencial de seis sucursales ficticias. Comparte un único cooldown por host, valida plan y reloj antes del primer transporte, no reintenta automáticamente, continúa otro host y permite una consulta programada a otra sede al vencer exactamente el cooldown. Límite de 112 sedes y 256 solicitudes totales, 8 por sede; sin red real. El oráculo compara traza, aislamiento de contactos/enlaces, adquisición y cobertura. Para los siete campos, informa planificados, no planificados, decisiones ausentes, candidatos presentes/ausentes, acciones, sin evidencia e identidad no resuelta. Un candidato no es un hecho confirmado. El artefacto solo exporta índices, códigos y recuentos. CI exige éxito tanto de los escenarios individuales como del lote.

## H27.6 — Contrato congelado de regresión P1 sintética

CLI v7 incluye `acceptance`: gate independiente de la lista de casos generada en tiempo de ejecución. Congela los 26 nombres de escenarios y los checks exigidos, los denominadores y resultados de adquisición, los checks del lote de seis sedes y cobertura de siete campos. No acepta una suite reducida aunque todos sus casos restantes pasen. Un cambio intencional requiere revisar y actualizar el contrato. Explicita campos fuera de evaluación y mantiene `realPilot` y `publication` como no autorizados; recuperación y conservación reales son null, no 100%. CI exige también este gate. No autentica artefactos externos ni constituye aprobación operativa.

## H28.1 — Extensión de contactos ordinarios

CLI v8 conserva aceptación congelada H27.6 y añade `additionalContacts`, siete escenarios independientes de telefono2 y whatsapp con rol explícito y baseline optativo; no hay inferencia por posición o prefijo, ni rol de urgencia. Candidatos únicamente para revisión, con identidad independiente de teléfonos. El gate histórico conserva su alcance; los campos adicionales se evalúan en extensión separada. CI exige ambos éxitos. Sin datos reales.

## H28.2a — Equivalencia conservadora de retiros

Remediación A27-01/02/03: alias de perfiles y capitalización de identidad se comparan por clave, sin reescribir candidatos ni baseline. Equivalencia de www y barra terminal web bloquea retiros, sin certificar igualdad de destino. Las claves no intervienen en publicación ni Linkzip. Regresiones en `tests/unit/research-retirement-equivalence.test.ts`; gate semántico pendiente en H28.2c.

## H28.2b — Contradicciones de teléfono

A27-04: las afirmaciones plausibles del target rechazadas durante adquisición pueden dejar una señal cerrada de conflicto o identidad insuficiente, sin exportar su número. Veta una propuesta telefónica afectada, sin generar hecho ni nueva candidatura. Regresiones independientes del inventario congelado hasta H28.2c.

## H28.2c — Gate semántico y regresiones

CLI v9: 32 escenarios individuales obligatorios (incluye seis regresiones A27-01/02/03/04), 7 adicionales H28.1 y lote de seis sedes. Aceptación v2 congela acción/motivo/conteo por campo y caso, señales cerradas de preocupación telefónica, totales y semántica telefónica del lote. No se deriva tabla del oráculo de los fixtures. Sin valores crudos y sin autorización de piloto o publicación. Ver informe H28.2c.
