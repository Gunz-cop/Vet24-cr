// Contraejemplos de la revisión independiente (commit 6786120).
// Ejecutar desde la raíz:  node docs/auditorias/motor-fichas/revision-independiente/contraejemplos.mjs
// Cada caso imprime el comportamiento OBSERVADO. "DEFECTO" = el resultado contradice
// el requisito citado en el informe. No modifica archivos del repositorio.
import { debtBaselineSchema } from '../../../../scripts/clinics/data-debt.ts';
import { inspectClinicDocument } from '../../../../scripts/clinics/clinic-frontmatter.ts';
import { readDebtCatalog } from '../../../../scripts/clinics/debt-catalog.ts';
import { parseEvidence } from '../../../../src/lib/clinic-evidence.ts';
import { candidateObservations, reviewEvidenceField } from '../../../../scripts/clinics/evidence-observations.ts';

const out = [];
const report = (id, ok, detail) => { out.push({ id, resultado: ok ? 'DEFECTO reproducido' : 'no reproducido', detail }); };
const now = new Date('2026-11-29T12:00:00Z');
const observedAt = '2026-11-01T12:00:00Z';
const source = { id: 's1', kind: 'official_site', url: 'https://clinic.example/contacto', consultedAt: observedAt, capturedBy: 'operator',
  scope: 'branch', branchSlug: 'sede', provenanceId: 'original', reuse: 'public_fact', access: 'available' };
const fact = { field: 'telefono1', value: '2222-1234', status: 'reported', confidence: 'high', sources: ['s1'], observedAt, reviewBy: '2026-12-15' };
const v2 = (p = {}) => ({ schemaVersion: 2, slug: 'sede', observedAt, identity: {}, sources: [source], facts: [fact], conflicts: [], checks: [], pending: [], ...p });
const parse = raw => { const r = parseEvidence(raw, 'sede'); if (!r.success) throw new Error(r.errors.join('; ')); return r.data; };
const review = (raw, field, current) => reviewEvidenceField(parse(raw), field, now, { current });

// ---------------------------------------------------------------- Deuda
{ // D-04 precisión sub-milisegundo: vigencia real 30 d + 0,9 ms aceptada
  const r = debtBaselineSchema.safeParse({ schemaVersion: 1, baselineCommit: 'c'.repeat(40), generatedAt: '2026-11-01T00:00:00Z', entries: [{
    slug: 'sede', ruleId: 'legacy_url:web', recordSha256: 'a'.repeat(64), reason: 'x', owner: 'reviewer',
    createdAt: '2026-11-01T00:00:00Z', expiresAt: '2026-12-01T00:00:00.0009Z', reviewRef: 'https://github.com/Gunz-cop/Vet24-cr/issues/28' }] });
  report('D-04', r.success, { schemaAcepta: r.success });
}
{ // D-05 claves JSON duplicadas: JSON.parse conserva la última, el revisor ve la primera
  const text = '{"a":"2026-12-01T00:00:00Z","a":"2026-12-29T00:00:00Z"}';
  report('D-05', JSON.parse(text).a === '2026-12-29T00:00:00Z', { parsed: JSON.parse(text) });
}
{ // D-06 territory_review es severidad error y no es eximible (Isla del Coco)
  const doc = ['---', 'id: 1', 'nombre: Prueba', 'provincia: Puntarenas', 'zona: Isla', 'direccion: Calle', 'horarioTexto: Por confirmar',
    'categoriaHorario: Horario normal', 'emergencias24h: false', 'atiendeExoticos: false', 'cirugiaEmergencia: false', 'slug: sede',
    'estado: pendiente', 'copyDiferenciador: Texto', 'latitude: 5.53', 'longitude: -87.05', '---', 'Texto', ''].join('\n');
  const ins = inspectClinicDocument('src/content/clinicas/sede.md', Buffer.from(doc));
  const t = ins.issues.find(i => i.code === 'territory_review');
  report('D-06', t?.severity === 'error', { issue: t });
}
{ // contexto: catálogo real
  const { records } = readDebtCatalog('HEAD');
  out.push({ id: 'ctx', detail: { fichas: records.length, conErrores: records.filter(r => r.errors.length).length } });
}

