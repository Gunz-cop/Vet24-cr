# Hito 25 — resultados de auditoría independiente y remediación

Auditoría suministrada por el propietario: SHA c0cce7ba7d553baa6a1bcdd93422cdfc5d06c8a9; base d48cef6c1709fca1c75314962f48ee2971ff7bd7; 92 commits, 168 archivos. Dictamen: simulación aislada apta, piloto real bloqueado, H-11 abierta. Sin P0 ni exposición efectiva confirmada. Estado desplegado, Access, credenciales, D1 y reglas GitHub no verificados. Codex reportó 339/339 unitarias, 3/3 Worker, 110 E2E y 11 fixme; CI #175 del candidato también success. Logs locales del auditor no disponibles en este entorno.

| ID | Prioridad | Hallazgo | Estado |
| --- | --- | --- | --- |
| A25-01 | P1 | Cron legacy envía evidencia y Markdown a Git antes de PR, sin rol revalidado | Remediación candidata: retirar writer y cron; CI pendiente; producción no verificada |
| A25-02 | P1 | Adopción de refs/PR divergentes y CAS posterior a efectos | Ruta legacy retirada en candidato; futuro escritor requiere conciliación y nueva auditoría |
| A25-03 | P2 | Inspector no recalcula todas las huellas | Pendiente |
| A25-04 | P2 | Lease puede preceder a aprobación | Pendiente |
| A25-05 | P2 | Lecturas de diagnóstico sin límites de memoria/plazo homogéneos | Pendiente |
| A25-06 | P3 | Diagnóstico de ausencia/resultado incierto ambiguo | Pendiente |

## Contención operativa pendiente, no ejecutada

Si el Worker desplegado conserva cron y credenciales con escritura, el riesgo P1 sigue latente incluso con ADMIN_ENABLED=false. El propietario debe verificar la configuración desplegada y retirar/restringir la capacidad de escritura y detener el cron legacy mediante un cambio operativo autorizado y verificado. No copiar secretos ni payloads, no aplicar migraciones, borrar objetos, reanudar cola ni desplegar esta rama como parte de la remediación de código. Inventariar únicamente por conteos, con acceso privado autorizado (consulta de solo lectura):

```sql
SELECT status, stage, COUNT(*) AS total
FROM clinic_proposals
GROUP BY status, stage
ORDER BY status, stage;
```

Conciliar por separado filas con ramas, blobs o PR previos mediante inspección privada autorizada, incluida posibilidad de blobs huérfanos. No divulgar evidencia. No declarar exposición real sin pruebas. Ningún historial se elimina. La API puede seguir almacenando propuestas privadas, pero no habrá procesamiento automático en el candidato; interfaz/estado de intake deberán tratarse antes de habilitarlo. El escritor nuevo sigue sintético. No autorizar piloto hasta cerrar H-11 y repetir auditoría sobre SHA validado.

## Hito 25.2 — lease condicionado a aprobación exacta

CI #176 (46360422959) success: 337/337 unitarias, 4/4 Worker, 110 E2E, 11 omitidas. La reducción del conteo de unitarias respecto a #175 refleja sustitución de pruebas del escritor retirado, no fallos. A25-04: CAS de claim exige intención exacta y decisión activa no revocada en la misma sentencia SQL; falta de aprobación deja ready/version intactos, expiración solo mueve a hold; no otorga permiso para publicar. Tres pruebas nuevas: ausencia, revocación y carrera antes de CAS; fixtures legacy leased se construyen explícitamente en D1 local. CI propia pendiente. Consulta Cloudflare de solo lectura: Worker vet24-cr conserva cron cada minuto, ADMIN_ENABLED=false, GITHUB_TOKEN ausente en listado de secretos y ningún binding GITHUB_ en settings; binding DB corresponde a D1 configurada; consulta agregada a clinic_proposals retorna no such table. Prerrequisitos del escritor legacy ausentes en configuración observada; no demuestra ausencia histórica de exposición ni permisos de otras credenciales. No se recuperaron payloads ni valores de secretos. No cambios en producción, no retirar cron sin cambio operativo autorizado. H-11 abierta, piloto bloqueado. Siguientes A25-05 (límites de lectura), A25-03/06 (inspector y reconciliación), reauditoría.

## Hito 25.3 — A25-05: lecturas GitHub acotadas

