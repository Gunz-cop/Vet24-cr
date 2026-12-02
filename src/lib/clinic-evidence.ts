import { z } from 'zod';
// Compatibility reader only: not yet wired to the admin writer or public projections.
const STORABLE_LOCATION_SOURCES = ['clinic_confirmed', 'official_site', 'operator_pin'] as const;
const googlePlaceIdSchema = z.string().max(512).regex(/^[A-Za-z0-9_-]{10,}$/);
function isSafeHttpsUrl(value: string): boolean {
  if (value.length > 2048 || /[\s\\]/.test(value)) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      u.hostname.includes('.') && !/^[\d.]+$/.test(u.hostname);
  } catch { return false; }
}

/**
 * Contrato de evidencia por ficha (`research/clinics/<slug>.json`), compartido por la API
 * admin, la CLI y CI. La v1 (formato de `validSidecar`) solo se acepta para leer; la
 * escritura v2 se habilitará únicamente tras migrar el panel y validar privacidad. Puro: sin red, sin fs, sin reloj implícito.
 */

const httpsUrl = z.string().refine((value) => isSafeHttpsUrl(value), 'URL HTTPS pública requerida');
const confidenceSchema = z.enum(['high', 'medium', 'low']);

// ---------------------------------------------------------------- v1 (solo lectura)

// Misma regla que `validUtcDate` de la API admin: termina en Z y Date.parse la acepta.
const v1UtcInstant = z.string().refine((value) => value.endsWith('Z') && Number.isFinite(Date.parse(value)), 'Fecha UTC inválida');
const v1Reference = z.number().int().min(0);

export const evidenceV1Schema = z.strictObject({
  schemaVersion: z.literal(1),
  slug: z.string().min(1),
  observedAt: v1UtcInstant,
  fuentes: z.array(z.strictObject({
    url: httpsUrl,
    tipo: z.string(),
    consultedAt: v1UtcInstant.optional(),
    publishedAt: v1UtcInstant.optional(),
  })),
  facts: z.array(z.strictObject({ field: z.string(), value: z.unknown(), references: z.array(v1Reference), confidence: confidenceSchema })),
  conflicts: z.array(z.strictObject({ field: z.string(), values: z.array(z.unknown()), references: z.array(v1Reference), resolution: z.string() })),
}).superRefine((evidence, ctx) => {
  const total = evidence.fuentes.length;
  for (const [kind, items] of [['facts', evidence.facts], ['conflicts', evidence.conflicts]] as const) {
    items.forEach((item, index) => item.references.forEach((ref, refIndex) => {
      if (ref >= total) ctx.addIssue({ code: 'custom', message: `Referencia ${ref} fuera de rango`, path: [kind, index, 'references', refIndex] });
    }));
  }
});

// ---------------------------------------------------------------- v2

export const EVIDENCE_STATUSES = ['new', 'under_review', 'confirmed', 'reported', 'conflicted', 'expired', 'rejected'] as const;
export type EvidenceStatus = typeof EVIDENCE_STATUSES[number];
export const SOURCE_KINDS = ['official_site', 'official_social', 'direct_confirmation', 'official_registry', 'operator_observation', 'legacy'] as const;
export type SourceKind = typeof SOURCE_KINDS[number];
/** Fuentes que no tienen URL pública: la confirmación directa, la observación propia y el dato heredado. */
const URL_OPTIONAL_KINDS: readonly SourceKind[] = ['direct_confirmation', 'operator_observation', 'legacy'];

const isoInstant = z.iso.datetime().refine(v => Number.isFinite(Date.parse(v)), 'Fecha UTC inválida');
const isoDate = z.iso.date();
const shortText = z.string().trim().min(1).max(280);
const sourceId = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, 'id de fuente inválido');
// Ruta en la ficha: "telefono1", "schedule_v1.days.1", "location".
const fieldPath = z.string().max(120).regex(/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*$/, 'Ruta de campo inválida');
// Id opaco: sin espacios y sin series de 8+ dígitos (evita guardar teléfonos; Ley 8968, P7).
const opaqueReference = z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/, 'Referencia opaca inválida').refine((value) => (value.match(/\d/g) ?? []).length < 7, 'La referencia no puede contener números telefónicos');
// Códigos sin valores de Google/Brave: "hours_mismatch:0,6", "inaccessible:js_required", "coord_drift_150".
const checkCode = z.string().regex(/^[a-z][a-z0-9_]*(?::(?:[0-6](?:,[0-6])*|[a-z][a-z_]*))?$/, 'Código de comprobación inválido').refine((value) => !/\d{4,}/.test(value), 'Un código no puede llevar valores');

export const locationFactValueSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  location_source: z.enum(STORABLE_LOCATION_SOURCES),
}).refine(v => v.lat !== 0 || v.lng !== 0, 'Ubicación 0,0 inválida');

