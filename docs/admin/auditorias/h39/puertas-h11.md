# H39 · Las once puertas H-11

[Informe completo](../h39-auditoria-independiente-f4.md)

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
