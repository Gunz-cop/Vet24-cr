#!/usr/bin/env node
// Candado de congelamiento de tiers públicos (issue #45, SDD docs/sdd-retirada-tiers-publicos.md).
//
// Falla si aparece un uso público NUEVO de emergency_tier, data-tier, Tier A/B/C/D,
// «Emergencia Parcial», «Clasificación Operativa», «nivel de emergencia» o lenguaje de ranking.
// Los usos que ya existían quedan listados en research/emergency-access-public-baseline.json
// como deuda heredada exacta: solo se permite quitarlos, no cambiarlos ni sumar otros.
//
// Uso:
//   node scripts/verification/tier-freeze.mjs                      revisa el código fuente
//   node scripts/verification/tier-freeze.mjs --dist dist/client   revisa también la salida pública generada
//   node scripts/verification/tier-freeze.mjs --base origin/main   además falla si el baseline crece frente a esa referencia
//   node scripts/verification/tier-freeze.mjs --write-baseline [--dist dist/client] [--source-commit <sha>]
//
// No usa dependencias: solo Node y git.
//
// Pendiente conocido (congelado, no corregido aquí): src/pages/index.astro publica en el
// JSON-LD de la portada «Lista de las mejores clínicas veterinarias…». Es lenguaje de ranking
// y está en el baseline como public_copy / remove, a cargo de #40.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASELINE_PATH = 'research/emergency-access-public-baseline.json';

// Superficies públicas: todo lo que puede terminar en el sitio, sus contratos o la salida generada.
// Quedan fuera tests/, docs/ y research/ (documentación administrativa y fixtures de rechazo).
export const SOURCE_ROOTS = ['src', 'public', 'astro.config.mjs'];

const TEXT_EXTENSIONS = new Set([
  '.astro', '.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx', '.json', '.md', '.mdx', '.html', '.txt',
  '.xml', '.yaml', '.yml', '.css', '.svg', '.webmanifest',
]);

// Cada término tiene un nombre estable, que es el que se guarda en el baseline.
// «Tier» con mayúscula atrapa identificadores como iconTierA o closestTierAB;
// «tier» en minúscula solo al inicio de palabra, para no confundir «Gutierrez».
// Se excluye «Tierra»/«tierra».
export const TERMS = [
  { id: 'emergency_tier', kind: 'runtime', re: /emergency[_-]?tier/gi },
  { id: 'data-tier', kind: 'runtime', re: /data-tier|dataset\.tier|dataTier/g },
  { id: 'tier-label', kind: 'copy', re: /\btier[ _-]?[a-d]\b/gi },
  { id: 'tier-identifier', kind: 'runtime', re: /\btier(?!ra)|Tier(?!ra)|TIER(?!RA)/g },
  { id: 'emergencia-parcial', kind: 'copy', re: /emergencia\s+parcial/gi },
  { id: 'clasificacion-operativa', kind: 'copy', re: /clasificaci[oó]n\s+operativa/gi },
  { id: 'nivel-de-emergencia', kind: 'copy', re: /nivel\s+de\s+emergencia/gi },
  { id: 'ranking', kind: 'copy', re: /\branking\b|\b(?:las\s+)?mejores\s+(?:cl[ií]nicas|veterinarias)\b|\bla\s+mejor\s+(?:cl[ií]nica|veterinaria)\b|\btop[ -]?\d+\s+(?:de\s+)?(?:cl[ií]nicas|veterinarias)\b/gi },
];

const ALLOWED_PAIRS = {
  public_runtime: ['remove', 'replace_with_emergency_access'],
  public_copy: ['remove', 'replace_with_emergency_access'],
  public_contract: ['remove', 'replace_with_emergency_access'],
  admin_legacy: ['retain_admin_only'],
  rejection_fixture: ['exclude_from_public_bundle'],
};

const REQUIRED_FIELDS = ['path', 'locator', 'consumerKind', 'classification', 'sha256', 'sourceCommit', 'ownerIssue', 'transitionPolicy'];

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const toPosix = (p) => p.split(sep).join('/');

function isTextFile(path) {
  const dot = path.lastIndexOf('.');
  return dot !== -1 && TEXT_EXTENSIONS.has(path.slice(dot).toLowerCase());
}

