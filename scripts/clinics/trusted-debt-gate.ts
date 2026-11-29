import { execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/* H-01: run the gate with the validator committed at the merge-base, never the
 * validator carried by the pull request. The PR is read only as Git objects (data);
 * none of its code executes here. A PR that edits the gate is additionally flagged
 * for CODEOWNERS review. This file must itself be loaded from a checkout of the
 * merge-base (see docs/admin/deuda/propuesta-workflow-debt-gate.yml): the runner
 * reports `runnerCommit` and refuses dependencies that were not installed from the
 * validator's own lockfile. */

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

const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const VALIDATOR = 'scripts/clinics/validate-debt.ts';
const SHA = /^[a-f0-9]{40}$/;

/** A full 40-hex argument is a pin: it must name exactly that commit, never a ref that
 * happens to look like one or an abbreviated prefix. Other arguments are refs. */
export function resolvePinned(ref: string): string {
  if (!ref || ref.startsWith('-')) throw new Error('Ref inválida');
  const resolved = git('rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{commit}').trim();
  if (SHA.test(ref) && resolved !== ref) throw new Error('pinned_sha_mismatch:' + ref);
  return resolved;
}

type LockPackage = { version?: string; integrity?: string; optional?: boolean; devOptional?: boolean; peer?: boolean; link?: boolean };
type Lock = { packages?: Record<string, LockPackage> };
/** H-6 (review of #57): node_modules must come from the lockfile of the revision whose
 * validator runs. Compares committed manifests with the runner checkout, then npm's
 * hidden lockfile (written by `npm ci`) with the committed lockfile. Pure. */
export function checkDependencies(input: {
  validatorPackage: string | null; validatorLock: string | null;
  checkoutPackage: string | null; checkoutLock: string | null; hiddenLock: string | null;
}): string[] {
  const errors: string[] = [];
  if (input.validatorPackage === null || input.validatorLock === null) return ['dependency_manifest_missing'];
  if (input.checkoutPackage !== input.validatorPackage) errors.push('dependency_manifest_mismatch:package.json');
  if (input.checkoutLock !== input.validatorLock) errors.push('dependency_manifest_mismatch:package-lock.json');
  if (input.hiddenLock === null) return [...errors, 'dependencies_not_installed'];
  let lock: Lock, hidden: Lock;
  try { lock = JSON.parse(input.validatorLock); hidden = JSON.parse(input.hiddenLock); }
  catch { return [...errors, 'dependency_lock_unreadable']; }
  const want = lock.packages ?? {}, have = hidden.packages ?? {};
  const drift: string[] = [];
  for (const [k, v] of Object.entries(have)) {
    const l = want[k];
    if (!l) drift.push('dependency_extraneous:' + k);
    else if (l.version !== v.version || (l.integrity ?? '') !== (v.integrity ?? '')) drift.push('dependency_drift:' + k);
  }
  for (const [k, v] of Object.entries(want)) {
    if (k && !have[k] && !v.optional && !v.devOptional && !v.peer && !v.link) drift.push('dependency_missing:' + k);
  }
  drift.sort();
  errors.push(...drift.slice(0, 10));
  if (drift.length > 10) errors.push('dependency_problems_more:' + (drift.length - 10));
  return errors;
}

type ChildResult = { head?: string; mode?: string; errors?: string[]; waived?: string[]; reviewed?: string[]; expiringSoon?: string[] };
/** H-4 (review of #57): the child's exit status is evidence too. A crash, a signal,
 * a non-zero exit with an empty error list, or a zero exit with errors all fail. */
export function interpretChild(r: Pick<SpawnSyncReturns<string>, 'status' | 'signal' | 'stdout' | 'stderr' | 'error'>, head: string) {
  let parsed: ChildResult | null = null;
  try { parsed = JSON.parse(r.stdout) as ChildResult; } catch { parsed = null; }
  const errors = [...(Array.isArray(parsed?.errors) ? parsed!.errors : [])];
  if (r.error) errors.push('trusted_validator_spawn:' + ((r.error as NodeJS.ErrnoException).code ?? 'error'));
  if (r.signal) errors.push('trusted_validator_signal:' + r.signal);
  if (!parsed) errors.push('trusted_validator_crashed:' + ((r.stderr ?? '').split('\n').find(Boolean)?.slice(0, 200) ?? r.status));
  else {
    if (!Array.isArray(parsed.errors)) errors.push('trusted_validator_no_result');
    if (r.status !== 0 && !errors.length) errors.push('trusted_validator_exit:' + r.status);
    if (r.status === 0 && errors.length) errors.push('trusted_validator_inconsistent_exit');
    if (parsed.head !== undefined && parsed.head !== head) errors.push('trusted_validator_head_mismatch');
  }
  return { mode: parsed?.mode ?? 'invalid', errors: [...new Set(errors)].sort(), waived: parsed?.waived ?? [], reviewed: parsed?.reviewed ?? [], expiringSoon: parsed?.expiringSoon ?? [] };
}

const committed = (commit: string, path: string) => git('ls-tree', commit, '--', path).trim() ? git('show', commit + ':' + path) : null;
const fileOrNull = (p: string) => existsSync(p) ? readFileSync(p, 'utf8') : null;

export function runTrustedGate(baseRef: string, headRef: string) {
  if (git('rev-parse', '--is-shallow-repository').trim() === 'true') throw new Error('shallow_repository: usar checkout con fetch-depth: 0');
  const head = resolvePinned(headRef);
  const base = resolvePinned(baseRef);
  const bases = git('merge-base', '--all', base, head).trim().split('\n');
  if (bases.length !== 1 || !SHA.test(bases[0])) throw new Error('Merge-base ambiguo');
  const mergeBase = bases[0];
  const top = git('rev-parse', '--show-toplevel').trim();
  const runnerCommit = git('rev-parse', 'HEAD').trim();
  const protectedPathsChanged = git('diff', '--name-only', '--no-renames', '-z', mergeBase, head).split('\0').filter(Boolean).filter(isProtected).sort();
  const frame = { baseSha: base, headSha: head, validatorCommit: mergeBase, runnerCommit, protectedPathsChanged, codeownerReviewRequired: protectedPathsChanged.length > 0 };
  const fail = (errors: string[]) => ({ ...frame, mode: 'invalid', errors, waived: [], reviewed: [], expiringSoon: [] });
  if (!git('ls-tree', mergeBase, '--', VALIDATOR).trim()) return fail(['trusted_validator_missing']);
  const deps = checkDependencies({
    validatorPackage: committed(mergeBase, 'package.json'), validatorLock: committed(mergeBase, 'package-lock.json'),
    checkoutPackage: fileOrNull(join(top, 'package.json')), checkoutLock: fileOrNull(join(top, 'package-lock.json')),
    hiddenLock: fileOrNull(join(top, 'node_modules', '.package-lock.json')),
  });
  if (deps.length) return fail(deps);
  const dir = mkdtempSync(join(tmpdir(), 'vet-trusted-gate-'));
  const tree = join(dir, 'base');
  try {
    git('worktree', 'add', '--detach', '--quiet', tree, mergeBase);
    symlinkSync(join(top, 'node_modules'), join(tree, 'node_modules'), 'dir');
    const r = spawnSync(process.execPath, [join(tree, VALIDATOR), mergeBase, head], { cwd: tree, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    return { ...frame, ...interpretChild(r, head) };
  } finally {
    try { git('worktree', 'remove', '--force', tree); } catch { /* best effort */ }
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [baseRef, headRef = 'HEAD', ...extra] = process.argv.slice(2);
  let out: Record<string, unknown>;
  try {
    if (!baseRef || extra.length) throw new Error('Uso: node scripts/clinics/trusted-debt-gate.ts <base-sha|ref> [head-sha|ref]');
    out = runTrustedGate(baseRef, headRef);
  } catch (e) {
    out = { mode: 'invalid', errors: ['gate_exception:' + String((e as Error)?.message ?? e).split('\n')[0].slice(0, 300)], waived: [], reviewed: [], expiringSoon: [] };
  }
  console.log(JSON.stringify(out, null, 2));
  if ((out.errors as string[]).length) process.exitCode = 1;
}
