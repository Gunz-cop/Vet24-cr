import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/* Turns the trusted gate output into the commit status posted to the PR head SHA
 * (context `debt-gate/trusted`). Success requires that the result is bound to the
 * exact SHAs pinned from the event payload, and that the validator and the runner
 * are both the merge-base. Anything missing or inconsistent is a failure. Pure core. */

export const STATUS_CONTEXT = 'debt-gate/trusted';
type GateOutput = {
  headSha?: string; validatorCommit?: string; runnerCommit?: string; mode?: string;
  errors?: unknown; waived?: unknown; expiringSoon?: unknown; protectedPathsChanged?: unknown; codeownerReviewRequired?: unknown;
};
const list = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string') ? v as string[] : null;
const SHA = /^[a-f0-9]{40}$/;

export function decideStatus(out: GateOutput | null, expected: { headSha: string; mergeBase: string }) {
  const problems: string[] = [];
  if (!SHA.test(expected.headSha) || !SHA.test(expected.mergeBase)) problems.push('expected_sha_invalid');
  if (!out) problems.push('no_result');
  else {
    if (out.headSha !== expected.headSha) problems.push('head_sha_mismatch');
    if (out.validatorCommit !== expected.mergeBase) problems.push('validator_not_merge_base');
    if (out.runnerCommit !== expected.mergeBase) problems.push('runner_not_merge_base');
    const errors = list(out.errors);
    if (!errors) problems.push('malformed_errors');
    else problems.push(...errors);
  }
  const expiring = list(out?.expiringSoon) ?? [];
  const waived = list(out?.waived) ?? [];
  const state = problems.length ? 'failure' as const : 'success' as const;
  const head = problems.length ? `${problems.length} error(es): ${problems[0]}` : `${out?.mode}: ${waived.length} eximidas`;
  const description = (head + (expiring.length ? ` · ${expiring.length} vencen en ≤7 días` : '')).slice(0, 140);
  const summary = [
    `### ${STATUS_CONTEXT}: ${state}`, '',
    `- head: \`${expected.headSha}\` · merge-base/validador: \`${expected.mergeBase}\``,
    `- modo: ${out?.mode ?? 'sin resultado'} · eximidas: ${waived.length}`,
    `- revisión de CODEOWNERS requerida: ${out?.codeownerReviewRequired === true ? 'sí' : 'no'}`,
    ...(problems.length ? ['', '**Errores**', ...problems.map(p => `- \`${p}\``)] : []),
    ...(expiring.length ? ['', '**Vencen en ≤7 días**', ...expiring.map(p => `- \`${p}\``)] : []),
    ...((list(out?.protectedPathsChanged) ?? []).length ? ['', '**Rutas protegidas cambiadas**', ...list(out?.protectedPathsChanged)!.map(p => `- \`${p}\``)] : []),
  ].join('\n') + '\n';
  return { context: STATUS_CONTEXT, state, description, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [file, headSha = '', mergeBase = '', ...extra] = process.argv.slice(2);
  if (!file || extra.length) throw new Error('Uso: node scripts/clinics/debt-gate-status.ts <debt-gate.json> <head-sha> <merge-base>');
  let out: GateOutput | null = null;
  try { out = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null; } catch { out = null; }
  console.log(JSON.stringify(decideStatus(out, { headSha, mergeBase })));
}
