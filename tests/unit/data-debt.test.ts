import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateGate, parseLedger, canonicalLedger, codeownersFor, debtBaselineSchema, territoryLedgerSchema,
  DEBT_LEDGER_PATH, type DebtBaseline, type DebtRecord, type GateContext, type GateInput,
} from '../../scripts/clinics/data-debt.ts';

// Every assertion compares the exact error list, so a case cannot pass for a
// different reason than the one it names (audit H-04).
const hash = 'a'.repeat(64), blob = 'b'.repeat(40), mb = 'c'.repeat(40);
const now = new Date('2026-11-29T18:00:00Z');
const entry = { slug: 'sede', ruleId: 'legacy_url:web', recordSha256: hash, reason: 'Formato histórico pendiente', owner: 'reviewer',
  createdAt: '2026-11-29T00:00:00Z', expiresAt: '2026-12-29T00:00:00Z', reviewRef: 'https://github.com/Gunz-cop/Vet24-cr/issues/28' } as const;
const ledger = (p: Partial<DebtBaseline> = {}, entries: unknown[] = [entry]) =>
  canonicalLedger({ schemaVersion: 1, baselineCommit: mb, generatedAt: '2026-11-29T00:00:00Z', entries, ...p });
const record: DebtRecord = { slug: 'sede', path: 'src/content/clinicas/sede.md', recordSha256: hash, gitBlob: blob, errors: ['legacy_url:web'], coordinates: { latitude: 9.93, longitude: -84.08 } };
const cx: GateContext = { mergeBase: mb, changedPaths: [], ledgerInBaseHistory: true, baselineCommitIsAncestor: true, debtOwners: ['reviewer'], territoryOwners: ['reviewer'] };
const run = (p: Partial<GateInput> = {}) => validateGate({
  baseDebt: ledger(), headDebt: ledger(), baseTerritory: null, headTerritory: null,
  baseRecords: [record], headRecords: [record], now, context: cx, ...p,
});
const errs = (p: Partial<GateInput> = {}) => run(p).errors;
const K = 'sede:legacy_url:web';

test('deuda exacta y vigente exime solo el blob intacto', () => {
  assert.deepEqual(run(), { mode: 'steady', errors: [], waived: [K], reviewed: [] });
});

test('ausencia, borrado y ledger inválido fallan con causa propia', () => {
  assert.deepEqual(errs({ baseDebt: null, headDebt: null }), ['missing_baseline']);
  assert.deepEqual(errs({ headDebt: null }), ['deleted_baseline']);
  assert.deepEqual(errs({ headDebt: '{' }), ['head_ledger:invalid_json']);
  assert.deepEqual(errs({ baseDebt: '{' }), ['base_ledger:invalid_json']);
});

test('cambiar cualquier campo de una entrada existente es deuda nueva (valores válidos para el schema)', () => {
  const short = { ...entry, expiresAt: '2026-12-28T00:00:00Z' }; // 29 días: deja margen para mover createdAt
  for (const change of [
    { createdAt: '2026-11-28T12:00:00Z' },   // 29,5 días: sigue siendo válido
    { reason: 'Formato histórico revisado' },
    { expiresAt: '2026-12-27T00:00:00Z' },   // acortar también es cambio
    { expiresAt: '2026-12-28T00:00:01Z' },   // prórroga de un segundo
    { owner: 'otra-persona' },
    { reviewRef: 'https://github.com/Gunz-cop/Vet24-cr/pull/53' },
    { recordSha256: 'd'.repeat(64) },
  ]) {
    const head = ledger({}, [{ ...short, ...change }]);
    assert.equal(parseLedger(head, debtBaselineSchema).status, 'ok', JSON.stringify(change));
    assert.deepEqual(errs({ baseDebt: ledger({}, [short]), headDebt: head }), ['new_or_changed_debt:' + K, 'unwaived:' + K], JSON.stringify(change));
  }
});

