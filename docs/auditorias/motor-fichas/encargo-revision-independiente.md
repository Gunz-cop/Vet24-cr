# Revisión independiente solicitada — deuda y evidencia (P1)

**Estado: implementación candidata, no aprobada ni desplegada.** Referencia del núcleo de deuda: `2d963f80ef2b03f58fb1495912283c17ddaac377`; lector de evidencia: `8d0a81e0b95b471f85b45c42a467c2a5dfde100b`; endurecimiento: `9c446960924c35c2e33eefabb53f0b87c8b45099`. Auditar el HEAD de #53 con su SHA exacto y revisar la CI correspondiente. Este encargo puede ejecutarse por otro agente en una rama separada o solo lectura.

## Encargo

Contrastar el código con los requisitos normativos de #28 (§3.2, §12.7) y el plan actualizado. Buscar contraejemplos, no limitarse a revisar las pruebas existentes. No modificar producción, fichas ni la rama compartida; entregar severidad, referencia exacta de archivo/línea, reproducción mínima y corrección propuesta. Distinguir requisito incumplido de trabajo conscientemente pendiente.

- Deuda: ausencia/duplicados, precisión temporal, hash LF y blob exacto, cambios concurrentes, merge-base explícita, ampliación/prórroga, eliminación válida, clasificación por campo y separación de URL normalizable vs peligrosa. Revisar el test Git real y proponer pruebas de bootstrap. No admitir flags de bypass. El bootstrap dedicado, su aprobación manual y la activación obligatoria en CI (checkout fetch-depth:0, base explícita) siguen pendientes; no aprobar el gate como operativo antes de ello.
- Evidencia: compatibilidad F1 v1/v2 y con el lector actual del panel; tratar cualquier documento como datos, no autoridad. Revisar campos desconocidos, referencias, identidad/sucursal, alcance, vigencia, procedencia de copias, fuentes rechazadas/inaccesibles y conflictos. No dar por hecho que un sidecar sin campos privados explícitos es seguro: los valores arbitrarios, URLs, notas y texto libre requieren validación de escritura y privacidad adicional. Las propuestas escalares son candidatas, no hechos confirmados.
- Integración: no activar escritura v2 ni derivación de flags hasta probar lector/editor/API/runner y frontera privada/publicable. No modificar el contrato público de urgencias bloqueado por #46. Separar revisión de #46 (auditoría normativa independiente) de esta auditoría técnica.
- Reporte: veredicto sobre cada módulo, bloqueadores, pruebas ejecutadas, SHA y pendientes. No cerrar issues ni aprobar bootstrap; el mantenedor decide.

