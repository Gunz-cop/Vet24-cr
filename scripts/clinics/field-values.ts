import { normalizeClinicLink, type ClinicLinkField } from '../../src/lib/clinic-links.ts';

const linkFields = ['web','facebook','instagram'];
const phoneFields = ['telefono1','telefono2','whatsapp'];
export const identityFields = ['nombre','direccion','zona','provincia'];
export function isReviewableField(field: string): boolean {
  return [...linkFields,...phoneFields,...identityFields].includes(field);
}
export function maxObservationDays(field: string): number { return phoneFields.includes(field) ? 365 : 180; }

/** Canonicalize for comparison only. Never replace a published equivalent value.
 * No lookup, no proof of ownership, and no publication authorization. */
export function canonicalFieldValue(field: string, value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) return null;
  const raw = value.trim();
  if (linkFields.includes(field)) {
    const normalized=normalizeClinicLink(field as ClinicLinkField,raw);
    if (!normalized) return null;
    const u = new URL(normalized);
    // Links to sharing dialogs, not branch profiles, are not candidates.
    if (field!=='web' && /^\/(?:share|sharer|share\.php|dialog)(?:\/|$)/i.test(u.pathname)) return null;
    return normalized;
  }
  if (phoneFields.includes(field)) {
    if (!/^(?:\+506[ -]?)?[\d -]+$/.test(raw)) return null;
    const digits=raw.replace(/^\+506[ -]?/,'').replace(/[ -]/g,'');
    if (/^[245678]\d{7}$/.test(digits)) return digits.slice(0,4)+'-'+digits.slice(4);
    if (/^800\d{7}$/.test(digits)) return digits.slice(0,3)+'-'+digits.slice(3,6)+'-'+digits.slice(6);
    return null;
  }
  if (identityFields.includes(field)) {
    const max=field==='direccion'?500:160;
    if(raw.length>max) return null;
    return raw.normalize('NFC').replace(/\s+/g,' ');
  }
  return null;
}