test('ampliar (otra sede o regla) y cambiar metadatos fallan', () => {
  const extra = { ...record, slug: 'zeta', path: 'src/content/clinicas/zeta.md' };
  assert.deepEqual(errs({ headDebt: ledger({}, [entry, { ...entry, slug: 'zeta' }]), baseRecords: [record, extra], headRecords: [record, extra] }),
    ['new_or_changed_debt:zeta:legacy_url:web', 'unwaived:zeta:legacy_url:web']);
  const facebook = { ...record, errors: ['legacy_url:facebook', 'legacy_url:web'] };
  assert.deepEqual(errs({ headDebt: ledger({}, [{ ...entry, ruleId: 'legacy_url:facebook' }, entry]), baseRecords: [facebook], headRecords: [facebook] }),
    ['new_or_changed_debt:sede:legacy_url:facebook', 'unwaived:sede:legacy_url:facebook']);
  assert.deepEqual(errs({ headDebt: ledger({ generatedAt: '2026-11-29T01:00:00Z' }) }), ['baseline_metadata_changed']);
  assert.deepEqual(errs({ context: { ...cx, baselineCommitIsAncestor: false } }), ['baseline_commit_not_ancestor']);
});

test('vencida exactamente en expiresAt, creación futura y baseline futuro', () => {
  assert.deepEqual(errs({ now: new Date('2026-12-29T00:00:00Z') }), ['expired_or_future_debt:' + K, 'unwaived:' + K]);
  assert.deepEqual(errs({ now: new Date('2026-11-28T00:00:00Z') }), ['expired_or_future_debt:' + K, 'future_baseline', 'unwaived:' + K].sort());
  assert.deepEqual(errs({ now: new Date(Number.NaN) }), ['invalid_clock']);
});

test('blob, ruta o hash distintos invalidan la deuda aunque el hash LF coincida', () => {
  for (const patch of [{ gitBlob: 'e'.repeat(40) }, { recordSha256: 'e'.repeat(64) }, { path: 'src/content/clinicas/otro.md' }]) {
    assert.deepEqual(errs({ headRecords: [{ ...record, ...patch }] }), ['changed_or_missing_record:' + K, 'unwaived:' + K], JSON.stringify(patch));
  }
  assert.deepEqual(errs({ headRecords: [record, record] }), ['duplicate_record']);
});

test('retirar la entrada al resolver pasa; deuda huérfana o retirada sin corregir fallan', () => {
  const fixed = { ...record, gitBlob: 'e'.repeat(40), recordSha256: 'f'.repeat(64), errors: [] };
  assert.deepEqual(run({ headDebt: ledger({}, []), headRecords: [fixed] }), { mode: 'steady', errors: [], waived: [], reviewed: [] });
  assert.deepEqual(errs({ headRecords: [fixed] }), ['changed_or_missing_record:' + K]);
  assert.deepEqual(errs({ headDebt: ledger({}, []) }), ['unwaived:' + K]);
  const sameBlobNoError = { ...record, errors: [] };
  assert.deepEqual(errs({ baseRecords: [sameBlobNoError], headRecords: [sameBlobNoError] }), ['stale_or_unfounded_debt:' + K]);
});

test('reglas reales no eximibles nunca son deuda (ids que produce el catálogo)', () => {
  const blocking = ['bom:frontmatter', 'duplicate_id:id', 'unsafe_or_invalid_url:web', 'invalid_coordinates:coordinates'];
  assert.deepEqual(errs({ headRecords: [{ ...record, errors: [...record.errors, ...blocking] }] }), blocking.map(b => 'unwaived:sede:' + b).sort());
  for (const ruleId of blocking) assert.equal(debtBaselineSchema.safeParse({ ...JSON.parse(ledger()), entries: [{ ...entry, ruleId }] }).success, false, ruleId);
});

