# H26.5a — Contención del P1 H26.4-05

Base auditada: `8b8f7ecdb643042292884f063b2aa9d05a4d584a`, CI #187 success, 392 unitarias, 4 Worker, 109 E2E iniciales + 1 flaky resuelta, 11 omitidas. La auditoría independiente comunicada por el propietario reportó 0 P0, 1 P1, 4 P2, 1 P3; GO condicionado para desarrollo funcional aislado, no piloto. No se reprodujo toda la suite en este entorno.

## Cambio

Inventario Git remoto recursivo, no truncado, de SHA auditado y base común `d48cef6c1709fca1c75314962f48ee2971ff7bd7`: cero entradas en `research/`. Se congela explícitamente el namespace `research/clinics` con inventario vacío. El gate de CI lee únicamente el árbol del commit, no el contenido de evidencia; rechaza cualquier entrada en el namespace (incluidos directorios anidados, symlinks y gitlinks), y rechaza un root research no directorio. Conserva el helper de formato v1/v2 para compatibilidad, no autorización. No imprime nombres arbitrarios, valores ni blobs. No cambia el esquema ni el lector. Se permiten metadatos ajenos a ese namespace: esto no es un scanner global de privacidad. Seis tests sintéticos de repositorios Git locales; CI pendiente. Reproducción: `node --test tests/unit/sidecar-freeze.test.ts` y `node scripts/clinics/check-sidecar-migration.ts HEAD`.

## Límites

El gate existente corre en CI después del push: no impide exposición previa en Git, ni controla rutas ajenas, historial, artefactos, modificaciones del propio gate ni permisos reales. H-11 abierta; sin nuevo escritor, sin migraciones, sin cambios remotos de producción. Piloto bloqueado. No persistir evidencia real. Pendientes H26.4-01/02/03/04 (reloj inspector, contrato cache, negativos vencidos y alias directos); H26.4-06 limitación operativa documentada. Informes futuros en docs/admin/auditorias/, solo resumen y enlace en chat.