CI #177 (46361552201) del lease success. Nuevo helper bounded-github-read.ts: GET sin redirects, plazo por consulta de 5 s y presupuesto compartido de 10 s para commit, ficha (fallback mdx solo 404) y cache; máximo de 1 MiB de respuesta decodificada antes de copiar/parsear, Content-Length anticipado, buffer fijo y cancelación al exceder límite o plazo; UTF8 estricto. El flujo legacy de verificación de fuente también usa el helper. Se mantienen validaciones de cache/blob y respuestas cerradas sin contenido remoto en errores. Cinco pruebas unitarias de stream, timeout, límites y parseo; integración Worker con respuestas grandes y redirecciones para las tres consultas. CI propia pendiente. Límites elegidos conservadoramente; un commit/metadata legítimo superior al límite se rechaza, no se pagina ni reintenta. El límite aplica a acumulación propia, no garantiza tamaño máximo de un chunk ya entregado por transporte ni un plazo de toda la operación D1/CPU. No cambios en producción, no habilita Git ni piloto. H-11 abierta. Siguiente A25-03/06: inspector y semántica de reconciliación, reauditoría.

## Hito 25.4 — A25-03 y A25-06: verificación y diagnóstico de reconciliación sintética

CI #178 (46408207191) success. Inspector exige ahora fuente/cache comprometidos, autoridad de fixture y reloj; usa el mismo planificador puro de efectos del diario, revalida aprobación/proyección y compara las huellas de cada etapa verificada, no solo su formato. Relee diario/estado/decisión desde primary tras recalcular, rechaza cambios observados y lease vencido. Resultado positivo se denomina synthetic_prefix_matched/synthetic_complete_matched: coincidencia de plan sintético, no acreditación de efectos Git ni permiso de reanudar. Distingue no_journal_observed (ausencia observada, no evidencia de que no se intentó reserva), prepared (reserva sin confirmación), quarantined (cuarentena), digest_mismatch, verification y observation_changed. Una confirmación persistida con respuesta perdida puede coincidir con el plan, pero no acredita recepción de respuesta; operador conserva incertidumbre y no hay reparación, adopción o retry automático. Cuatro pruebas nuevas: corrupción de cada etapa, cache/rol alterados, respuesta de confirmación perdida y cuarentena, reserva fallida sin fila. CI propia pendiente. El planificador compartido no es una verificación independiente de su algoritmo; tampoco autentica observaciones remotas, elimina carreras posteriores a la lectura ni demuestra integridad ante atacante con control total de D1/fixture. Diagnóstico no escribe. Tras CI propia congelar SHA y solicitar reauditoría adversarial de los seis hallazgos, incluyendo controles retirados y pendientes de piloto. H-11 abierta, escritor real no habilitado, producción no modificada.

## Hito 25.5 — segunda auditoría y contención de recepción legacy

Auditoría independiente aportada por el propietario sobre f5b5fce5243362a79f110645cc550d7033322468 (CI #179 success: 349/349 unitarias, 4/4 Worker, 110 E2E, 11 omitidas, sin flaky). A25-01/02/03/05/06 verificados; A25-04 parcial por caducidad entre lectura y CAS. Sin nuevos P0/P1 confirmados. Logs locales del auditor no accesibles en este entorno. Dictamen: apto sintético, integración como contención/código inactivo condicionada a retirar intake legacy, piloto bloqueado, H-11 abierta. A25-R2-01 P2: clock de base en CAS y resultado vigente, pendiente. A25-R2-02 P2: alta/reintento sin consumidor, remediación candidata en este incremento: POST devuelve 410 LEGACY_PROPOSALS_RETIRED antes de leer body, reservar idempotencia, mutar D1 o consultar Git; operación histórica conserva status, etapa y error, retryable=0 e historicalRetryable y processing=legacy_retired; se deshabilitan botones y eliminan handlers de envío permanente en alta/edición (borrador local sin formulario HTTP), sin afectar diagnóstico/alerta temporal. Pruebas de Worker sustituyen expectativas 202 por 410, marcador sintético, filas/idempotencia/rate buckets intactos y cero nuevas consultas Git; lectura histórica preserva diagnóstico. A25-R2-03 P2: revisión del recibo en observación final y límites temporales del diario, pendiente. A25-R2-04 P3: salida condicional de URLs/títulos y logs de Linkzip, pendiente; usar build:no-shorten para investigación. CI propia pendiente. No cambios de producción ni migraciones; el riesgo histórico, configuración desplegada, permisos efectivos y futura frontera de escritura siguen sin acreditar. No fusionar ni habilitar piloto hasta revisión correspondiente.

### 25.5 — corrección de expectativa CI

CI #180 (46417179096): check y unitarias correctos, Worker 3/4; el fixture esperaba 410 incluso para JSON malformado, pero guardAdmin conserva la validación previa y devuelve 422 INVALID_BODY. Se corrige la expectativa, no se relaja middleware ni se modifica el código productivo. Los POST válidos deben devolver 410 y ambos deben dejar D1 intacta y no consultar Git. E2E no ejecutadas en #180; nueva CI pendiente.
