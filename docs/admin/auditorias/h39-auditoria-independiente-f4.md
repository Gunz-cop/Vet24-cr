# H39 · Auditoría independiente de F4

7 de diciembre de 2026 · Gunz-cop/Vet24-cr · rama feat/f4-2-git-reconciliation
Candidato exacto 9e27e5a4c12a6fc8829e34c8510b63d5a1979005
Bases ascendientes H36 f4f3740a95199c69f1244d3f1cb20f32b65d4f67 y H37 cc1c76d159c56503b37aace8358df866daa91941

## Dictamen

| Decisión | Resultado | Condición de reapertura |
| --- | --- | --- |
| Aceptar F4 | **NO-GO** | Cerrar H39-01 a H39-06 y repetir las sondas en un candidato exacto. |
| Consolidar las ramas de desarrollo | **NO-GO** | Revalidar F4 corregido y obtener una CI verde sobre el SHA de integración. Acordar la actividad automática de Workers Builds antes de cualquier push. |
| Comenzar F5 inactivo | **NO-GO** | Aceptar F4 y revisar independientemente el ADR del gate base/head y del ejecutor aislado. |

**P0 0 · P1 4 · P2 2 · P3 1.** H-11 permanece abierta. Se conserva **authorization: not_granted**. La auditoría se hizo con Node 24.22.3, Git 2.56.1, Miniflare y repositorios bare temporales con reftable. GitHub se consultó en lectura. No se modificaron ramas, PR, fichas, servicios remotos ni producción. El checkout del candidato quedó limpio. Se consultaron AGENTS.md, el registro de seguridad, H33–H38, ADR-F4-001/002/003, el contrato y la frontera privada. Los informes previos son antecedentes y la evidencia independiente se identifica por número de sonda.

## Hallazgos y evidencia

Las sondas de hallazgo afirman el comportamiento observado. Un PASS indica que el contraejemplo se reprodujo. Los resultados de recuperación descritos son efectos internos de fixture, sin autorización de publicación.

| ID | Prioridad | Resultado reproducido | Evidencia y ubicación |
| --- | --- | --- | --- |
| H39-01 | P1 | Tras aprobar A, retirarlo en el registro propio y aprobar B, el historial es aceptado en línea pero el respaldo auténtico falla con invalid_snapshot. Quitar el retiro con clear deja dos estados approve para el mismo campo. El mapa público entrega B por orden de recorrido. | S01. core.ts, candidateStates, approvedFieldOf, planAppend y validateExportBody. La regla de escritura excluye el retiro dinámico y la de restauración reconstruye la historia sin esa información. |
| H39-02 | P1 | La exportación más reciente del expediente, restaurada por el API soportado en una base vacía, vuelve a proyectar valores retirados por el registro propio y por 0003. La fuente original seguía bloqueando ambos antes de la restauración. | S02. core.ts, planExport y d1.ts, restoreD1DossierStore. El respaldo autenticado cubre el expediente y su reloj. El registro y su continuidad quedan fuera de la restauración. |
| H39-03 | P1 | Una restauración parcial con el expediente disponible, el diario vacío y el Git del mismo fixture vuelve a enviar el mismo UUID. Con el diario original, las mismas llamadas mantienen un único despacho durante la incertidumbre. | S03. git-reconciliation.ts, run y git-journal.ts, reserve. El contador del puerto marca 1 antes de restaurar y 2 después. El primer resultado se mantuvo incierto y sin testigo. El fallo demostrado es un segundo envío, sin afirmar dos efectos físicos. |
| H39-04 | P1 | Un fallo del evento durante la compensación revierte el lote en Miniflare. Se responde receipt_only y el diario conserva verified/matching. Cuando la ref regresa al SHA anterior y el lease queda disponible, se confirma otra vez. | S04. git-reconciliation.ts, settle y git-journal.ts, write/advance. El fallo local está en el tratamiento de la transición incierta y del estado durable anterior. Perder una observación nunca persistida durante una caída completa sigue siendo un límite físico. |
| H39-05 | P2 | Con el diario disponible, una base movida a otro commit con el mismo blob se registra como conflict/matching. Volver al commit esperado permite verificar. La pérdida de un testigo ya confirmado se registra como tip_only y una recreación al mismo SHA también permite verificar. Un testigo incompatible detectado sí conserva la cuarentena. | S05. git-reconciliation.ts, classify y settle. Se pierde la distinción entre evidencia aún pendiente y evidencia que desapareció después de confirmar. ADR-F4-003 explicita divergencia con testigo e invalidación. H39 exige cubrir también esta pérdida observada antes de aceptar el protocolo. |
| H39-06 | P2 | Dos llamadas concurrentes al reemplazo del registro arrancan de la misma lectura y el estado final contiene la unión de retiros. Ningún orden serial de dos reemplazos completos devuelve esa unión. | S09. d1.ts, d1Registry.set. La lectura que determina clear está fuera del lote de escritura y sin CAS para el estado antecedente. |
| H39-07 | P3 | La equivalencia D15 vale para un lote y respuesta normales. Con el mismo lote SQLite aplicado y una respuesta que informa cero cambios de cabecera, el original devuelve outcome_unknown y el mutante devuelve éxito. | S08 y replay-historico.log. Es cobertura de un contrato de fallos. La metadata anómala se inyectó en el límite del adaptador, sin atribuirla a Miniflare o D1 remoto. |