/** Términos encontrados en un texto, sin repetir, en orden estable. */
export function termsIn(text) {
  const found = [];
  for (const term of TERMS) {
    term.re.lastIndex = 0;
    if (term.re.test(text)) found.push(term);
  }
  return found;
}

/** Clasifica un uso en el código fuente según la ruta y el tipo de término. */
export function classifySource(path, termIds) {
  if (/^src\/(pages|lib|components)\/admin\//.test(path) || /^src\/pages\/api\/admin\//.test(path)) {
    return { consumerKind: 'admin', classification: 'admin_legacy', transitionPolicy: 'retain_admin_only', ownerIssue: '#45' };
  }
  if (path.startsWith('src/content/clinicas/')) {
    return { consumerKind: 'clinic-content', classification: 'public_contract', transitionPolicy: 'replace_with_emergency_access', ownerIssue: '#41' };
  }
  if (/agent|openapi|llms|\/api\/|\/md\//i.test(path)) {
    return { consumerKind: 'agent-contract', classification: 'public_contract', transitionPolicy: 'replace_with_emergency_access', ownerIssue: '#42' };
  }
  if (path === 'src/lib/clinic-schema.ts') {
    return { consumerKind: 'content-schema', classification: 'public_contract', transitionPolicy: 'replace_with_emergency_access', ownerIssue: '#41' };
  }
  if (path === 'src/lib/clinic-evidence.ts') {
    return { consumerKind: 'evidence-reader', classification: 'public_runtime', transitionPolicy: 'replace_with_emergency_access', ownerIssue: '#43' };
  }
  if (path === 'src/lib/schedule.ts') {
    return { consumerKind: 'availability-resolver', classification: 'public_runtime', transitionPolicy: 'replace_with_emergency_access', ownerIssue: '#39' };
  }
  const consumerKind = path.startsWith('src/pages/') ? 'page' : path.startsWith('src/components/') ? 'component' : 'source';
  // Texto visible sin lectura del dato: se quita. Si la línea lee el dato, se reemplaza por el resolver.
  const readsData = termIds.includes('emergency_tier') || termIds.includes('data-tier');
  const isCopy = TERMS.some((t) => t.kind === 'copy' && termIds.includes(t.id));
  if (isCopy && !readsData) {
    return { consumerKind, classification: 'public_copy', transitionPolicy: 'remove', ownerIssue: '#40' };
  }
  return { consumerKind, classification: 'public_runtime', transitionPolicy: 'replace_with_emergency_access', ownerIssue: '#40' };
}

/** Clasifica un archivo de la salida pública generada. */
export function classifyDist(path) {
  const isAgent = /(^|\/)(md|api|\.well-known)\/|llms\.txt$|openapi|\.json$/i.test(path);
  if (isAgent) return { consumerKind: 'dist-contract', classification: 'public_contract', transitionPolicy: 'replace_with_emergency_access', ownerIssue: '#42' };
  if (/\.(m?js)$/.test(path)) return { consumerKind: 'dist-script', classification: 'public_runtime', transitionPolicy: 'replace_with_emergency_access', ownerIssue: '#40' };
  return { consumerKind: 'dist-page', classification: 'public_copy', transitionPolicy: 'replace_with_emergency_access', ownerIssue: '#40' };
}

/** Quita el hash de los nombres de bundles para que el baseline no cambie en cada build. */
export function normalizeDistPath(path) {
  return path.replace(/([._-])[A-Za-z0-9_-]{8,}(\.(?:m?js|css|json))$/, '$1[hash]$2');
}

/**
 * Usos en un archivo fuente: una entrada por línea con algún término.
 * La huella es el SHA-256 de la línea sin espacios al borde; el localizador lleva
 * los términos y la línea del commit de origen, solo como referencia.
 */
export function scanSourceText(path, text, sourceCommit) {
  const entries = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const terms = termsIn(line);
    if (terms.length === 0) return;
    const content = line.trim();
    entries.push({
      path,
      locator: `${terms.map((t) => t.id).join('+')}@L${index + 1}`,
      ...classifySource(path, terms.map((t) => t.id)),
      sha256: sha256(content),
      sourceCommit,
    });
  });
  return entries;
}

/**
 * Usos en un archivo generado: el código minificado no tiene líneas útiles, así que
 * se cuenta cada término por archivo. La huella es el SHA-256 de «término:cantidad».
 */
