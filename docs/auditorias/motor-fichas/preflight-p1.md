# Preparación privada del piloto P1 — pendiente de aprobación

## Alcance y separación
Este documento y el módulo `pilot-preflight.ts` son preparativos, no autorización de red. El manifiesto real **no se guarda en Git**, no se carga como artefacto CI ni se imprime. La comprobación pura valida consistencia de referencias opacas, huellas, fechas, alcance de permisos, disposición de las seis sedes, separación de procedencia y condiciones declaradas del entorno; no autentica revisiones humanas ni demuestra por sí misma que la red esté aislada. No hay CLI real. Las pruebas son sintéticas.

## Cola de revisión de identidad y fuentes

Base de lectura histórica: `701289979e426ea8e42518e2b8f026d739a4bcf1` (contenido de las seis fichas sin cambios respecto de #53). Referencias adicionales: [piloto editorial](piloto-correcciones.md) y [preparación CI](https://github.com/Gunz-cop/Vet24-cr/actions/runs/46305602570/artifacts/15327593643). Todas las filas quedan PENDIENTES, no son fuentes autorizadas ni identidad actual confirmada.

| Sede | Referencia histórica / candidato para revisión | Decisión previa a red |
| --- | --- | --- |
| Atlantic Vet, Guápiles | Ficha sin web/redes; directorios y perfil Facebook candidato descritos en piloto editorial | No resolver por nombre solo; revisar identidad y contacto corregido por canal independiente. Sin URL oficial aprobada. |
| Drs. Chacón, Guadalupe | Web y ruta /urgencias/ registradas; Facebook histórico | Revisar dirección por fuente independiente, disponibilidad y alcance de cada canal; no atribuir función nocturna automáticamente. |
| Medical Care, Heredia | Corrección directa histórica; web vacía, Instagram histórico y enlace Facebook compartido | Preservar corrección; no restaurar dominio vencido ni tomar enlace compartido como perfil. Expediente privado fuera de Git. |
| PETS+ San Antonio | Dominio de marca y dirección histórica; teléfono compartido | Revisar página específica de sede y dirección independiente; no confundir con Gravilias. |
| PETS+ Gravilias | URL específica petsmas.com/pets-gravilias/ registrada; dominio y teléfono compartidos | Revisar página y dirección independiente; perfiles de marca no prueban sede. |
| Gocha, Santo Domingo | Dominio histórico veterinariagocha.com; procedencia histórica incluye Google Business Profile | No usar Google como fuente almacenable ni derivar horario/urgencias. Revisar identidad y sitio con fuente permitida. |

## Protocolo
1. Congelar SHA de catálogo y ejecución y huellas de los registros; elaborar catálogo de anclas independiente con revisión de colisiones en las 112 fichas. Calcular huella de cada conjunto revisado y del conjunto completo. No contar el dato a corregir como ancla propia.
2. Por cada sede, registrar referencia de identidad, señales concretas y procedencia distinta de la fuente que se consultará. El expediente real queda privado. Si no hay fuente permitida, registrar abstención; no rellenar con un directorio al azar.
3. Por URL exacta: revisar robots, condiciones y reutilización; referencia opaca, procedencia, sede, vigencia y permiso máximo. El permiso no prueba identidad ni confirma hechos. No autorizar fuentes descubiertas automáticamente. No registrar grants para redes inaccesibles.
4. Operador verifica aislamiento de salida, ausencia de secretos, prohibición de escritura Git, salida privada y parada ante reinicio. Usar revisión independiente, no declarar los controles por simple autoafirmación. No ejecutar con credenciales de producción, en CI pública ni con artefactos públicos.
5. Ejecutar validación de consistencia privada con reloj real y SHA exactos; si no pasa, no continuar. Incluso si pasa, aprobación humana explícita y pruebas operativas adicionales. No se ha conectado a transporte real. Mantener cooldown compartido, sin reintentos automáticos y parada tras reinicio hasta disponer de recuperación privada segura.
6. Evaluar candidatos sobre referencia congelada, sin usar las respuestas esperadas para generar observaciones. No publicar urgencias, no modificar fichas. Informar métricas con desconocidos; no contar abstención como recuperación. #46, #57 y H-11 siguen pendientes.

## Limitaciones
No se aprobaron grants ni anclas reales en esta tarea. Los hashes privados y las revisiones son datos de entrada externos; el módulo no los autentica. La validación no es un control de egress ni un scanner de datos personales. Debe revisarse antes de conectar un runner. No se ha modificado el catálogo ni el gate de deuda.

## Consulta pública dirigida del 29 de noviembre de 2026 (manual, no motor)
- PETS+ San Antonio: https://petsmas.com/hospital/contacto-hospital/ — página específica disponible en consulta pública. https://petsmas.com/contactanos/ incluye tres sedes y confirma que el número general es compartido. Dos páginas de la marca no son dos procedencias independientes; además la página /hospital/ muestra una diferencia en la distancia sur de Pedregal frente a la página de contacto. Revisar dirección antes de congelar ancla.
- PETS+ Gravilias: https://petsmas.com/pets-gravilias — página específica disponible; el horario y la dirección que declara son concordantes con el registro histórico, sin confirmar disponibilidad operativa. No otorgar grant automáticamente.
- Medical Care: https://hospitalveterinariomedicalcare.com/ — la apertura pública actual muestra aviso de dominio vencido, aunque resultados indexados conservan páginas antiguas. No restaurar web; buscar canal oficial con revisión independiente.
- Gocha: el dominio histórico veterinariagocha.com presenta una redirección a contenido ajeno en la consulta pública (índice www sin contenido). Candidato a retiro preventivo de enlace por revisión editorial separada; no prueba cierre del establecimiento. No visitar destino ajeno mediante el motor.
- Chacón: la apertura de https://hospitalveterinariodrschacon.com/ no fue accesible mediante la herramienta de consulta; no inferir dominio caído ni cierre.
- Atlantic: directorios secundarios y copias muestran información contradictoria de perfil; no encontramos URL oficial confirmada. La referencia de TodosBiz del piloto editorial sigue como pista, no prueba independiente.
No se consultaron estos dominios con el transporte nuevo, ni se reutilizaron datos de mapas, ni se crearon grants. No registrar texto libre de páginas, nombres de personal ni datos privados.