## Matriz de invariantes

**Satisfecha** indica evidencia dentro del alcance local. **Parcial** indica cobertura con una condición o una dependencia. **Incumplida** indica un contraejemplo. **No evaluable** indica una propiedad fuera de la infraestructura o autoridad disponible.

| Invariante | Estado | Evidencia y alcance |
| --- | --- | --- |
| Snapshot, bytes, sede y revisión editorial | Satisfecha | El hash de blob autentica bytes, el manifiesto Git liga ruta y blob al commit y checkedPlan compara todos los campos de la intención. La decisión liga expediente, snapshot, candidato, procedencia, resultado y referencia de revisión. La ingesta comprueba la línea base de los campos representados. El motor de fixture sigue siendo responsable del contenido que declara. |
| Revisión de expediente y registro antes de decidir | Satisfecha | La aprobación con snapshot exige expectedRevision. La guarda de registro replanifica el CAS al observar una revisión nueva. La propuesta toma ambas revisiones de una única vista. Pruebas H36 y H37, incluida carrera con 0003. |
| Rechazo, hallazgo posterior y reprobación | Parcial | El replay invalida aprobaciones anteriores a un hallazgo equivalente o incompleto y conserva un rechazo explícito. Un nuevo acto editorial puede volver a aprobar según reglas vigentes. La historia con retiro propio y sustitución rompe unicidad y restaurabilidad en S01. |
| Presupuesto de entradas y 1 MiB | Satisfecha para la representación válida ensayada | Hallazgos primero, reserva de 64, saturación con parche vacío, omisión contada de candidatos y bloqueo sellado en desborde. S06 comprueba UTF-8 mediante SQLite y Buffer.byteLength con astrales, comillas, barras y sustituto aislado escapado en JSON. La paridad y H38 cubren entradas al límite y cuerpo histórico auténtico. Una corrida inválida se rechaza entera según contrato. La completitud de la corrida depende del productor. |
| Reglas del reloj y purga | Satisfecha localmente | Solo una operación aceptada y atestiguada avanza el tiempo. El vencimiento confirmado sobrevive a restauración sellada con referencia. Un tiempo suministrado por el llamador se ignora en reloj de servidor. Purga del expediente no acredita borrado físico de copias o de auditoría. |
| Atomicidad de cabecera, filas, confirmación y auditoría | Satisfecha en Miniflare | H37 inyecta fallo en cada sentencia del lote. CAS deja un ganador para la misma versión, incluso entre dos instancias. Auditoría de aceptación en lote y clasificación de conflictos comprobadas localmente. |
| Eliminación, sustitución y restauración parcial de filas auténticas | Satisfecha dentro del manifiesto | Fila ausente, antigua o intercambiada no encaja con el manifiesto sellado. Cabecera antigua con filas nuevas tampoco encaja. La verificación de lecturas afectadas y el CAS protegen el flujo normal. El sello del expediente no cubre diario o registro. |
| Respuestas inciertas e idempotencia del expediente | Satisfecha dentro de ventana | Se consulta versión y sello antes de afirmar éxito o replanificar. Un reintento con misma revisión evita duplicar la decisión. Las operaciones sin precondición no adquieren idempotencia universal. |
| Ventana de 1024 y diario | Satisfecha con diario íntegro | La prueba H38 siembra versiones intermedias y usa el commit para ejecutar el recorte real. La versión antigua queda outcome_unknown. El UUID del diario sigue siendo observable y no vuelve a enviar. No se hicieron 1024 cambios editoriales físicos. |
| Semántica de retiros propios y 0003 | Incumplida en integración | Las marcas propias respetan equivalencia, 0003 host usa host normalizado y 0003 href cierra el campo conservadoramente. Los eventos propios permiten clear, mientras 0003 permanece en la misma base. S01, S02 y S09 demuestran incoherencias de ciclo de vida. |
| Testigo de retroceso del expediente | Parcial | H37 demuestra detección con testigo al día y retroceso coherente detectable solo con referencia. Si observe falla, el éxito ya registrado se conserva y la referencia puede quedar atrasada. Una lectura inaccesible falla cerrada. El puerto carece de evidencia para identidad o integridad coordinada de diario/registro y de un testigo real probado. |
| Lease y CAS del diario | Satisfecha con diario íntegro | CAS por estado, versión, generación y lease SQL. Ejecutor vencido no confirma D1. Un sucesor puede tomar prepared o volver a observar estados posteriores. H38 confirma que ningún sucesor despacha desde ref_pending con el diario intacto. |
| Incertidumbre durable y restauración parcial | Incumplida | S03. El expediente restaurado habilita una reserva nueva sobre el mismo fixture con el diario ausente. |
| Revocación tras guarda final | Parcial | La ref puede nacer tras el rechazo. Se conserva Git y se bloquea la confirmación en D1 tras detectar el cambio. Una revisión de registro distinta bloquea incluso si los bytes proyectados coinciden. La restauración parcial y la pérdida de compensación reducen la garantía durable. |
| Preservación de cambios ajenos en Git | Satisfecha para el adaptador local | Transacción nativa con verify de base, create para destino y testigo, sin dereferencia. Se comprobaron ocupación, descendientes, ref simbólica, base distinta y divergencia posterior. La compensación sólo escribe D1. |
| ABA y cuarentena | Incumplida | Divergencia del destino con testigo persistida se conserva tras un ABA. S04 reproduce fallo de persistencia. S05 reproduce revalidación tras pérdida del testigo y ABA de base. Un ABA íntegramente fuera de las observaciones es indistinguible con el estado final disponible. |
| Privacidad estructural y contrato de salida | Satisfecha en fixtures | S07 inspecciona plan del adaptador, blobs, árboles, commits con metadata y mensajes, refs, auditoría minimizada, errores y logs. H38 inspecciona también el borrador de PR simulado. Build y cuatro gates locales pasan. La inspección sólo afirma ausencia de los canarios sembrados. |
| Privacidad semántica y autoridad real | No evaluable | Roles, fuentes, decisiones y testigos de fixture no autentican a personas ni acreditan enlaces o pertenencia. La lista semántica es parcial. D1 almacena el cuerpo en claro y el HMAC de fixture tiene clave pública. |
| Infraestructura remota y respuesta ante incidentes | No evaluable | D1 remota, persistencia del proveedor Git, réplicas, leases con reloj real, apagones, retención efectiva, restauración coordinada e identidad custodiada requieren evidencia propia. |

