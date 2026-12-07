# ADR-F4-003 · Reconciliación D1↔Git sobre fixtures

**Estado.** Implementado para F4.2 en D1 local/Miniflare y repositorios Git SHA-1 bare con reftable. Toda respuesta conserva `authorization: 'not_granted'`. H-11 sigue abierta.

**Base.** H37, `cc1c76d159c56503b37aace8358df866daa91941`. Se aplican [ADR-F4-001](adr-f4-001-nucleo-puro-y-puertos.md), [ADR-F4-002](adr-f4-002-persistencia-d1.md) y la [frontera privada](../frontera-publicacion-privada.md).

## Intención y alcance

El llamador de fixture conserva un UUID v4 por intento lógico. D1 reserva una fila por identidad aleatoria de repositorio temporal y exige unicidad global del UUID. Liga el intento al id y revisión del expediente, sede, revisión del registro, commit y blob de base, y hashes del blob, árbol y commit esperados. La ref deriva del UUID con el dominio del planificador simulado. Una petición con distinto UUID, expediente o sede sobre el mismo fixture encuentra conflicto. Cambiar de intención requiere otro fixture. El journal conserva la fila y todos sus eventos durante la vida de la base de pruebas, independientemente del límite de 1024 confirmaciones del expediente.

El adaptador Node crea un directorio temporal y un repo bare sin remotos. Al reabrir comprueba su localización, identidad de fixture, formato local y ausencia de remotos y alternates. El puerto divide `stage` en `stageObjects` y `stageRef` para que el diario registre los dos efectos de forma independiente. El planificador de objetos produce los bytes canónicos de cada árbol. El adaptador verifica la base viva, manifiesto completo, archivo regular, ruta y hashes. Escribe los bytes del plan con Git y compara cada resultado mediante lectura del objeto. Mantiene fijo el mensaje y la identidad del commit. El plan de PR es metadato sintético en memoria.

## CAS y máquina de estados

Las escrituras del diario y su evento comparten un lote D1. Cada mutación compara versión, estado y generación. La concesión incrementa la generación y toma el reloj SQL en la propia sentencia. Las transiciones en curso exigen un lease vigente. Cuando una transición concede capacidad de escritura o confirma una coincidencia, la misma sentencia exige el expediente vigente con la revisión reservada y la revisión observada del registro. Las lecturas del expediente usan la verificación de integridad de H37. El registro conserva las restricciones de solo anexión de sus escritores de fixture.

| Estado persistido | Significado y transiciones |
| --- | --- |
| `prepared` | Intención sin despacho. Un ejecutor con lease puede revalidar y pasar a `writing_objects` o detener por contradicción. Un sucesor puede tomar una intención cuyo ejecutor salió antes de empezar. |
| `writing_objects` | Pueden existir objetos sueltos. Antes de cada escritura se releen base, expediente, registro y lease. Puede pasar a `objects_verified` tras verificar todas las escrituras. La recuperación observa y queda en `reconcile_required`. |
| `objects_verified` | Git verificó los objetos del plan. La ref sigue pendiente. El ejecutor inicial puede reservar `ref_pending` mediante CAS. La recuperación solo observa. |
| `ref_pending` | Checkpoint duradero antes de enviar Git. El ejecutor que recibe la transición confirmada obtiene un único despacho. Todos los sucesores únicamente observan. |
| `verified` | Coincidieron el testigo, la ref y los objetos mientras la intención seguía vigente. Cualquier consulta posterior vuelve a comprobar las condiciones y puede retirar esta confirmación. |
| `stopped` | Contradicción observada antes de efectos. Estado terminal del intento. |
| `reconcile_required` | Cuarentena privada. Puede confirmar por observación si reaparece evidencia positiva completa y la intención sigue vigente. Una divergencia observada con testigo o una invalidación del expediente/registro mantiene la cuarentena. |