test('H-07: fechas con precisión exacta de segundos y calendario válido', () => {
  const ok = (p: object) => debtBaselineSchema.safeParse({ ...JSON.parse(ledger()), entries: [{ ...entry, ...p }] }).success;
  assert.equal(ok({}), true);
  assert.equal(ok({ expiresAt: '2026-12-29T00:00:00.0009Z' }), false); // truncaría a 30 días exactos
  assert.equal(ok({ expiresAt: '2026-12-29T00:00:00.000Z' }), false);
  // Date.parse would roll these over to 2026-12-01 / 2026-12-02 and keep a valid duration.
  assert.equal(ok({ expiresAt: '2026-11-31T00:00:00Z' }), false);
  assert.equal(ok({ expiresAt: '2026-12-01T24:00:00Z' }), false);
  assert.equal(ok({ expiresAt: '2026-12-01T00:00:00Z' }), true);
  assert.equal(ok({ expiresAt: '2026-12-29T00:00:00+00:00' }), false);
  assert.equal(ok({ expiresAt: '2026-12-29T00:00:01Z' }), false); // 30 días + 1 s
});

test('H-06: JSON canónico obligatorio (duplicados, orden, formato)', () => {
  const text = ledger();
  assert.equal(parseLedger(text, debtBaselineSchema).status, 'ok');
  const dup = text.replace('"expiresAt": "2026-12-29T00:00:00Z"', '"expiresAt": "2026-12-01T00:00:00Z",\n      "expiresAt": "2026-12-29T00:00:00Z"');
  assert.notEqual(dup, text);
  assert.equal(JSON.parse(dup).entries[0].expiresAt, '2026-12-29T00:00:00Z'); // lo que haría JSON.parse
  assert.deepEqual(parseLedger(dup, debtBaselineSchema), { status: 'invalid', error: 'non_canonical_json' });
  assert.deepEqual(errs({ headDebt: dup }), ['head_ledger:non_canonical_json']);
  const reordered = JSON.stringify({ entries: JSON.parse(text).entries, schemaVersion: 1, baselineCommit: mb, generatedAt: '2026-11-29T00:00:00Z' }, null, 2) + '\n';
  assert.deepEqual(parseLedger(reordered, debtBaselineSchema), { status: 'invalid', error: 'non_canonical_json' });
  assert.deepEqual(parseLedger(text.trimEnd(), debtBaselineSchema), { status: 'invalid', error: 'non_canonical_json' });
  assert.deepEqual(parseLedger(text.replace(/\n/g, '\r\n'), debtBaselineSchema), { status: 'invalid', error: 'non_canonical_json' });
});

test('H-08: razón pública de una línea y owner con formato GitHub', () => {
  const ok = (p: object) => debtBaselineSchema.safeParse({ ...JSON.parse(ledger()), entries: [{ ...entry, ...p }] }).success;
  for (const reason of ['Línea\nsegunda', 'Tel 8888-8888', 'Escribir a x@example.com', ' borde', 'Cédula 1-1111-1111', 'tab\there']) assert.equal(ok({ reason }), false, reason);
  assert.equal(ok({ reason: 'Formato URL heredado; corregir en I03 (#29)' }), true);
  for (const owner of ['a--b', '-a', 'a-', 'a'.repeat(40), '']) assert.equal(ok({ owner }), false, owner);
  assert.equal(ok({ owner: 'Gunz-cop' }), true);
});