## Cierres H33–H35

| Referencia | Dictamen H39 |
| --- | --- |
| H33-01 y H33-08 | Base ligada a bytes para enlaces y a digest/current para vistas de horarios. H36/H34 y replay SC04. |
| H33-02a y H33-02b | Hallazgos tipados y replay funcionan en el historial normal. Cierre de integración parcial por H39-01 y H39-02. |
| H33-03 y H35-02 | Se mantiene el cierre del reloj y del vencimiento irreversible para operaciones rechazadas en el modelo local. |
| H33-04 y H35-01 | Congelación v4 liga pool y catálogo. Se confirmó el defecto original en el corte histórico y la cobertura de PB07 en el candidato. Compromiso previo, independencia/entropía de semilla y grinding quedan como autoridad externa. |
| H33-05 y H35-05 | Cierre como filtro de casos conocidos, incluyendo familia Google. Un URL de apariencia limpia todavía requiere revisión humana. |
| H33-06 | Limitación documentada del nodo híbrido. Se reejecutó H01. Los atributos secundarios requieren señales independientes. |
| H33-07 | La comparación de retiros de horario usa normalización; pasó la batería H34. |
| H33-09 | Reproducción de M07 y evidencia histórica de M11, M15 y M15b. M08 sigue sin una definición reproducible archivada. |
| H35-03 | Incompletitud, saturación y presupuesto protegen frente a truncamiento de evidencia válida. S06 y la batería de paridad. |
| H35-04 | Cierre para formatos antiguos y autenticidad del expediente. El respaldo integrado conserva los defectos H39-01 a H39-03. |

