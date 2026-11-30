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