const sourceSchema = z.strictObject({
  id: sourceId,
  kind: z.enum(SOURCE_KINDS),
  url: httpsUrl.optional(),
  platform: z.enum(['facebook', 'instagram', 'whatsapp', 'tiktok', 'web']).optional(),
  method: z.enum(['whatsapp', 'telefono', 'correo', 'formulario', 'presencial', 'navegador_dueno', 'motor']).optional(),
  reference: opaqueReference.optional(),
  consultedAt: isoInstant,
  publishedAt: isoInstant.optional(),
  capturedBy: z.enum(['engine', 'owner', 'operator', 'clinic']),
  note: shortText.optional(),
  scope: z.enum(['branch', 'brand', 'unresolved']).optional(),
  branchSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  provenanceId: sourceId.optional(),
  reuse: z.enum(['public_fact', 'candidate_only']).optional(),
  access: z.enum(['available', 'unavailable', 'invalid']).optional(),
}).superRefine((source, ctx) => {
  if (source.publishedAt && Date.parse(source.publishedAt)>Date.parse(source.consultedAt)) ctx.addIssue({code:'custom',path:['publishedAt'],message:'Publicación posterior a consulta'});
  if (source.scope === 'branch' && !source.branchSlug) ctx.addIssue({code:'custom',path:['branchSlug'],message:'Una fuente de sede requiere su identificador'});
  if (!source.url && !URL_OPTIONAL_KINDS.includes(source.kind)) ctx.addIssue({ code: 'custom', message: `La fuente ${source.kind} requiere url`, path: ['url'] });
  if (source.kind === 'direct_confirmation') {
    if (!source.reference) ctx.addIssue({ code: 'custom', message: 'La confirmación directa requiere reference', path: ['reference'] });
    if (!source.method) ctx.addIssue({ code: 'custom', message: 'La confirmación directa requiere method', path: ['method'] });
  }
});

const factSchema = z.strictObject({
  field: fieldPath,
  value: z.unknown(),
  status: z.enum(EVIDENCE_STATUSES),
  confidence: confidenceSchema,
  sources: z.array(sourceId).min(1).max(32),
  observedAt: isoInstant,
  reviewBy: isoDate,
  effectiveFrom: isoInstant.optional(),
  effectiveUntil: isoInstant.optional(),
  decisionId: sourceId.optional(),
  supersedes: sourceId.optional(),
}).superRefine((fact, ctx) => {
  if (fact.effectiveFrom && fact.effectiveUntil && Date.parse(fact.effectiveFrom)>=Date.parse(fact.effectiveUntil)) ctx.addIssue({code:'custom',path:['effectiveUntil'],message:'Intervalo efectivo inválido'});
  if (fact.field.startsWith('location.')) ctx.addIssue({code:'custom',path:['field'],message:'Ubicación atómica requerida'});
  if (fact.field === 'location' && !locationFactValueSchema.safeParse(fact.value).success)
    ctx.addIssue({ code: 'custom', message: 'location exige {lat, lng, location_source} con fuente almacenable', path: ['value'] });
});

const conflictSchema = z.strictObject({
  field: fieldPath,
  values: z.array(z.unknown()).min(1).max(32),
  sources: z.array(sourceId).min(1).max(32),
  status: z.enum(['open', 'resolved']),
  resolution: z.string().trim().min(1).max(500).optional(),
}).superRefine((conflict, ctx) => {
  if (conflict.status === 'resolved' && !conflict.resolution) ctx.addIssue({ code: 'custom', message: 'Un conflicto resuelto requiere resolution', path: ['resolution'] });
});