## Doce escenarios de reconciliación

| Escenario | Resultado y fuente |
| --- | --- |
| 1. Revocación tras última guarda | H38, rechazo dentro de before_ref. Escritura física y cuarentena posterior. Ventana inherente a guardas en dos sistemas. |
| 2. Vence el lease con ejecutor vivo | H38, ejecutores concurrentes y guarda vencida. Puede existir efecto tardío si obtuvo el checkpoint. Su generación no confirma D1, incluso antes de takeover. |
| 3. Git confirma sin respuesta | H38, respuesta perdida después del efecto. Testigo, rama y objetos verificables permiten asentar sin reenviar. |
| 4. Efecto antes de persistir resultado | H38, interrupción tras ref y reapertura persistida. El sucesor observa desde ref_pending. |
| 5. Otro commit con el mismo blob | H38, CAS nativo aborta si se mueve la base antes de la transacción. S05 demuestra recuperación indebida después de observar el movimiento y un ABA. |
| 6. Ref simbólica, ocupada o divergente | H38, conservación de destino concurrente, simbólica colgante y descendiente. Un nombre simbólico ocupado nunca gana un create. S04 conserva físicamente cambios ajenos durante compensación fallida. |
| 7. ABA visto y no visto | H38 confirma un ABA observado de destino con testigo si la observación queda asentada. S04 y S05 delimitan los casos que escapan. Una lectura final idéntica no distingue un ABA no observado. |
| 8. Testigo ausente, sustituido o incompatible | H38 bloquea tip_only inicial. S05 confirma que un testigo incompatible persiste como divergencia. La desaparición observada de un testigo confirmado y su recreación son insuficientemente diferenciadas. |
| 9. Reinicio y restauración parcial | Reapertura íntegra pasa en H37 y H38. S02 y S03 reproducen restauraciones parciales con pérdida de continuidad. |
| 10. Dos ejecutores o intenciones | H38, lease ocupado responde busy, otra intención entra en conflicto y continúa la unicidad del UUID con el diario íntegro. S09 demuestra la carrera independiente del escritor de registro. |
| 11. Fallo de compensación | S04, el lote se revierte y se pierde el estado durable que expresaba la observación negativa. |
| 12. Incertidumbre persistente | H38, falta de respuesta Git o D1 no reenvía mientras exista el checkpoint original. S03 falsifica la invariancia después de restauración parcial. |

El intercalado entre la última guarda D1 y el efecto Git, y el intercalado entre la última observación Git y el CAS D1, existen por diseño. El atestado de generación sólo condiciona D1. Los cambios corregibles son la restauración sin continuidad, la semántica de conflicto y la conservación durable de observaciones y revocaciones. El caso de error D1 al mismo tiempo que se pierde el único observador tiene que terminar en recuperación manual o requerir evidencia independiente. D1 y Git reales requerirán un diseño de autoridad y validación aparte.

## Privacidad y fronteras

