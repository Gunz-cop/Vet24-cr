import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

// Read only committed Git objects; never read or modify the working tree.
const args = process.argv.slice(2);
const withHashes = args.includes('--sha256');
const refs = args.filter(arg => arg !== '--sha256');
if (refs.length > 1 || args.length > 2 || refs.some(arg => arg.startsWith('-')) || args.filter(arg => arg === '--sha256').length > 1) {
  throw new Error('Uso: node scripts/clinics/inventory-tree.mjs [ref] [--sha256]');
}
const ref = refs[0] ?? 'HEAD';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const commit = git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim();
const paths = git('ls-tree', '-r', '-l', '-z', commit, '--', 'src/content/clinicas/', 'research/clinics/');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const readBlob = blob => execFileSync('git', ['cat-file', 'blob', blob], { maxBuffer: 16 * 1024 * 1024 });
function clinicHashes(blob) {
  const bytes = readBlob(blob);
  // Normalize CR/LF at the byte level. Preserve BOM and even invalid UTF-8;
  // the strict reader diagnoses encoding errors without preventing the inventory.
  const normalized = Buffer.from(bytes.toString('latin1').replace(/\r\n?/g, '\n'), 'latin1');
  return { rawSha256: digest(bytes), recordSha256: digest(normalized) };
}
const records = [];
const evidence = [];
for (const line of paths.split('\0').filter(Boolean)) {
  const match = /^(\d+) blob ([a-f0-9]+) +([0-9]+)\t(.+)$/s.exec(line);
  if (!match) throw new Error(`Entrada Git inesperada: ${line}`);
  const [, mode, blob, size, path] = match;
  const name = path.split('/').at(-1);
  if (path.startsWith('src/content/clinicas/') && /^[^_].*\.mdx?$/.test(name)) {
    if (!['100644', '100755'].includes(mode)) throw new Error(`Ficha no regular: ${path}`);
    records.push({ path, fileSlug: name.replace(/\.mdx?$/, ''), gitBlob: blob, bytes: Number(size), ...(withHashes ? clinicHashes(blob) : {}) });
  } else if (path.startsWith('research/clinics/') && name.endsWith('.json')) {
    if (!['100644', '100755'].includes(mode)) throw new Error(`Evidencia no regular: ${path}`);
    evidence.push({ path, gitBlob: blob, bytes: Number(size), ...(withHashes ? { rawSha256: digest(readBlob(blob)) } : {}) });
  }
}
const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
records.sort(byPath);
evidence.sort(byPath);
if (new Set(records.map(record => record.fileSlug)).size !== records.length) throw new Error('Nombres de ficha duplicados');
if (!records.length) throw new Error('No se encontraron fichas en el commit');
console.log(JSON.stringify({ schemaVersion: withHashes ? 2 : 1, baselineCommit: commit, scope: 'committed-tree-only', clinicCount: records.length, evidenceCount: evidence.length, records, evidence }, null, 2));
