import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/* H-01: run the gate with the validator committed at the merge-base, never the
 * validator carried by the pull request. The PR is read only as Git objects (data);
 * none of its code executes here. A PR that edits the gate is additionally flagged
 * for CODEOWNERS review. This file must itself be loaded from the trusted base
 * checkout (see docs/admin/deuda/propuesta-workflow-debt-gate.yml). */

export const PROTECTED_PATHS = [
  '.github/CODEOWNERS',
  '.github/workflows/',
  'docs/admin/data-debt.json',
  'docs/admin/territory-reviews.json',
  'package.json',
  'package-lock.json',
  'scripts/clinics/',
  'src/lib/clinic-links.ts',
  'src/lib/clinic-schema.ts',
] as const;
export const isProtected = (path: string) => PROTECTED_PATHS.some(p => p.endsWith('/') ? path.startsWith(p) : path === p);

const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const VALIDATOR = 'scripts/clinics/validate-debt.ts';

function main() {
  const [baseRef, headRef = 'HEAD', ...extra] = process.argv.slice(2);
  if (!baseRef || extra.length || [baseRef, headRef].some(r => r.startsWith('-'))) throw new Error('Uso: node scripts/clinics/trusted-debt-gate.ts origin/main [HEAD]');
  if (git('rev-parse', '--is-shallow-repository').trim() === 'true') throw new Error('shallow_repository: usar checkout con fetch-depth: 0');
  const head = git('rev-parse', '--verify', '--end-of-options', headRef + '^{commit}').trim();
  const base = git('rev-parse', '--verify', '--end-of-options', baseRef + '^{commit}').trim();
  const bases = git('merge-base', '--all', base, head).trim().split('\n');
  if (bases.length !== 1 || !/^[a-f0-9]{40}$/.test(bases[0])) throw new Error('Merge-base ambiguo');
  const mergeBase = bases[0];
  const protectedPathsChanged = git('diff', '--name-only', '--no-renames', '-z', mergeBase, head).split('\0').filter(Boolean).filter(isProtected).sort();
  if (!git('ls-tree', mergeBase, '--', VALIDATOR).trim()) {
    return { validatorCommit: mergeBase, head, protectedPathsChanged, codeownerReviewRequired: protectedPathsChanged.length > 0,
      mode: 'invalid', errors: ['trusted_validator_missing'], waived: [], reviewed: [] };
  }
  const top = git('rev-parse', '--show-toplevel').trim();
  const dir = mkdtempSync(join(tmpdir(), 'vet-trusted-gate-'));
  const tree = join(dir, 'base');
  try {
    git('worktree', 'add', '--detach', '--quiet', tree, mergeBase);
    // Dependencies must match the base lockfile; in CI they are installed from the base checkout.
    if (existsSync(join(top, 'node_modules'))) symlinkSync(join(top, 'node_modules'), join(tree, 'node_modules'), 'dir');
    const r = spawnSync(process.execPath, [join(tree, VALIDATOR), mergeBase, head], { cwd: tree, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    let result: { mode?: string; errors?: string[]; waived?: string[]; reviewed?: string[] };
    try { result = JSON.parse(r.stdout); } catch { result = { mode: 'invalid', errors: ['trusted_validator_crashed:' + (r.stderr.split('\n').find(Boolean) ?? r.status)] }; }
    return { validatorCommit: mergeBase, head, protectedPathsChanged, codeownerReviewRequired: protectedPathsChanged.length > 0,
      mode: result.mode, errors: result.errors ?? ['trusted_validator_no_result'], waived: result.waived ?? [], reviewed: result.reviewed ?? [] };
  } finally {
    try { git('worktree', 'remove', '--force', tree); } catch { /* best effort */ }
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let out: Record<string, unknown>;
  try { out = main(); }
  catch (e) { out = { mode: 'invalid', errors: ['gate_exception:' + String((e as Error)?.message ?? e).split('\n')[0].slice(0, 300)], waived: [], reviewed: [] }; }
  console.log(JSON.stringify(out, null, 2));
  if ((out.errors as string[]).length) process.exitCode = 1;
}
