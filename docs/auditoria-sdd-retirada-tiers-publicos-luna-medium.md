# Procedencia de la revisión de la especificación

La copia local de la auditoría «luna-medium», fechada el 18 de septiembre de 2026 en Costa Rica, registra un veredicto histórico **PASS** para el diseño de esa revisión, tras una primera evaluación **FAIL**. La copia registra además un **PASS** para una implementación local posterior y un pendiente P2 por el estado inicial del catálogo, con 112 sedes como desconocidas. Estos veredictos corresponden a las revisiones examinadas en aquella sesión. No se pudo verificar en Git el commit exacto de la revisión histórica.

La reconstrucción versionada el 29 de noviembre se apoyó en las enmiendas de los issues. Sus huellas se conservan a continuación. [Issue #46](https://github.com/Gunz-cop/Vet24-cr/issues/46)

dcb4041cdd610c540f3edcc1c433854ef9be1cec0d01b378e196b5884adc700e  docs/sdd-retirada-tiers-publicos.md
468ffc6c6754a9d0aad8e93f0a956bb353ffda0e5191668afc3b5b2ef6b741b6  docs/tiers-emergencia.md

## Versión nueva pendiente de auditoría independiente

- Documento [docs/sdd-retirada-tiers-publicos.md](https://github.com/Gunz-cop/Vet24-cr/blob/fa5a0227b29ab5050948518ad69cfe2bfff3be70/docs/sdd-retirada-tiers-publicos.md)
- Commit `fa5a0227b29ab5050948518ad69cfe2bfff3be70`
- SHA-256 `4a2037ea513d79aeccb2853e25523d822a925ca05c40b8220b86d920955c38ea` calculado sobre los bytes exactos del archivo en ese commit.

La revisión incorpora las decisiones del dueño del 11 de diciembre de 2026. Está diseñada, pendiente de auditoría independiente y de aprobación del dueño para implementación.

## Auditoría independiente del 12 de diciembre de 2026

**Veredicto:** «aprobado con 2 cambios».

**Revisión auditada:** `fa5a0227b29ab5050948518ad69cfe2bfff3be70`, SHA-256 `4a2037ea513d79aeccb2853e25523d822a925ca05c40b8220b86d920955c38ea`.

1. Usar el horario de la guardia de 24 horas por llamada como base de la proyección de #32 cuando `after_hours_call` está confirmado. La guardia puede quedar `OPEN` de noche aunque la puerta esté cerrada. Debe aparecer en el filtro de abiertas y en SOS si es compatible, con «Llama antes de ir». El horario presencial se muestra aparte.
2. Añadir la regresión de Gocha. La puerta cerrada puede coexistir con el teléfono nocturno. Con guardia confirmada, la modalidad se muestra como 24/7 por llamada con «Llama antes de ir». La recepción presencial conserva su propio horario.

**SDD tras aplicar ambos cambios:** [`5b64fcab6e37b7909d2b9c602db1d15eba742bae`](https://github.com/Gunz-cop/Vet24-cr/blob/5b64fcab6e37b7909d2b9c602db1d15eba742bae/docs/sdd-retirada-tiers-publicos.md), SHA-256 `31dacf7b945be6cff3c2d2c9c944017faa9aeb8a2ecb3b1819ff84268480d89f` sobre los bytes exactos del archivo en Git.

La aprobación para implementación corresponde al dueño.

Aprobado para implementación por el dueño el 11 de diciembre de 2026 (hora de Costa Rica).