// ---------------------------------------------------------------- bootstrap (H-02)
const fresh: GateContext = { ...cx, ledgerInBaseHistory: false, changedPaths: [DEBT_LEDGER_PATH] };
const boot = (p: Partial<GateInput> = {}) => run({ baseDebt: null, context: fresh, ...p });
test('bootstrap exacto: inventario completo de la merge-base y aprobación de CODEOWNER', () => {
  assert.deepEqual(boot(), { mode: 'bootstrap', errors: [], waived: [K], reviewed: [] });
});
test('bootstrap: cada desviación falla con su propia causa', () => {
  const other = { ...record, slug: 'otra', path: 'src/content/clinicas/otra.md' };
  const cases: [string, Partial<GateInput>, string[]][] = [
    ['entrada extra', { headDebt: ledger({}, [{ ...entry, slug: 'otra' }, entry]), baseRecords: [record, { ...other, errors: [] }], headRecords: [record, { ...other, errors: [] }] },
      ['bootstrap_extra_entry:otra:legacy_url:web', 'stale_or_unfounded_debt:otra:legacy_url:web']],
    ['entrada omitida', { baseRecords: [record, other], headRecords: [record, other] }, ['bootstrap_missing_entry:otra:legacy_url:web', 'unwaived:otra:legacy_url:web']],
    ['hash distinto', { headDebt: ledger({}, [{ ...entry, recordSha256: 'd'.repeat(64) }]) }, ['bootstrap_hash:' + K, 'changed_or_missing_record:' + K, 'unwaived:' + K]],
    ['createdAt≠generatedAt', { headDebt: ledger({ generatedAt: '2026-11-29T01:00:00Z' }) }, ['bootstrap_created_at:' + K]],
    ['baselineCommit≠merge-base', { headDebt: ledger({ baselineCommit: 'd'.repeat(40) }) }, ['bootstrap_baseline_commit']],
    ['toca una ficha', { context: { ...fresh, changedPaths: [DEBT_LEDGER_PATH, 'src/content/clinicas/sede.md'] } }, ['bootstrap_scope:src/content/clinicas/sede.md']],
    ['toca el validador', { context: { ...fresh, changedPaths: [DEBT_LEDGER_PATH, 'scripts/clinics/data-debt.ts'] } }, ['bootstrap_scope:scripts/clinics/data-debt.ts']],
    ['ledger ya existió (borrado y recreado = prórroga)', { context: { ...fresh, ledgerInBaseHistory: true } }, ['bootstrap_already_used']],
    ['sin CODEOWNERS', { context: { ...fresh, debtOwners: [] } }, ['bootstrap_requires_codeowners']],
    ['owner no es CODEOWNER', { context: { ...fresh, debtOwners: ['Gunz-cop'] } }, ['bootstrap_owner_not_codeowner:' + K]],
    ['regla no eximible en la base', { baseRecords: [{ ...record, errors: ['bom:frontmatter', 'legacy_url:web'] }], headRecords: [{ ...record, errors: ['bom:frontmatter', 'legacy_url:web'] }] },
      ['unwaived:sede:bom:frontmatter']],
    ['baseline futuro', { now: new Date('2026-11-28T23:59:59Z') }, ['expired_or_future_debt:' + K, 'future_baseline', 'unwaived:' + K].sort()],
    ['JSON no canónico', { headDebt: ledger().replace(/\n$/, '') }, ['head_ledger:non_canonical_json']],
  ];
  for (const [name, p, expected] of cases) assert.deepEqual(errs({ baseDebt: null, context: fresh, ...p }), expected.sort(), name);
});
test('con ledger en la base no hay bootstrap: reemplazarlo es deuda nueva', () => {
  const head = ledger({ generatedAt: '2026-11-29T06:00:00Z' }, [{ ...entry, createdAt: '2026-11-29T06:00:00Z', expiresAt: '2026-12-29T06:00:00Z' }]);
  assert.deepEqual(run({ headDebt: head, context: { ...fresh, ledgerInBaseHistory: true } }).errors,
    ['baseline_metadata_changed', 'new_or_changed_debt:' + K, 'unwaived:' + K]);
});

// ---------------------------------------------------------------- territorio (H-05)
const coco: DebtRecord = { slug: 'coco', path: 'src/content/clinicas/coco.md', recordSha256: 'f'.repeat(64), gitBlob: 'f'.repeat(40),
  errors: ['territory_review:coordinates'], coordinates: { latitude: 5.53, longitude: -87.05 } };
const review = { slug: 'coco', latitude: 5.53, longitude: -87.05, decision: 'verified_outside_reference_box',
  reason: 'Ubicación insular confirmada con fuente oficial (#28)', owner: 'reviewer', reviewedAt: '2026-11-29T00:00:00Z',
  reviewRef: 'https://github.com/Gunz-cop/Vet24-cr/issues/28' };