Una respuesta incierta del diario al reservar el despacho jamás habilita el envío. El sucesor observa el último checkpoint que D1 confirmó. Un lease ocupado responde `busy`, y la observación posterior a su vencimiento usa una generación nueva. La compensación es el retiro condicionado de la confirmación en D1 mediante CAS de esa generación. Preserva refs y objetos de Git, incluso si el valor actual coincide con la ref propia. Una actualización ajena puede haber reutilizado ese mismo SHA. El propietario del fixture elimina el repositorio completo al terminar la prueba.

## Evidencia de referencia y ventana de revocación

La transacción Git `update-ref --stdin` con reftable verifica la ref base y crea, bajo precondición de ausencia, la rama de fixture y un testigo bajo `refs/vet24-fixture-receipts/`. La política más estrecha de H38 admite creación de rama solamente. Una ref ocupada se conserva. El testigo positivo y la ref del plan se leen juntos, y la reconciliación vuelve a observar los hashes después de reproyectar, verificar objetos y antes del CAS final. Una ref ausente, distinta o coincidente sin testigo deja incertidumbre. Un testigo coincidente con ref distinta acredita un efecto anterior y evidencia divergencia. En ausencia de acceso a D1 o Git, se conserva el último checkpoint verificable y se devuelve `reconcile_required`.

La prueba de revocación pausa el ejecutor con `ref_pending` ya confirmado, registra una decisión de rechazo en D1 y permite que Git continúe. Git crea la rama y el testigo. El CAS final detecta la revisión del expediente cambiada, conserva ambos efectos como evidencia y persiste `reconcile_required`. Otra prueba deja vencer el lease con un ejecutor vivo en el mismo punto. El sucesor solo observa y el ejecutor anterior todavía puede causar el efecto físico. Su generación carece de capacidad para confirmarlo en D1. Una generación D1 solo da fencing dentro del diario. Entre la última guarda D1 y Git existe una ventana inevitable en este diseño. También existe una ventana entre la última observación Git y la confirmación D1. H38 carece de transacción distribuida o de autoridad común de fencing.

## Cambios compartidos del expediente

- Un retiro 0003 de `href` exacto sin el valor original bloquea aprobaciones de todo el campo de la sede. El hash exacto no permite distinguir una variante equivalente de otra URL. Los retiros por host mantienen su comparación normalizada.
- El dominio reserva 128 bytes del límite D1 de 1 MiB. Los candidatos que no caben se cuentan como omitidos. Si un hallazgo validado desborda ese presupuesto o la reserva de entradas, se confirma un bloqueo de capacidad sellado que sobrevive a respaldo y restauración. El mismo tratamiento se aplica al rechazo explícito que no cabe. Una anexión negativa que activa el bloqueo sin registrar una entrada devuelve `capacity_blocked`. Las filas auténticas anteriores por encima del presupuesto activo ya se tratan como saturadas. El almacenamiento conserva sus validaciones de tamaño.
- Cada propuesta privada lleva la revisión del registro de la misma vista que aportó el expediente. Git recibe únicamente el plan derivado de la proyección pública. El expediente, registro, auditoría y diario permanecen en D1.

## Garantías observadas y límites

Se ejercitó reftable local con Miniflare y claves públicas de fixture. La persistencia frente a reinicio usa reapertura de la misma base y del mismo directorio. Las pruebas inyectan cortes de respuesta y excepciones en checkpoints. Quedan fuera cortes de energía, restauración coordinada de ambos almacenes, acceso arbitrario al directorio Git o a la base, y manipulación del testigo por otro proceso. La comprobación de marcadores es una defensa adicional, y la garantía principal depende de la proyección y de que la base se declare sintética y pública al construir el fixture. Un ABA sin observación intermedia en Git puede dejar el mismo SHA. Preservar cualquier ref ajena y mantener el uso estrictamente sintético evita inferir propiedad a partir de ese SHA. Véanse la [matriz y el encargo H39](../auditorias/h38-f4-2-git-reconciliation.md).
