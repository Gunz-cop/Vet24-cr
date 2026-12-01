# H28.2a — Equivalencia de retiros en investigación

Base `de82235063b380469ed2e3e9e437990d59a29235`, CI #202 success: 454 unitarias, 4 Worker, 110 E2E y 11 omitidas. Informe independiente H27: [84377ea](https://github.com/Gunz-cop/Vet24-cr/blob/84377ea3ef7ea84bde2f7ecbb269e43c3caadf77/docs/admin/auditorias/h27-revision-independiente.md), contraejemplos en su rama propia. 0 P0, 0 P1 nuevos, 5 P2, 4 P3. Se aborda A27-01, A27-02 y A27-03 sin importar ni modificar la rama del auditor.

## Cambios

- Claves de comparación exclusivas de investigación: perfil social con host base, handle minúsculo y barra final normalizada, ID de Facebook conservado exactamente; textos de identidad NFKC, espacios y minúsculas compartidos con el resolutor. No cambia la canonicalización de candidatos ni los valores vigentes. El planificador admite claves separadas de igualdad y retiro y conserva el primer representante observado; todas las fuentes siguen sujetas a identidad independiente. Adquisición deduplica alias del mismo perfil antes de aplicar límite de un perfil por campo.
- Para web, equivalencia conservadora de retiro (www y una barra terminal); no reduce otros subdominios, ni cambia case de ruta, ni elimina queries/fragments. Los hrefs diferentes siguen requiriendo revisión: no es una garantía de contenido equivalente. Retiro equivalente del valor vigente requiere review/retired_link; candidato retirado se omite. No cambia `evaluateClinicLink`, Linkzip, la autorización editorial ni los href públicos.
- El lector de evidencia reutiliza las claves en el planificador, manteniendo temporalidad, filtros y protección de identidad.

## Evidencia y reservas

Cuatro nuevas pruebas unitarias integradas (A27-01 dos, A27-02 una, A27-03 una), con controles de no equivalencia, preservación de baseline e identidad de cada fuente. Reproducción: `node --test tests/unit/research-retirement-equivalence.test.ts`. El gate H27.6 se conserva; incorporar semántica y nuevos escenarios al gate en H28.2c, después de resolver A27-04. CI del incremento pendiente; suite local no ejecutada. No se declara cierre independiente. Estas equivalencias no certifican propiedad o disponibilidad de enlaces. La distinción de rutas web es deliberada para evitar falsos acuerdos. H-11 abierta, piloto y publicación no autorizados.

## Secuencia restante

H28.2b A27-04 (contradicción del target); H28.2c A27-08 (gate semántico y regresiones); H28.2d A27-05/06/07 (cooldown, presupuesto, cancelación y contrato de transporte real); H28.2e A27-09 (alerta de cruce de perfiles entre sedes). Revisar focalizadamente las correcciones antes de dar H27 por cerrado. No ejecutar piloto real ni tocar main, D1, catálogo o producción.
