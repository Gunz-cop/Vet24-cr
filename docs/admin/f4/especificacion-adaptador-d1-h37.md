# Especificación del adaptador D1 del expediente privado (para H37)

- **Estado:** especificación de H36, **implementada en H37 sobre D1 local/Miniflare**. Las desviaciones y añadidos están en [ADR-F4-002](adr-f4-002-persistencia-d1.md):
  - manifiesto de filas en la cabecera;
  - retiros por marcas con compatibilidad 0003;
  - `protected: null`;
  - guarda de registro;
  - auditoría dentro del lote;
  - registro de confirmaciones y `committed`;
  - testigo de retroceso;
  - migración privada fuera de `migrations/`;
  - límite de 1 MiB del cuerpo.

  El esquema efectivo es `scripts/clinics/dossier/migrations/0009_private_dossier.sql`, no el borrador de §1. Nada se aplicó en remoto.
- **Depende de:** [contrato](contrato-dossier-store.md) y [ADR-F4-001](adr-f4-001-nucleo-puro-y-puertos.md).
- **Criterios de aceptación de referencia:** H35 §6.2.

## 0. Restricciones de H37 (heredadas, no negociables)

- Solo Miniflare o D1 local. La migración nueva es **no aplicada en remoto**. No hay escritura en D1 remota ni binding nuevo en el `wrangler.toml` de producción.
- `authorization: 'not_granted'` es invariable. Sin `publish_links`, sin `scheduled` ni cron, sin claves reales, sin adquisiciones ni datos reales. H-11 sigue abierta.
- El adaptador implementa **solo** `DossierStorage`, más los adaptadores de `TrustedClock`, `IntegrityPort`, `ProtectionRegistry` y `AuditSink`. **Ninguna regla de negocio:** el núcleo (`core.ts`) y el servicio (`service.ts`) no cambian.
- El adaptador no puede quedar alcanzable desde `src/**` ni desde el bundle. `npm run check:engine-boundary` y `check:engine-bundle` deben seguir en PASS. Si el adaptador vive en `src/lib/` por necesidad del Worker, la frontera debe ampliarse con una lista explícita y un control negativo.

## 1. Esquema propuesto (migración nueva, p. ej. `0009_private_dossier.sql`)

```sql
-- Cabecera única: versión global, reloj aceptado y contadores, sellados.
CREATE TABLE dossier_head (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL CHECK (typeof(version)='integer' AND version >= 0),
  last_time INTEGER CHECK (last_time IS NULL OR typeof(last_time)='integer'),
  counter_dossier INTEGER NOT NULL CHECK (counter_dossier BETWEEN 0 AND 65535),
  counter_entry INTEGER NOT NULL CHECK (counter_entry BETWEEN 0 AND 65535),
  seal TEXT NOT NULL CHECK (length(seal) = 64 AND seal NOT GLOB '*[^0-9a-f]*'),
  key_id TEXT NOT NULL
);
-- Una fila por expediente: cuerpo canónico (JSON del núcleo) y su sello.
CREATE TABLE dossier_rows (
  dossier_id TEXT PRIMARY KEY CHECK (dossier_id GLOB 'dos-[0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 160 AND slug NOT GLOB '*[^a-z0-9-]*'),
  revision INTEGER NOT NULL CHECK (typeof(revision)='integer' AND revision >= 1),
  body TEXT NOT NULL CHECK (length(body) <= 1048576),
  seal TEXT NOT NULL CHECK (length(seal) = 64 AND seal NOT GLOB '*[^0-9a-f]*'),
  key_id TEXT NOT NULL
);
-- Auditoría de código fijo: nunca contiene valores, URLs ni identidades en claro.
CREATE TABLE dossier_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  op TEXT NOT NULL, outcome TEXT NOT NULL, role TEXT NOT NULL,
  recorded_at INTEGER NOT NULL
);
-- Guarda de CAS: una fila que solo existe si la versión esperada coincide (ver §2).
CREATE TABLE dossier_cas_guard (ok INTEGER NOT NULL CHECK (ok = 1));
```

La columna `revision` duplica `body.revision` para poder condicionar sentencias. El adaptador verifica al cargar que coincidan; si no, devuelve `integrity_failure` a través del sello, porque el sello cubre el cuerpo.

## 2. `commit` atómico con precondiciones

D1 no ofrece transacciones interactivas. `db.batch([...])` ejecuta una lista de sentencias como una transacción implícita: si una sentencia falla, se revierte todo el lote. La precondición se expresa haciendo **fallar** una sentencia cuando no se cumple:

1. `INSERT INTO dossier_cas_guard (ok) SELECT CASE WHEN (SELECT version FROM dossier_head WHERE id=1) = ?expected THEN 1 ELSE NULL END;`. Si la versión no coincide, `ok` es `NULL`, la restricción `NOT NULL` falla y el lote se revierte.
2. Por cada `put` con `expectedRevision = n`: `INSERT INTO dossier_cas_guard (ok) SELECT CASE WHEN (SELECT revision FROM dossier_rows WHERE dossier_id=?) = ?n THEN 1 ELSE NULL END;`, seguida de un `UPDATE dossier_rows SET body=?, revision=?, seal=? WHERE dossier_id=? AND revision=?n`.
3. Por cada `put` con `expectedRevision = null`: un `INSERT` plano. `PRIMARY KEY` y `UNIQUE(slug)` hacen fallar el lote si el expediente existe o el `slug` está ocupado.
4. Por cada `delete`: la guarda de revisión y después `DELETE ... WHERE dossier_id=? AND revision=?n`.
5. `UPDATE dossier_head SET version=?expected+1, last_time=?, counter_dossier=?, counter_entry=?, seal=? WHERE id=1 AND version=?expected`.
6. `DELETE FROM dossier_cas_guard;` limpia la guarda dentro del mismo lote.

