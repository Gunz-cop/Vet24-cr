#!/usr/bin/env bash
# Reproducción H39 sobre el candidato exacto, sin tocar ramas ni evidencia.
set -euo pipefail
candidate=9e27e5a4c12a6fc8829e34c8510b63d5a1979005
evidence=0a2107b482069ec54a9813549a3375312d6fbe87
probe_blob=4f2146e3335a42ed21f4c4f30a53a78cf2ddd71a
repo="$(git rev-parse --show-toplevel)"
cd "$repo"
command -v node >/dev/null
command -v npm >/dev/null
node -e 'if(process.versions.node.split(".")[0]!=="24") { console.error("Se requiere Node 24"); process.exit(1); }'
git cat-file -e "$candidate^{commit}"
git cat-file -e "$evidence^{commit}"
[[ "$(git rev-list --parents -n 1 "$evidence")" == "$evidence $candidate" ]]
[[ "$(git rev-parse "$evidence:docs/admin/auditorias/h39/sondas.test.mjs")" == "$probe_blob" ]]
changes="$(git diff --name-status --no-renames "$candidate" "$evidence")"
[[ "$(printf '%s\n' "$changes" | wc -l | tr -d '[:space:]')" == 21 ]]
printf '%s\n' "$changes" | awk -F '\t' 'NF!=2 || $1!="A" || $2!~/^docs\/admin\/auditorias\/h39(-auditoria-independiente-f4\.md|\/)/ {bad=1} END{exit bad}'
# Logs fuera del repo; conservarlos incluso ante fallo. No borrar worktrees ajenos.
root="$(mktemp -d /tmp/vet24-h39.XXXXXXXX)"
logs="$root/logs"
mkdir "$logs"
cand="$root/candidato"
ev="$root/evidencia"
cleanup() {
  local rc=$?
  trap - EXIT
  if [[ -d "$cand" ]]; then git -C "$repo" worktree remove --force "$cand" || true; fi
  if [[ -d "$ev" ]]; then git -C "$repo" worktree remove --force "$ev" || true; fi
  printf 'Logs conservados: %s\n' "$logs"
  exit "$rc"
}
trap cleanup EXIT
# Comprueba soporte reftable sin usar datos o refs de un repo existente.
git init --bare --ref-format=reftable "$root/reftable-check" >"$logs/reftable.log" 2>&1
git -C "$repo" worktree add --detach "$cand" "$candidate"
git -C "$repo" worktree add --detach "$ev" "$evidence"
{
  printf 'candidate=%s\nevidence=%s\nprobe_blob=%s\n' "$candidate" "$evidence" "$probe_blob"
  node --version
  npm --version
  git --version
  printf '%s\n' "$changes"
} | tee "$logs/entorno.log"
[[ "$(git -C "$cand" rev-parse HEAD)" == "$candidate" ]]
[[ "$(git -C "$ev" rev-parse HEAD)" == "$evidence" ]]
[[ "$(git -C "$ev" hash-object docs/admin/auditorias/h39/sondas.test.mjs)" == "$probe_blob" ]]
cd "$cand"
npm ci 2>&1 | tee "$logs/npm-ci.log"
npm ls miniflare 2>&1 | tee "$logs/miniflare.log"
npm run build:no-shorten 2>&1 | tee "$logs/build.log"
H39_REPO="$cand" H39_BUNDLE="$cand/dist" node --test --test-reporter=tap --test-timeout=180000 \
  "$ev/docs/admin/auditorias/h39/sondas.test.mjs" 2>&1 | tee "$logs/sondas.log"
# Exigir nueve sondas identificables y totales exactos; no aceptar skip/todo.
for n in 01 02 03 04 05 06 07 08 09; do
  grep -Eq "^ok [0-9]+ - S$n " "$logs/sondas.log"
done
grep -Eq '^# tests 9[[:space:]]*$' "$logs/sondas.log"
grep -Eq '^# pass 9[[:space:]]*$' "$logs/sondas.log"
grep -Eq '^# fail 0[[:space:]]*$' "$logs/sondas.log"
grep -Eq '^# skipped 0[[:space:]]*$' "$logs/sondas.log"
grep -Eq '^# todo 0[[:space:]]*$' "$logs/sondas.log"
[[ "$(git -C "$ev" hash-object docs/admin/auditorias/h39/sondas.test.mjs)" == "$probe_blob" ]]
git -C "$ev" diff --exit-code
git -C "$ev" diff --cached --exit-code
git -C "$cand" diff --exit-code
git -C "$cand" diff --cached --exit-code
printf '%s\n' 'H39: nueve sondas reproducidas. PASS de defecto no es cierre H40.' | tee "$logs/resultado.log"
