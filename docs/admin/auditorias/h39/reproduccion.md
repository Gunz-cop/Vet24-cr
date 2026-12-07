# H39 · Reproducción local

[Informe completo](../h39-auditoria-independiente-f4.md)

## Entorno

- Candidato: 9e27e5a4c12a6fc8829e34c8510b63d5a1979005.
- Entorno observado: Node 24.22.3, Git 2.56.1 con reftable y las dependencias fijadas en package-lock.json.
- Las sondas usan Miniflare, bases de prueba y repositorios Git temporales. H-11 sigue abierta. Toda respuesta del coordinador conserva authorization: not_granted.

Plantea dos checkouts locales, uno para la evidencia y otro, separado, para el SHA auditado. Desde el checkout que contiene esta evidencia:

~~~sh
H39_EVIDENCIA="$PWD/docs/admin/auditorias/h39"
H39_CANDIDATO="$(mktemp -d)/vet24-h39"
git worktree add --detach "$H39_CANDIDATO" 9e27e5a4c12a6fc8829e34c8510b63d5a1979005
cd "$H39_CANDIDATO"
npm ci
npm run build:no-shorten
H39_BUNDLE="$PWD/dist" node --test --test-timeout=180000 "$H39_EVIDENCIA/sondas.test.mjs"
~~~

Las aserciones originales se conservan. Un PASS en S01–S05 o S09 confirma el comportamiento observado en el candidato, incluidos sus defectos. S06 y S07 comprueban capacidad y privacidad. S08 comprueba que el adaptador detecta metadata incoherente y que el registro conserva el resultado del lote.

## Pruebas dirigidas, paridad y fronteras

~~~sh
node --test tests/unit/h36-f4-0.test.ts tests/unit/h37-f4-1-d1.test.ts tests/unit/h38-git-reconciliation.test.ts
npm run test:dossier:d1
node --test tests/unit/h34-correcciones.test.ts tests/unit/h36-frontera-motor.test.ts tests/unit/proposal-runner.test.ts
npm run test:admin:worker
npm run check:engine-boundary
npm run check:engine-bundle
npm run check:runtime-boundary
npm run check:runtime-bundle
~~~

Para comparar #224 y #225, ejecuta el mismo filtro en los cortes 687c0795d0c3c5b6e679377094903c16d7372757 y 9e27e5a4c12a6fc8829e34c8510b63d5a1979005, con las dependencias correspondientes instaladas:

~~~sh
node --test --test-name-pattern='import graph:|lost or corrupt object evidence' \
  tests/unit/h31-frontera-marcadores.test.ts tests/unit/h38-git-reconciliation.test.ts
~~~

Las sondas H35 originales se reproducen apuntando PR65 al checkout del corte histórico 3408fe2. El arnés se encuentra en [h35-sondas.test.ts](../h35-sondas.test.ts).

## Mutación focalizada

El replay escribe temporalmente una sustitución y la restaura después de cada caso. Usa un tercer checkout desechable del candidato con npm ci, separado de cualquier trabajo en curso.

~~~sh
node "$H39_EVIDENCIA/replay-historico.mjs" "$H39_MUTACIONES" SC04 M07 PB07 BD04 H01 P01 D15
~~~

H39_MUTACIONES es la ruta absoluta de ese checkout. Para los diez mutantes H38, el runner histórico permite usar el índice de cada mutante como parte de la familia h38. Desde el checkout limpio del candidato:

~~~sh
H39_MUTATION_LOG="$(mktemp)"
for parte in 0 1 2 9 10 12 14 18 19 25; do
  node docs/admin/auditorias/h38-mutacion.mjs "$H39_MUTACIONES" "$parte" 28 "$H39_MUTATION_LOG" h38
done
~~~

El archivo [mutacion-muestra.jsonl](evidencia/mutacion-muestra.jsonl) conserva el resultado focalizado original, incluidas las cuatro equivalencias revisadas bajo el arnés H38. El replay independiente de D15 usa S08 y cubre la metadata incoherente adicional.