**Resultado:**

- si una restricción falla, el adaptador devuelve `false`, y el servicio recarga y replanifica;
- cualquier otro error de D1 se propaga y el servicio lo audita como `internal_error`;
- el adaptador **nunca** devuelve `true` sin haber visto el lote completo confirmado.

**Pruebas requeridas** (Miniflare, como en las migraciones 0004–0008):

- dos `commit` con la misma `expectedVersion`: exactamente uno gana;
- un `put` con revisión obsoleta no aplica nada, ni siquiera la cabecera;
- una apertura simultánea del mismo `slug` deja un solo expediente;
- un fallo inyectado a mitad del lote no deja estado parcial.

**Sin verificar:** que D1 remota se comporte igual que Miniflare (no se tocará D1 remota).

## 3. Reloj de servidor (`TrustedClock.kind = 'server'`)

- La lectura sale del servidor o la base (`Date.now()` del Worker o `unixepoch('subsec')` de D1), nunca del `now` del llamador. El `now` solicitado se ignora o se usa solo para detectar desfases.
- Todos los roles leen el mismo reloj, que pasa a ser `attested: true` para todos. La regla del núcleo no cambia: solo una operación **aceptada** avanza `last_time`.
- **Pruebas:** monotonía ante un reloj del Worker que retrocede (el núcleo responde `invalid_clock` y no confirma); vencimiento con operaciones rechazadas; reinicio del Worker; restauración de un respaldo.

## 4. Integridad con clave (`IntegrityPort`)

- HMAC-SHA-256 sobre `canonicalJson`, con los dominios `vet24:dossier:head:v1`, `vet24:dossier:row:v1` y `vet24:dossier:export:v1`.
- En H37 se usa **solo una clave de fixture**. La clave real (secreto del Worker o KMS), su custodia, rotación por `keyId` y revocación quedan para una decisión posterior y no se crean en H37.
- Las filas guardan `key_id`; una fila con un `key_id` desconocido responde `integrity_failure`.
- **Límite declarado:** quien tenga acceso de escritura a D1 **y** a la clave puede forjar filas. La integridad protege contra escrituras directas en la base **sin** la clave.

## 5. Registro de protecciones y retiros (`ProtectionRegistry`)

- La fuente es el registro persistente. La migración 0003 (`admin_link_retirements`) cubre **solo retiros** de `web`, `facebook` e `instagram`, y guarda hashes (`value_sha256`, `scope` de `href` o `host`), no valores. Por eso:
  - H37 define cómo `RegistryRecord.retired` compara por hash: el núcleo tendría que recibir claves de retiro (`fieldRetirementKey`) hasheadas, o el adaptador resolver la comparación. Cualquier cambio de este tipo va al núcleo, con sus pruebas y mutantes, y **no** al adaptador;
  - las **protecciones** (`protected`) no existen en 0003. Hace falta una tabla nueva (por ejemplo, `admin_field_protections(slug, field, review_ref, actor_ref, recorded_at)`) o una decisión explícita de que se derivan de decisiones registradas;
  - los campos no enlazados (`telefono1`, etc.) no tienen registro hoy. Con `source: 'registry'` y sin entrada para un campo, ese campo no queda protegido. Debe quedar documentado como límite o cubrirse.
- Los escritores del registro deben estar autenticados (Access o JWT y roles del servidor). Hoy no hay ninguno (ver «Sin verificar» en el registro de seguridad).

## 6. Auditoría (`AuditSink`)

`dossier_audit` contiene solo códigos fijos. La retención se define antes de cualquier dato real. Una auditoría que falla **no** debe convertir un rechazo en éxito, y tampoco debe ocultar un éxito ya confirmado: el servicio registra después de confirmar, y un error al auditar se propaga. H37 decide y prueba este caso.

## 7. Respaldo y retroceso

- La exportación (`serialize`) es la del contrato, con `keyId` y `mac`.
- Un respaldo auténtico antiguo **no** se detecta como retroceso sin una referencia externa. H37 debe guardar fuera de D1 una referencia monótona y comprobarla al restaurar. Esa referencia puede ser la última `version` y el `last_time` en otro almacén con otro control de acceso, o un sello temporal externo.
- **Prueba requerida:** un respaldo antiguo con la referencia no revive un expediente vencido ni retrocede el reloj (`rollback_detected`). Sin la referencia, la prueba documenta que el retroceso **sí** es posible.

## 8. Paridad (criterio 2 de H35 §6.2)

- Las pruebas H31–H36 que hoy usan `createSimulatedDossierStore` se parametrizan por almacén (simulado o D1-Miniflare) y deben dar el mismo resultado.
- `h36-mutacion.mjs` se ejecuta contra los dos almacenes y se amplía con mutantes del adaptador:
  - la guarda de versión;
  - la guarda de revisión;
  - `UNIQUE(slug)`;
  - la limpieza de la guarda;
  - la verificación de `key_id`;
  - la columna `revision` frente a `body.revision`.
- Resultado exigido: 0 supervivientes no equivalentes.

## 9. Fuera de H37

- El adaptador Git (criterio 6) va en una entrega posterior, solo contra un repositorio de fixtures desechable.
- F5, la muestra real, el piloto, la publicación y el cierre de H-11.
