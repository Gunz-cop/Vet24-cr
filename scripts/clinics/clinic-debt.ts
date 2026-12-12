import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { debtBaselineSchema, debtEntrySchema, debtKey } from '../../src/lib/clinic-validate.ts';

export const DEBT_PATH = 'docs/admin/data-debt.json';
const DAY_MS = 86_400_000;
const reviewedEntry = debtEntrySchema.extend({
  recordSha256: z.string().regex(/^[a-f0-9]{64}$/),
  owner: z.string().regex(/^[A-Za-z0-9-]+$/),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  reviewRef: z.url({ hostname: /^github\.com$/, protocol: /^https$/ }),
}).refine((entry) => {
  const lifetime = Date.parse(entry.expiresAt) - Date.parse(entry.createdAt);
  return lifetime > 0 && lifetime <= 30 * DAY_MS && /\/(issues|pull)\/\d+$/.test(entry.reviewRef);
}, 'La deuda exige una revisión en GitHub y un plazo máximo de 30 días.');

const reviewedBaseline = z.object({ ...debtBaselineSchema.shape,
  entries: z.array(reviewedEntry),
}).superRefine((baseline, ctx) => {
  const keys = baseline.entries.map(debtKey);
  if (keys.some((key, index) => index > 0 && keys[index - 1] >= key)) {
    ctx.addIssue({ code: 'custom', message: 'Las entradas deben ser únicas y estar ordenadas.' });
  }
});
export type ReviewedBaseline = z.output<typeof reviewedBaseline>;

export function readDebt(root: string): ReviewedBaseline | null {
  const path = join(root, DEBT_PATH);
  return existsSync(path) ? reviewedBaseline.parse(JSON.parse(readFileSync(path, 'utf8'))) : null;
}

export function markdownHash(text: string) {
  return createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
}

export function activeDebt(baseline: ReviewedBaseline | null, hashes: ReadonlyMap<string, string>, now: Date) {
  if (!baseline) return null;
  return { ...baseline, entries: baseline.entries.filter((entry) =>
    Date.parse(entry.createdAt) <= now.getTime() &&
    Date.parse(entry.expiresAt) > now.getTime() &&
    entry.recordSha256 === hashes.get(entry.slug),
  ) };
}

export function checkDebtTransition(root: string, base: string, current: ReviewedBaseline | null) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const mergeBase = git('merge-base', base, 'HEAD').trim();
  if (git('ls-tree', mergeBase, '--', DEBT_PATH).trim()) {
    const old = reviewedBaseline.parse(JSON.parse(git('show', `${mergeBase}:${DEBT_PATH}`)));
    const entries = new Map(old.entries.map((entry) => [debtKey(entry), JSON.stringify(entry)]));
    if (current?.entries.some((entry) => entries.get(debtKey(entry)) !== JSON.stringify(entry))) {
      throw new Error('La deuda versionada admite únicamente eliminar entradas.');
    }
    if (current && JSON.stringify(old.googleDerivedCoordinates) !== JSON.stringify(current.googleDerivedCoordinates)) {
      throw new Error('El inventario de procedencia de coordenadas requiere revisión por separado.');
    }
  } else if (current) {
    // Bootstrap: solo se aceptan bytes que ya existían en la base de la entrega.
    git('merge-base', '--is-ancestor', current.baselineCommit, mergeBase);
    const checked = new Set<string>();
    for (const entry of current.entries) {
      if (checked.has(entry.slug)) continue;
      const source = git('show', `${mergeBase}:src/content/clinicas/${entry.slug}.md`);
      const frozen = current.baselineCommit === mergeBase ? source
        : git('show', `${current.baselineCommit}:src/content/clinicas/${entry.slug}.md`);
      if (markdownHash(source) !== entry.recordSha256 || markdownHash(frozen) !== entry.recordSha256)
        throw new Error(`La deuda inicial no corresponde al corte ni a main: ${entry.slug}.`);
      checked.add(entry.slug);
    }
  }
}