const territory = (entries: unknown[] = [review]) => canonicalLedger({ schemaVersion: 1, entries });
const T = 'coco:territory_review:coordinates';
const terr = (p: Partial<GateInput> = {}) => run({ baseRecords: [record, coco], headRecords: [record, coco], ...p });
test('revisión territorial: sin revisión bloquea; revisada con las mismas coordenadas pasa sin deuda', () => {
  assert.deepEqual(terr().errors, ['territory_unreviewed:' + T]);
  assert.deepEqual(terr({ headTerritory: territory() }), { mode: 'steady', errors: [], waived: [K], reviewed: [T] });
  assert.deepEqual(terr({ baseTerritory: territory(), headTerritory: territory(), context: { ...cx, territoryOwners: [] } }).errors, []);
});
test('revisión territorial: pin movido, revisor sin CODEOWNERS, revisión huérfana o futura fallan', () => {
  const moved = { ...coco, coordinates: { latitude: 5.54, longitude: -87.05 } };
  assert.deepEqual(terr({ headTerritory: territory(), headRecords: [record, moved] }).errors, ['stale_territory_review:coco', 'territory_unreviewed:' + T]);
  assert.deepEqual(terr({ headTerritory: territory(), context: { ...cx, territoryOwners: ['Gunz-cop'] } }).errors, ['territory_owner_not_codeowner:coco', 'territory_unreviewed:' + T]);
  assert.deepEqual(terr({ headTerritory: territory(), headRecords: [record, { ...coco, errors: [] }] }).errors, ['stale_territory_review:coco']);
  assert.deepEqual(terr({ headTerritory: territory([{ ...review, reviewedAt: '2026-11-30T00:00:00Z' }]) }).errors, ['future_territory_review:coco', 'territory_unreviewed:' + T]);
  assert.deepEqual(terr({ headTerritory: territory().replace(/\n$/, '') }).errors, ['territory_ledger:non_canonical_json', 'territory_unreviewed:' + T]);
  assert.equal(territoryLedgerSchema.safeParse({ schemaVersion: 1, entries: [review, review] }).success, false);
  assert.deepEqual(terr({ headTerritory: territory(), headRecords: [record, { ...coco, errors: ['invalid_coordinates:coordinates'] }] }).errors,
    ['stale_territory_review:coco', 'unwaived:coco:invalid_coordinates:coordinates']);
});

test('CODEOWNERS: gana la última regla; patrones no soportados no conceden owner', () => {
  const text = ['* @alguien', '# comentario', '/docs/admin/ @Gunz-cop @org/equipo correo@example.com', '/docs/admin/data-debt.json @Gunz-cop # deuda', '/scripts/**/*.ts @otro'].join('\n');
  assert.deepEqual(codeownersFor(text, 'docs/admin/data-debt.json'), ['Gunz-cop']);
  assert.deepEqual(codeownersFor(text, 'docs/admin/territory-reviews.json'), ['Gunz-cop']);
  assert.deepEqual(codeownersFor(text, 'scripts/clinics/data-debt.ts'), ['alguien']);
  assert.deepEqual(codeownersFor('/docs/admin/data-debt.json', 'docs/admin/data-debt.json'), []);
  assert.deepEqual(codeownersFor(null, 'docs/admin/data-debt.json'), []);
});

test('la propuesta de CODEOWNERS cubre todas las rutas protegidas y nombra un owner para cada ledger', async () => {
  const { readFileSync } = await import('node:fs');
  const { PROTECTED_PATHS, isProtected } = await import('../../scripts/clinics/trusted-debt-gate.ts');
  const text = readFileSync(new URL('../../docs/admin/deuda/propuesta-CODEOWNERS', import.meta.url), 'utf8');
  for (const p of PROTECTED_PATHS) assert.deepEqual(codeownersFor(text, p.endsWith('/') ? p + 'x' : p), ['Gunz-cop'], p);
  assert.deepEqual(codeownersFor(text, 'docs/admin/territory-reviews.json'), ['Gunz-cop']);
  assert.equal(isProtected('scripts/clinics/data-debt.ts'), true);
  assert.equal(isProtected('src/content/clinicas/sede.md'), false);
});