export function scanDistText(path, text, sourceCommit) {
  const entries = [];
  for (const term of TERMS) {
    term.re.lastIndex = 0;
    const count = (text.match(term.re) || []).length;
    if (count === 0) continue;
    entries.push({
      path,
      locator: `${term.id}x${count}`,
      ...classifyDist(path),
      sha256: sha256(`${term.id}:${count}`),
      sourceCommit,
    });
  }
  return entries;
}

function listSourceFiles(root) {
  const out = execFileSync('git', ['ls-files', '-z', '--', ...SOURCE_ROOTS], { cwd: root, encoding: 'utf8' });
  return out.split('\0').filter(Boolean).filter(isTextFile).sort();
}

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

export function scanTree(root, { distDir = null, sourceCommit = 'working-tree' } = {}) {
  const entries = [];
  for (const path of listSourceFiles(root)) {
    entries.push(...scanSourceText(path, readFileSync(join(root, path), 'utf8'), sourceCommit));
  }
  if (distDir) {
    const absDist = join(root, distDir);
    if (!existsSync(absDist)) throw new Error(`No existe ${distDir}. Corre el build antes de revisar la salida generada.`);
    for (const full of walk(absDist).sort()) {
      const rel = toPosix(relative(root, full));
      if (!isTextFile(rel)) continue;
      entries.push(...scanDistText(normalizeDistPath(rel), readFileSync(full, 'utf8'), sourceCommit));
    }
  }
  return entries;
}

