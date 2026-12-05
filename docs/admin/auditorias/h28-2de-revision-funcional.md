# H28.2d/e — Remediación funcional de transporte y cruces por sede

Base revisada: 28befbd7deb74e3cd572f06705f05381c3bd5be9 (PR #63, CI #205).
[Auditoría H27 original](https://github.com/Gunz-cop/Vet24-cr/blob/84377ea3ef7ea84bde2f7ecbb269e43c3caadf77/docs/admin/auditorias/h27-revision-independiente.md).
Sin integración ni despliegue, sin consultas a clínicas, D1 remota, credenciales, cambios de catálogo o activación del piloto.

| Hallazgo | Corrección candidata | Límite |
| --- | --- | --- |
| A27-05 | El mismo grupo de host comparte Retry-After entre el dominio sin prefijo y su alias www; otros subdominios permanecen separados. | Es una política de coordinación, no una afirmación de que ambos sitios sean equivalentes o pertenezcan al mismo propietario. |
| A27-06 | El lote falla antes de la primera solicitud si repite un recurso exacto o supera ocho solicitudes planeadas por grupo. El transporte revisado limita a ocho intentos por grupo por instancia y exige un segundo tras cada intento terminado, medido con reloj monotónico, antes de iniciar DNS. | No se reutiliza el contenido entre sedes. No hay cola, reintentos automáticos ni estado compartido entre procesos; un futuro operador debe mantener una única instancia por corrida y respetar políticas más estrictas de la fuente. |
| A27-07 | Tras abortar se espera hasta 250 ms a que se resuelva o rechace el adaptador. Si no termina, se cierra la corrida: la primera solicitud y las siguientes no generan evidencia y no se inicia otra llamada, incluso en otra sede. Una cancelación explícita conserva su código. | Un adaptador que ignore la señal puede seguir activo fuera del control del orquestador. Las pruebas de contrato comprueban por separado el cierre de socket TLS local, el límite de bytes y que no se sigan redirecciones. |
| A27-09 | El resultado interno de lote marca `cross_branch_candidate` si un candidato de web, Facebook o Instagram coincide con un valor vigente o candidato de otra sede del lote. No modifica los valores, decisiones editoriales ni el informe público. | La coincidencia indica revisión, no titularidad. No hay inventario de baselines de sedes fuera del lote ni cambios de publicación. |

A27-01 a A27-04 y A27-08 ya tenían remediaciones en la base; se conservan sus regresiones. Para todos los A27, distinguir «corrección probada» de «cerrado por revisión independiente». No cambiar el dictamen de piloto o publicación a partir de pruebas sintéticas.

## H-11 y #46

En el SHA base inspeccionado, el runner legacy es un stub inerte y el Worker no programa su ejecución; no hay switch para reactivarlo. El contrato histórico explica por qué se retiró; no prueba por sí solo qué binario está desplegado. El reemplazo sigue simulado. H-11 no se cierra sin un diseño y una comprobación independientes del expediente privado y sus permisos/retención, de la revalidación antes de cada efecto Git y de que ningún marcador privado aparezca en cuerpos de solicitud, objetos, logs o rutas alternativas. No habilitar el escritor ni el piloto con este parche. El issue #46 sigue separado de estos A27 y condiciona la migración pública de urgencias.

## Validación local

Node 24: 47/47 pruebas focalizadas (incluye TLS en loopback), 32/32 escenarios sintéticos, lote y 7/7 escenarios de contactos adicionales; gate sintético aprobado. `npm run check` terminó con cero errores y cero advertencias. `node scripts/admin/check-runtime-boundary.mjs` pasó para los 268 archivos de fuente. El build completo no se validó en este entorno: el inspector de Cloudflare no pudo enumerar las interfaces del sistema, por lo que no se ejecutó la integración de Worker compilado. Esta evidencia no cubre producción.
