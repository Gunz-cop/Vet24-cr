# Especificación de requisitos del adaptador Git (para H38)

- **Estado:** requisitos y enmienda de implementación. El [ADR-F4-003](adr-f4-003-reconciliacion-git-d1.md) registra la implementación local de H38.
- **Depende de:** [contrato](contrato-dossier-store.md), [ADR-F4-001](adr-f4-001-nucleo-puro-y-puertos.md), [ADR-F4-002](adr-f4-002-persistencia-d1.md) y [frontera de publicación privada](../frontera-publicacion-privada.md).
- **Criterio de origen:** H35 §6.2, criterio 6 (adaptador Git contra un repositorio de fixtures desechable).

## 0. Restricciones heredadas (no negociables)

- Solo un repositorio de **fixtures desechable**:
  - local, en un directorio temporal, o un repositorio de prueba creado y borrado por la propia prueba;
  - nunca el repositorio del sitio, ni `main`, ni una rama de publicación;
  - nunca la API de GitHub contra un repositorio real.
- `authorization: 'not_granted'` es invariable:
  - sin `publish_links`, sin ejecutor de publicación, sin `scheduled` ni cron, sin F5;
  - sin datos, claves ni adquisiciones reales, y sin Linkzip. **H-11 sigue abierta.**
- El adaptador Git **no** es un almacén del expediente. El expediente privado vive solo en D1 (o en el simulado). Git recibe, como mucho, la **proyección pública** de una propuesta ya construida: el parche de enlaces aprobado de `approvedLinkPatch` / `proposeLinkChange`. Nunca recibe un cuerpo de expediente, una auditoría, una marca de retiro, un informante ni evidencia.
- Ninguna regla de negocio en el adaptador. Las reglas viven en `core.ts`, la orquestación del expediente en `service.ts` y la proyección en `project-reviewed-link-patch.ts` y los planificadores Git simulados existentes.

## 1. Puerto requerido

Un puerto nuevo, `GitTarget`, en el estilo de `ports.ts`, que solo declare interfaces:

```text
GitTarget.readBase(slug)          -> { baseCommit, blobSha, bytes }      // lectura autenticada del blob vigente
GitTarget.stage(plan)             -> { ref, commit, blobSha }            // objetos + ref en el repo de fixtures
GitTarget.observe(ref)            -> { commit } | null                   // para reconciliar un resultado incierto
```

- `plan` es la salida **existente** de `planSimulatedGitObjects` / `planSimulatedGitRef` / `planSimulatedDraftPr`. El adaptador solo escribe lo que el plan dice. No recalcula hashes ni decide rutas.
- Precondición CAS: `stage` exige que la ref de destino no exista, o que apunte exactamente al `parent` que el plan declara. Si no, responde `conflict` y **no** escribe nada.

## 2. Invariantes que H38 debe probar (heredadas de H37)

1. **Atomicidad y respuesta perdida.** Mismo patrón que `committed`:
   - una escritura de ref sin respuesta se resuelve leyendo la ref (`observe`);
   - se requiere el testigo Git de la misma transacción, además del commit planificado y la ref coincidente; una ref ausente, distinta o coincidente sin testigo exige reconciliación;
   - si no se puede leer, el resultado es `outcome_unknown` y la reconciliación es manual (`reconcile_required`, como en 0005).

   Probar los casos de pérdida antes y después de escribir.
2. **Carrera D1/Git.** No hay transacción entre D1 y Git. La propuesta lleva `dossierRevision` y el lote D1 lleva la revisión del registro. Antes de **cada** efecto Git, el ejecutor de H38 (solo sobre fixtures) debe releer:
   - el expediente (misma revisión);
   - el registro (misma revisión, ningún retiro nuevo);
   - el blob base (mismo `blobSha`).

   Cualquier diferencia aborta sin efecto. Probar un retiro registrado entre la propuesta y la escritura de la ref.
3. **Taxonomía de fallos.** `conflict` (CAS de ref), `unavailable` (nada escrito), `outcome_unknown` (resolver con `observe`) y `integrity` (objeto con hash distinto del plan). Nunca un fallo de red presentado como conflicto ni al revés.
4. **Frontera de datos.** Ningún marcador `PRIVATE_MARKER` en objetos, ref, mensaje ni texto de PR. Reutilizar la batería H31.2 de marcadores contra el repositorio de fixtures real (objetos Git leídos con `git cat-file`).
5. **Sin regresión de integridad.** El adaptador no lee ni escribe tablas `dossier_*`. Una prueba de grafo de importaciones lo comprueba.
6. **Paridad.** Las pruebas del puente editorial que hoy terminan en planes Git simulados deben terminar también en el repositorio de fixtures con los mismos bytes, el mismo árbol y el mismo commit. Por cada camino se compara el hash del plan con el objeto escrito.
7. **Frontera del motor.** `check:engine-boundary` y `check:engine-bundle` siguen en PASS. El adaptador vive en `scripts/` y no lo alcanza `src/**`.

## 3. Riesgos que H38 hereda de H37 y no debe ocultar

- La atomicidad, los mensajes de error y el registro de confirmaciones de D1 se observaron **solo en Miniflare**.
- La clave HMAC es de fixture y el testigo de retroceso es simulado. Ninguno de los dos es una autoridad.
- La confidencialidad del expediente depende del control de acceso a D1, no del sello.
- El límite de 1 MiB del cuerpo en D1 no está reflejado en los límites del núcleo.
- Los escritores del registro no están autenticados. El `actor_ref` de los eventos es un valor de fixture.

## 4. Criterios de aceptación de H38

- Pruebas contra un repositorio Git desechable que cubran los puntos 1–7.
- Campaña de mutación ampliada con las guardas del adaptador (CAS de ref, `observe`, relectura antes de cada efecto, filtro de marcadores) y **0 supervivientes no equivalentes**.
- Node 24, unitarias, Worker, E2E, `check`, build, dry-run, cuatro controles de frontera y CI oficial sobre el SHA final.
- Informe con «Sin verificar» explícito. Ninguna escritura en el repositorio real, ningún despliegue y ninguna fusión.

## Enmienda de implementación H38

Las observaciones negativas del punto 2.1 se endurecen. Una ref ausente o distinta después de un resultado incierto deja abierta la posibilidad de un efecto anterior. El puerto separa escritura de objetos y CAS de ref. Comparte una transacción Git para crear la rama ausente y su testigo sobre una base fija. La reconciliación exige evidencia positiva del testigo, la rama y los objetos y revalida el expediente y el registro. Una ref ocupada se preserva. La ventana entre la última guarda D1 y Git sigue abierta y tiene una contraprueba explícita. [ADR-F4-003](adr-f4-003-reconciliacion-git-d1.md)