S07 sembró contactos de informante, notas, evidencia y retiro nuevo con marcadores independientes. Confirmó su presencia privada, aplicó proyecciones de web, facebook e instagram y cotejó bytes contra el plan entregado al adaptador. Inspeccionó 12 objetos por fixture mediante inventario completo de cat-file, en ejecución normal y con fallo anterior a la creación de refs. Leyó contenido de blobs, árboles y commits, refs y metadatos, y comprobó el commit inalcanzable con fsck. También inspeccionó el bundle compilado y comprobó que un error de fixture con canario se degradó a un código fijo. La comprobación de borrador y de campo privado aprobado se repitió mediante la prueba H38 oficial. El diario/auditorías del fixture son privados, y la comparación no atribuye una auditoría de publicación pública al producto.

Pasaron las 50 pruebas locales de H34, frontera transitiva y runner legacy, más 5 del Worker compilado. Los controles negativos incluyen importaciones transitivas de varios tipos, importación añadida a schedule.ts en copia temporal y marcadores inyectados en un bundle de control. El runner legacy no leyó credenciales ni red con inyección defensiva del arnés y el Worker compilado verificó la retirada. El inventario de propuestas legacy, sidecars e información histórica remota sigue fuera de alcance.

## CI y campaña de mutación

- CI #225, run 47915496598, fue verificada contra el SHA exacto y figura success. La pasarela oficial incluye compilación, cuatro controles de frontera, check, unitarias, Worker, Miniflare local y E2E. En H39 pasaron 73/73 dirigidas H36–H38, 100/100 de paridad D1 local, 50/50 de controles H34/frontera/legacy, 5/5 de Worker y cuatro comprobaciones sobre fuentes y build. H39 no repitió E2E ni la suite unitaria completa cubierta por CI. [CI #225](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47915496598)
- CI #224, run 47904472957, falló en npm test sobre 687c0795d0c3c5b6e679377094903c16d7372757. Ambas regresiones fallaron en el corte anterior y pasaron 2/2 en el candidato. El inventario H31.2 incorpora la composición privada estrictamente local, con controles transitivos aún vigentes. La inyección de pérdida de objetos H38 se aplica al readback posterior a la ref y deja intacta la comprobación antes del despacho. Antes se obtenía absent donde el test exigía matching. [CI #224](https://github.com/Gunz-cop/Vet24-cr/actions/runs/47904472957)
- El universo H38 contiene 199 mutantes, con 123 H37 reejecutados, 48 reutilizados y 28 nuevos. Los artefactos declaran 195 muertos y cuatro equivalentes. La huella del archivo H37 coincide con la declarada, 5aea09a4dbb49cb8d9a70fa1b983cdf0b9567a883d373260cc57970293b9342b. Desde el SHA de código 26932859885556117cebbcb678ad7e6b078b366e cambian sólo el informe, el runner y los resultados de mutación. [Campaña H38](https://github.com/Gunz-cop/Vet24-cr/blob/9e27e5a4c12a6fc8829e34c8510b63d5a1979005/docs/admin/auditorias/h38-mutacion-resultado.json)
- Los 48 reutilizados cubren seis archivos fuente que H38 no modificó respecto de H37. Distribución, 3 de cobertura consolidada, 21 de congelación, 4 de adquisición, 4 de horarios, 1 de provincias y 15 de frontera. La evidencia se reutiliza por sujeto y testigo, con confianza parcial para efectos indirectos del nuevo grafo o del contrato. Se reejecutó un representante de cada grupo con control sano previo. SC04 tenía evidencia archivada de sólo una línea de log. Los seis murieron por las aserciones esperadas, incluidos SC04, M07, PB07, BD04, H01 y P01.
- Se reejecutaron G38-01/02/03/10, R38-01/03/05, D38-01/02 y P38-03. Los diez murieron con arnés H38. El kill de R38-05 comprueba divergencia persistida con éxito. S04 demuestra qué ocurre cuando falla la propia escritura de esa cuarentena.
- **B08** se acepta como equivalente en el dominio de strings canónicos del comparador, incluidos vacíos. **K02** es equivalente en el flujo admitClock → assertLive, ya que t es al menos lastTime y la siguiente comprobación de retención produce el mismo código. **D02** es equivalente bajo el mismo lote transaccional y esquema, por la guarda previa de versión. **D15** es equivalente sólo si se presupone respuesta normal coherente. El replay focalizado S08 lo mata bajo el contrato de respuesta incierta. En esa interpretación el conteo quedaría en 196 muertos y tres equivalentes, sin tratar la inyección de metadata como observación de infraestructura real. Las cuatro equivalencias históricas se repitieron con sus testigos archivados.
- Las sondas independientes H35 originales pasaron 15/15 sobre 3408fe2, que todavía codifica los defectos históricos. Sobre el candidato se usaron las regresiones asíncronas y las sondas H39. Se evitó repetir la campaña completa.

## Las once puertas H-11

| Puerta | Estado individual |
| --- | --- |
| 1. Marcadores privados en cada superficie | Parcial. F4 pasa en fixtures, incluidos objetos inalcanzables, bundle y errores. Faltan datos históricos, sidecars y el transporte real. |
| 2. Auditoría independiente de autoridad y semántica | Abierta. H39 revisó el diseño y el aislamiento. Roles operativos, autoridad de fuentes y semántica real pendientes. |
| 3. Revocación integrada con CAS y lease | Parcial con bloqueantes H39-02 a H39-05. El CAS local resiste revisiones y lease vencido dentro del diario. |
| 4. Retención, migración, roles y exposición | Parcial. Retención y purga locales. Restauración incompleta y escrituras de registro sin autenticación. Infraestructura real no evaluable. |
| 5. No publicar P1 real antes del cierre | Respetada. Toda validación H39 es sintética y conserva la ausencia de autorización. |
| 6. Vía legacy cerrada | Satisfecha en el candidato. Inventario de filas históricas y versión efectiva remota no evaluables. |
| 7. Outbox privado fuera de clinic_proposals | Parcial. Modelos inactivos y diario privado de fixture. Falta continuidad de restauración y operación autorizada. |
| 8. Gate de publicación sobre base y head | Pendiente de F5. F4 comprueba base y evidencia de fixture. |
| 9. Ejecutor aislado con Git mínimo | Pendiente. Adaptador bare local sin credenciales de publicación. |
| 10. Ausencia de cron y vía alternativa | Satisfecha en el candidato. Pruebas de ausencia de scheduled/cron y escritor retirado. Producción fuera de alcance. |
| 11. Auditoría independiente del camino completo | Parcial. H39 cubre el candidato F4. F5 y el camino extremo a extremo con autoridad real siguen pendientes. |

## Correcciones requeridas, en orden

1. H39-02 y H39-03. Definir respaldo y restauración de expediente, registro y diario con identidad de almacén, comprobación de continuidad y estado no despachable ante historia parcial. Validar pérdida del diario tanto antes como después de un efecto observado.
2. H39-01. Hacer que la unicidad por campo sobreviva a retiros, sustituciones, clear y restauración. Una aprobación sustituida requiere un acto editorial explícito para volver a quedar vigente. Probar que toda historia aceptada por la escritura también es restaurable.
3. H39-04 y H39-05. Conservar desaparición o incompatibilidad observada del testigo, divergencia de base y fallos de compensación. Exigir recuperación conservadora cuando una transición crítica no tiene confirmación durable. Probar ABA, pérdida de respuesta al compensar y revocación durante recuperación. Preservar refs y objetos ajenos.
4. H39-06. Hacer serializable el reemplazo del registro propio usando una precondición de revisión o definir una operación explícitamente aditiva con otro contrato. Mantener la permanencia de 0003.
5. H39-07. Reclasificar D15 con evidencia y exigir el caso de respuesta incoherente en la batería focalizada. Registrar los cuatro supuestos de equivalencia y las guardas ausentes detectadas por H39.
6. Repetir aceptación con Node 24, Git/reftable, Miniflare, las sondas H39 invertidas para cada corrección y CI del SHA exacto. Revisar el ADR previo a F5 inactivo y conservar H-11 abierta y authorization: not_granted.

## Anexos y reproducción

- [Instrucciones de reproducción](h39/reproduccion.md)
- [Sondas originales](h39/sondas.test.mjs)
- [Matriz de invariantes](h39/matriz-invariantes.md)
- [Matriz de los siete hallazgos](h39/matriz-hallazgos.md)
- [Estado de las once puertas H-11](h39/puertas-h11.md)
- [Índice de evidencias](h39/evidencia/README.md)
