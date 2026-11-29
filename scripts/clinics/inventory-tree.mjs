import { execFileSync } from 'node:child_process';

// Read only committed Git objects; never read or modify the working tree.
const ref = process.argv[2] ?? 'HEAD';
if (process.argv.length > 3) throw new Error('Uso: node scripts/clinics/inventory-tree.mjs [ref]');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const commit = git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim();
const paths = git('ls-tree', '-r', '-l', '-z', commit, '--', 'src/content/clinicas/', 'research/clinics/');
const records = [];
const evidence = [];
for (const line of paths.split('\0').filter(Boolean)) {
  const match = /^(\d+) blob ([a-f0-9]+) +([0-9]+)\t(.+)$/s.exec(line);
  if (!match) throw new Error(`Entrada Git inesperada: ${line}`);
  const [, mode, blob, size, path] = match;
  const name = path.split('/').at(-1);
  if (path.startsWith('src/content/clinicas/') && /^[^_].*\.mdx?$/.test(name)) {
    if (!['100644', '100755'].includes(mode)) throw new Error(`Ficha no regular: ${path}`);
    records.push({ path, fileSlug: name.replace(/\.mdx?$/, ''), gitBlob: blob, bytes: Number(size) });
  } else if (path.startsWith('research/clinics/') && name.endsWith('.json')) {
    evidence.push({ path, gitBlob: blob, bytes: Number(size) });
  }
}
const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
records.sort(byPath);
evidence.sort(byPath);
if (new Set(records.map(record => record.fileSlug)).size !== records.length) throw new Error('Nombres de ficha duplicados');
if (!records.length) throw new Error('No se encontraron fichas en el commit');
console.log(JSON.stringify({ schemaVersion: 1, baselineCommit: commit, scope: 'committed-tree-only', clinicCount: records.length, evidenceCount: evidence.length, records, evidence }, null, 2));