/** Valida forma, enums y pares permitidos del baseline. Devuelve una lista de problemas. */
export function validateBaseline(baseline) {
  const problems = [];
  if (!baseline || baseline.schemaVersion !== 1 || !Array.isArray(baseline.entries)) {
    return ['El baseline debe tener schemaVersion 1 y una lista entries.'];
  }
  baseline.entries.forEach((entry, i) => {
    for (const field of REQUIRED_FIELDS) {
      if (typeof entry[field] !== 'string' || entry[field] === '') problems.push(`entries[${i}]: falta ${field}`);
    }
    const allowed = ALLOWED_PAIRS[entry.classification];
    if (!allowed) problems.push(`entries[${i}] (${entry.path}): classification desconocida «${entry.classification}»`);
    else if (!allowed.includes(entry.transitionPolicy)) {
      problems.push(`entries[${i}] (${entry.path}): ${entry.classification} no admite transitionPolicy «${entry.transitionPolicy}»`);
    }
    if (!/^#\d+$/.test(entry.ownerIssue || '')) problems.push(`entries[${i}] (${entry.path}): ownerIssue debe ser «#número»`);
    if (/^dist\//.test(entry.path) && ['admin_legacy', 'rejection_fixture'].includes(entry.classification)) {
      problems.push(`entries[${i}] (${entry.path}): ${entry.classification} no puede estar en la salida pública`);
    }
  });
  return problems;
}

const keyOf = (entry) => `${entry.path}\u0000${entry.locator.split('@')[0]}\u0000${entry.sha256}`;

function countByKey(entries) {
  const counts = new Map();
  for (const entry of entries) {
    const key = keyOf(entry);
    const slot = counts.get(key) || { entry, count: 0 };
    slot.count += 1;
    counts.set(key, slot);
  }
  return counts;
}

/**
 * Compara los usos actuales con el baseline. Un uso cuenta como heredado solo si
 * coinciden ruta, términos y huella exactos, y no supera las veces registradas.
 * Quitar usos está permitido; los que sobran en el baseline se informan para podarlos.
 */
export function compareWithBaseline(baselineEntries, currentEntries) {
  const allowed = countByKey(baselineEntries);
  const current = countByKey(currentEntries);
  const added = [];
  const removed = [];
  for (const [key, { entry, count }] of current) {
    const extra = count - (allowed.get(key)?.count || 0);
    for (let i = 0; i < extra; i += 1) added.push(entry);
  }
  for (const [key, { entry, count }] of allowed) {
    const missing = count - (current.get(key)?.count || 0);
    for (let i = 0; i < missing; i += 1) removed.push(entry);
  }
  return { added, removed };
}

/** Entradas que un cambio de baseline agrega frente al baseline de la referencia base. */
export function baselineGrowth(baseEntries, headEntries) {
  return compareWithBaseline(baseEntries, headEntries).added;
}

function readBaselineAt(root, ref) {
  try {
    const text = execFileSync('git', ['show', `${ref}:${BASELINE_PATH}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function describe(entry) {
  return `  ${entry.path} · ${entry.locator} · ${entry.classification} · ${entry.sha256.slice(0, 12)} · ${entry.ownerIssue}`;
}

function parseArgs(argv) {
  const args = { dist: null, base: null, write: false, sourceCommit: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dist') args.dist = argv[++i];
    else if (arg === '--base') args.base = argv[++i];
    else if (arg === '--write-baseline') args.write = true;
    else if (arg === '--source-commit') args.sourceCommit = argv[++i];
    else throw new Error(`Argumento desconocido: ${arg}`);
  }
  return args;
}

function main() {
  const root = process.cwd();
  const args = parseArgs(process.argv.slice(2));
  const baselineFile = join(root, BASELINE_PATH);

  if (args.write) {
    const sourceCommit = args.sourceCommit || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    const entries = scanTree(root, { distDir: args.dist, sourceCommit });
    if (!args.dist && existsSync(baselineFile)) {
      // Sin --dist se regenera solo la parte de fuente: se conservan las entradas de la salida generada.
      const previous = JSON.parse(readFileSync(baselineFile, 'utf8'));
      entries.push(...previous.entries.filter((e) => e.path.startsWith('dist/')));
    }
    const baseline = {
      schemaVersion: 1,
      description: 'Usos públicos de tiers heredados y congelados por el candado de #45. Solo se permite quitarlos. Ver scripts/verification/tier-freeze.mjs y docs/sdd-retirada-tiers-publicos.md.',
      sourceCommit,
      gate: 'scripts/verification/tier-freeze.mjs',
      terms: TERMS.map((t) => ({ id: t.id, pattern: t.re.source, flags: t.re.flags })),
      entries,
    };
    const problems = validateBaseline(baseline);
    if (problems.length) throw new Error(`El baseline generado no es válido:\n${problems.join('\n')}`);
    writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`);
    console.log(`Baseline escrito en ${BASELINE_PATH}: ${entries.length} usos heredados.`);
    return 0;
  }

  if (!existsSync(baselineFile)) {
    console.error(`Falta ${BASELINE_PATH}. Genéralo con --write-baseline en una PR revisada.`);
    return 1;
  }
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'));
  let failed = false;

  const problems = validateBaseline(baseline);
  if (problems.length) {
    console.error(`El baseline no es válido:\n${problems.join('\n')}`);
    failed = true;
  }

  const checkingDist = Boolean(args.dist);
  const relevantBaseline = baseline.entries.filter((e) => checkingDist || !e.path.startsWith('dist/'));
  const current = scanTree(root, { distDir: args.dist });
  const { added, removed } = compareWithBaseline(relevantBaseline, current);

  if (added.length) {
    failed = true;
    console.error(`Hay ${added.length} usos públicos de tiers que no están en el baseline (nuevos o modificados):`);
    added.forEach((entry) => console.error(describe(entry)));
    console.error('Los tiers salen de toda superficie pública (SDD). Usa la salida de resolveEmergencyAccess en su lugar.');
  }
  if (removed.length) {
    console.log(`Se quitaron ${removed.length} usos heredados. Bien: puedes podar el baseline con --write-baseline en la misma PR.`);
    removed.forEach((entry) => console.log(describe(entry)));
  }

  if (args.base) {
    const baseBaseline = readBaselineAt(root, args.base);
    if (baseBaseline) {
      const growth = baselineGrowth(baseBaseline.entries, baseline.entries);
      if (growth.length) {
        failed = true;
        console.error(`El baseline crece ${growth.length} entradas frente a ${args.base}. Solo se permite quitar deuda; un cambio de huella necesita revisión explícita del auditor:`);
        growth.forEach((entry) => console.error(describe(entry)));
      }
    } else {
      console.log(`${args.base} aún no tiene baseline: esta PR lo crea (arranque del candado).`);
    }
  }

  if (!failed) {
    console.log(`Candado de tiers OK: ${current.length} usos, todos heredados del baseline${checkingDist ? ' (fuente y salida generada)' : ' (fuente)'}.`);
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
