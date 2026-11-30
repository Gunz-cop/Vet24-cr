# H26.5d — H26.4-03: resolución explícita de hallazgos negativos

Base `57b80b145fb35407af238519ad3288d0b6242113`, CI #191 success (410 unitarias, 4 Worker, 110 E2E, 11 omitidas). Política conservadora: un hallazgo confirmado `wrong_branch`, `unrelated_content` o `expired_domain` en el historial de la misma sede, campo, snapshot y href exacto impide conservar el enlace en una nueva propuesta, incluso cuando caduca, se revoca o lo sucede una revisión inconclusa. Solo una última revisión positiva vigente, retirada explícita del enlace o sustitución por destino independientemente revisado permite avanzar. Si caduca o se revoca esa resolución positiva, vuelve el bloqueo. No convierte una revisión negativa en retiro permanente; los retiros explícitos conservan su alcance transversal a snapshots. Las revisiones temporales permanecen ligadas al snapshot; una nueva base requiere la política separada de revalidación y retiro, no se introduce una prohibición histórica global. Se comunica un código diagnóstico cerrado sin exponer historial o valores.

## Atomicidad

La consulta de última revisión añade un indicador de existencia de hallazgo negativo en su historial exacto, usando el mismo índice de clave de revisión. Se incluye en la observación SQL CAS, la comparación del inspector y el digest del recibo. Dominio del recibo cambia a `vet24:proposal-links:exact-rows:v2`: recibos previos no se reutilizan; nueva intención y aprobación manual si fuese necesario. No cambia esquema D1 ni se abre escritor.

## Validación

Seis contrapruebas nuevas: los tres hallazgos en vencimiento exacto y cambio de otro campo, retirada/sustitución, sucesores inconclusos y revocados, resolución positiva y su caducidad, aislamiento de snapshot y retiro permanente, presentación cerrada de diagnóstico. Reproducir `node --test --test-name-pattern=H26.4-03 tests/unit/editorial-authorization.test.ts tests/unit/link-diagnostic-view.test.ts`. CI del incremento pendiente; no se ejecutó suite local completa aquí. La política de resolución vigente es deliberadamente conservadora y no acredita la realidad del destino. H-11 abierta, piloto bloqueado, producción intacta. Pendiente H26.4-04.
