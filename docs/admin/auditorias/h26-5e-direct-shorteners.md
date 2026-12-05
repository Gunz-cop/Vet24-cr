# H26.5e — H26.4-04: separación entre destino directo y acortador

Base `9141006008fb3d642b6dd272cc8797b1d141ce99`, CI #192 success. Se incorpora un clasificador puro de hosts de acortadores conocidos, con comparación de límites DNS, normalización de mayúsculas y punto final. Incluye Linkzip y otros once dominios explícitos. La revisión ordinaria `matched_branch` no autoriza un destino directo de dichos hosts; el diagnóstico bloquea incluso conservación de un alias histórico directo, sin borrarlo. La retirada explícita y la sustitución por destino directo revisado siguen posibles. Se rechaza la escritura de nuevas revisiones positivas ordinarias de alias, pero se mantiene registro de redirección y retiro. El outbox y proyector rechazan parches con alias directos; CLI excluye destinos conocidos para impedir reacortamiento. Los alias legítimos del caché y las fichas existentes no se modifican. No se cambia esquema ni dominio del recibo: toda transición sintética vuelve a ejecutar la política; las intenciones históricas incompatibles quedan bloqueadas y requieren reconciliación manual.

## Validación

Seis contrapruebas nuevas: núcleo de revisión, diagnóstico con/sin caché y retirada, proyección, D1 con aprobación histórica simulada, outbox sin persistencia, CLI sin llamada. Reproducir `node --test --test-name-pattern=H26.4-04 tests/unit/clinic-link-review.test.ts tests/unit/proposal-link-review.test.ts tests/unit/project-reviewed-link-patch.test.ts tests/unit/editorial-authorization.test.ts tests/unit/link-publication-outbox.test.ts tests/unit/linkzip-privacy.test.ts`. CI pendiente; suite completa no ejecutada localmente aquí.

## Límites y siguiente

Lista explícita no exhaustiva: no detecta acortadores personalizados o redirecciones desconocidas. El futuro servicio de revisión deberá verificar destino efectivo y cadena de redirecciones; autorización específica de alias no implementada. No se contactó al proveedor, no se tocaron fichas, caché, main ni producción. H-11 abierta y piloto bloqueado. Tras CI verde, revisión focalizada de los cuatro P2 y contención P1, no nueva auditoría integral; retomar desarrollo funcional independiente sin persistencia real. H26.4-06 sigue limitación operativa.

## Ajuste CI #193

CI #193 (`46536527002`) aprobó build y falló en `npm run check`: cuatro errores TS2345 en una sola prueba debido a la inferencia de una unión de mapas vacío y poblado, que introducía una clave opcional con valor `undefined`. Se tipa explícitamente la colección de fixtures como mapas readonly de strings, sin casts ni cambios de expectativas, código funcional o controles de seguridad. Las pruebas de ejecución no llegaron a correr. CI de corrección pendiente.