// ---------------------------------------------------------------- Evidencia
{ // E-01 referencia "opaca" con teléfono con guiones
  const ok = ['8888-8888', '506-8888-8888', '8.8.8.8.8.8.8.8'].map(reference =>
    parseEvidence(v2({ sources: [source, { id: 'd1', kind: 'direct_confirmation', method: 'telefono', reference, consultedAt: observedAt, capturedBy: 'operator' }] }), 'sede').success);
  report('E-01', ok.some(Boolean), { aceptadas: ok });
}
{ // E-02 datos personales en url, note, branchNote, action, resolution
  const r = parseEvidence(v2({
    sources: [{ ...source, url: 'https://wa.me/50688888888', note: 'Lo confirmó Juan Pérez al 8888-8888, juan@example.com' }],
    identity: { branchNote: 'Dueña: María, cédula 1-1111-1111' },
    pending: [{ field: 'telefono1', level: 2, action: 'Llamar a la Dra. al 7777-7777' }],
    conflicts: [{ field: 'nombre', values: [{ informante: 'Pedro', tel: '6666-6666' }], sources: ['s1'], status: 'resolved', resolution: 'Según Pedro 6666-6666' }],
  }), 'sede');
  report('E-02', r.success, { aceptado: r.success });
}
{ // E-03 un valor rechazado reaparece como propuesta
  const r = review(v2({ sources: [source, { ...source, id: 's2', provenanceId: 'otra' }],
    facts: [{ ...fact, value: '2222-0000', status: 'rejected' }, { ...fact, value: '2222-0000', sources: ['s2'] }] }), 'telefono1', '2222-1234');
  report('E-03', r.action === 'propose', r);
}
{ // E-04 URL peligrosa como candidata de web
  const r = review(v2({ facts: [{ ...fact, field: 'web', value: 'javascript:alert(1)' }] }), 'web', 'https://clinic.example/');
  report('E-04', r.action === 'propose', r);
}
{ // E-05 valor equivalente produce propuesta de cambio
  const a = review(v2({ facts: [{ ...fact, value: '2222 1234' }] }), 'telefono1', '2222-1234');
  const b = review(v2({ facts: [{ ...fact, field: 'web', value: 'https://clinic.example/' }] }), 'web', 'clinic.example');
  report('E-05', a.action === 'propose' && b.action === 'propose', { telefono: a, web: b });
}
{ // E-06 fuente consultada en 2019 con hecho "fresco"
  const r = candidateObservations(parse(v2({ sources: [{ ...source, consultedAt: '2019-01-01T00:00:00Z', publishedAt: '2018-01-01T00:00:00Z' }] })), 'telefono1', now);
  report('E-06', r.length === 1, r);
}
{ // E-07 cierre permanente declarado en checks no impide la propuesta
  const r = review(v2({ checks: [{ provider: 'official_site', checkedAt: observedAt, outcome: 'closed_permanently', codes: [] }] }), 'telefono1', '2222-9999');
  report('E-07', r.action === 'propose', r);
}
{ // E-08 conflicto v1 desaparece: keep/no_usable_evidence
  const v1 = { schemaVersion: 1, slug: 'sede', observedAt, fuentes: [{ url: 'https://a.example', tipo: 'web' }, { url: 'https://b.example', tipo: 'facebook' }],
    facts: [], conflicts: [{ field: 'telefono1', values: ['2222-1234', '2222-9999'], references: [0, 1], resolution: '' }] };
  const r = reviewEvidenceField(parse(v1), 'telefono1', now, { current: '2222-1234' });
  report('E-08', r.action === 'keep', r);
}
{ // E-09 location 0,0 y latitud imposible
  const ok = [[0, 0], [999, -999]].map(([lat, lng]) => parseEvidence(v2({ facts: [{ ...fact, field: 'location', value: { lat, lng, location_source: 'operator_pin' } }] }), 'sede').success);
  report('E-09', ok.every(Boolean), { aceptadas: ok });
}
{ // E-10 divergencia con validSidecar del panel (api.ts:196-210): IP pública y espacios
  const ok = ['https://8.8.8.8/x', 'https://a.example/a b'].map(url => parseEvidence({ schemaVersion: 1, slug: 'sede', observedAt,
    fuentes: [{ url, tipo: 'web' }], facts: [], conflicts: [] }, 'sede').success);
  report('E-10', ok.every(x => !x), { lectorNuevoAcepta: ok, panelAcepta: [true, true] });
}
{ // E-11 supersedes/decisionId colgantes y hecho posterior al documento
  const r = parseEvidence(v2({ observedAt: '2026-10-01T00:00:00Z', facts: [{ ...fact, supersedes: 'noexiste', observedAt }] }), 'sede');
  report('E-11', r.success, { aceptado: r.success });
}
{ // E-12 cambio de identidad (nombre) propuesto con una sola fuente "reported"
  const r = review(v2({ facts: [{ ...fact, field: 'nombre', value: 'PETS+ Gravilias' }] }), 'nombre', 'PETS+ San Antonio');
  report('E-12', r.action === 'propose', r);
}
{ // E-13 tarea pendiente de nivel 3 sobre el campo no frena la propuesta
  const r = review(v2({ pending: [{ field: 'telefono1', level: 3, action: 'Confirmar con la sede' }] }), 'telefono1', '2222-9999');
  report('E-13', r.action === 'propose', r);
}
{ // E-14 valor sin límite de tamaño
  const r = candidateObservations(parse(v2({ facts: [{ ...fact, field: 'direccion', value: 'x'.repeat(1_000_000) }] })), 'direccion', now);
  report('E-14', r.length === 1, { longitud: r[0]?.value.length });
}
console.log(JSON.stringify(out, (k, v) => typeof v === 'string' && v.length > 200 ? v.slice(0, 40) + '…' : v, 2));