export const evidenceV2Schema = z.strictObject({
  schemaVersion: z.literal(2),
  slug: z.string().regex(/^[a-z0-9-]+$/),
  observedAt: isoInstant,
  identity: z.strictObject({
    googlePlaceId: googlePlaceIdSchema.optional(),
    placeIdCheckedAt: isoDate.optional(),
    matchMethod: z.string().trim().min(1).max(120).optional(),
    branchNote: shortText.optional(),
  }),
  sources: z.array(sourceSchema).max(128),
  facts: z.array(factSchema).max(256),
  conflicts: z.array(conflictSchema).max(128),
  checks: z.array(z.strictObject({
    provider: z.enum(['google_places', 'official_site', 'brave_search']),
    checkedAt: isoInstant,
    outcome: z.enum(['match', 'discrepancy', 'not_found', 'closed_temporarily', 'closed_permanently', 'inaccessible', 'skipped']),
    codes: z.array(checkCode).max(32),
  })).max(128),
  pending: z.array(z.strictObject({ field: fieldPath, level: z.union([z.literal(2), z.literal(3)]), action: shortText })).max(128),
  externalRefs: z.strictObject({ emergencyAccess: z.string().regex(/^research\/emergency-access-evidence\.json#[a-z0-9-]+$/).optional() }).optional(),
}).superRefine((evidence, ctx) => {
  const kinds = new Map<string, SourceKind>();
  evidence.sources.forEach((source, index) => {
    if (source.scope === 'branch' && source.branchSlug !== evidence.slug) ctx.addIssue({code:'custom',path:['sources',index,'branchSlug'],message:'Fuente de otra sede'});
    if (kinds.has(source.id)) ctx.addIssue({ code: 'custom', message: `Fuente duplicada: ${source.id}`, path: ['sources', index, 'id'] });
    kinds.set(source.id, source.kind);
  });
  for (const [kind, items] of [['facts', evidence.facts], ['conflicts', evidence.conflicts]] as const) {
    items.forEach((item, index) => item.sources.forEach((id, refIndex) => {
      if (!kinds.has(id)) ctx.addIssue({ code: 'custom', message: `Fuente inexistente: ${id}`, path: [kind, index, 'sources', refIndex] });
    }));
  }
  const decisions = new Map<string, {field:string; observedAt:string}>();
  evidence.facts.forEach((fact,index) => {
    if (Date.parse(fact.observedAt)>Date.parse(evidence.observedAt)) ctx.addIssue({code:'custom',path:['facts',index,'observedAt'],message:'Hecho posterior al documento'});
    if (fact.decisionId) {
      if (decisions.has(fact.decisionId)) ctx.addIssue({code:'custom',path:['facts',index,'decisionId'],message:'Decisión duplicada'});
      decisions.set(fact.decisionId,fact);
    }
  });
  evidence.facts.forEach((fact,index) => {
    if (!fact.supersedes) return;
    const prior=decisions.get(fact.supersedes);
    if (!fact.decisionId || !prior || prior.field!==fact.field || Date.parse(prior.observedAt)>=Date.parse(fact.observedAt)) ctx.addIssue({code:'custom',path:['facts',index,'supersedes'],message:'Decisión anterior inexistente o incoherente'});
  });
  // Un hecho confirmado necesita al menos una fuente almacenable distinta del legado (P2).
  evidence.facts.forEach((fact, index) => {
    if (fact.status === 'confirmed' && !fact.sources.some((id) => kinds.has(id) && kinds.get(id) !== 'legacy'))
      ctx.addIssue({ code: 'custom', message: `${fact.field}: confirmed sin fuente verificable`, path: ['facts', index, 'sources'] });
  });
  const ref = evidence.externalRefs?.emergencyAccess;
  if (ref && !ref.endsWith(`#${evidence.slug}`)) ctx.addIssue({ code: 'custom', message: 'externalRefs.emergencyAccess debe apuntar al mismo slug', path: ['externalRefs', 'emergencyAccess'] });
});

export const evidenceSchema = z.discriminatedUnion('schemaVersion', [evidenceV1Schema, evidenceV2Schema]);
export type EvidenceV1 = z.output<typeof evidenceV1Schema>;
export type EvidenceV2 = z.output<typeof evidenceV2Schema>;
export type Evidence = z.output<typeof evidenceSchema>;
export type EvidenceFact = EvidenceV2['facts'][number];

/** Valida un sidecar contra el slug de su ficha. Devuelve mensajes legibles en vez de lanzar. */
export function parseEvidence(raw: unknown, slug: string): { success: true; data: Evidence } | { success: false; errors: string[] } {
  // A compatibility reader is not a permission to persist. Bound decoded data before Zod.
  if (!boundedEvidence(raw)) return {success:false,errors:['(raíz): evidencia demasiado grande o no JSON']};
  const parsed = evidenceSchema.safeParse(raw);
  if (!parsed.success) return { success: false, errors: parsed.error.issues.map((issue) => `${issue.path.join('.') || '(raíz)'}: ${issue.message}`) };
  if (parsed.data.slug !== slug) return { success: false, errors: [`slug: se esperaba ${slug} y llegó ${parsed.data.slug}`] };
  return { success: true, data: parsed.data };
}


/** Bound nesting, cardinality and total size without serializing untrusted values.
 * JSON data only; callers must never pass live objects with getters or proxies. */
function boundedEvidence(raw:unknown):boolean {
  let nodes=0, chars=0;
  const visit=(v:unknown, depth:number):boolean=>{
    if(++nodes>12000 || depth>16) return false;
    if(typeof v==='string') { chars+=v.length;return v.length<=4096 && chars<=262144; }
    if(v===null || typeof v==='boolean') return true;
    if(typeof v==='number') return Number.isFinite(v);
    if(typeof v!=='object') return false;
    if(Array.isArray(v)) return v.length<=256 && v.every(x=>visit(x,depth+1));
    if(Object.getPrototypeOf(v)!==Object.prototype && Object.getPrototypeOf(v)!==null) return false;
    const entries=Object.entries(v);
    return entries.length<=64 && entries.every(([k,x])=>{
      chars+=k.length;return k.length<=120 && chars<=262144 && !['__proto__','constructor','prototype'].includes(k) && visit(x,depth+1);
    });
  };
  return visit(raw,0);
}
