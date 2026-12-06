import { normalizeClinicLink, type ClinicLinkField } from '../../src/lib/clinic-links.ts';
import { publishedProvinces } from '../../src/lib/provinces.ts';

const linkFields = ['web','facebook','instagram'];
const phoneFields = ['telefono1','telefono2','whatsapp'];
export const identityFields = ['nombre','direccion','zona','provincia'];

/** Single source: src/lib/provinces.ts (published provinces). */
export const PROVINCES = publishedProvinces.map(p=>p.nombre) as readonly (typeof publishedProvinces)[number]['nombre'][];
const provinceFold=(v:string)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
const provinceByKey=new Map<string,string>(PROVINCES.map(p=>[provinceFold(p),p]));
/** Exact province name only (accent- and case-insensitive). Compound, abbreviated,
 * qualified ("San José, Costa Rica") or inferred values are not provinces. */
export function provinceName(value:unknown):string|null{
 return typeof value==='string'&&value.length<=40?provinceByKey.get(provinceFold(value))??null:null;
}
/** Territorial REVIEW box for Costa Rica, as used by the catalog audit. It
 * flags points for review; it is neither proof of presence nor of absence. */
export const COSTA_RICA_REVIEW_BOX={minLat:8,maxLat:11.3,minLng:-86,maxLng:-82.5} as const;
export function insideCostaRicaReviewBox(lat:number,lng:number):boolean{
 const b=COSTA_RICA_REVIEW_BOX;
 return lat>=b.minLat&&lat<=b.maxLat&&lng>=b.minLng&&lng<=b.maxLng;
}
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
  if (field==='provincia') return provinceName(raw);
  if (identityFields.includes(field)) {
    const max=field==='direccion'?500:160;
    if(raw.length>max) return null;
    return raw.normalize('NFC').replace(/\s+/g,' ');
  }
  return null;
}


/** Comparison only: identical normalization to the branch resolver. */
export const identityComparisonKey=(v:unknown):string|null=>typeof v==='string' && v.trim() && v.length<=500 && !/[\u0000-\u001f\u007f]/.test(v)
  ? v.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim():null;

/** Research-only keys. Do not use for public hrefs, cache keys or approval.
 * Social equivalence is restricted to profile-shaped paths and exact ID queries. */
export function fieldComparisonKey(field:string,value:unknown):string|null{
 const canonical=canonicalFieldValue(field,value);
 if(canonical===null)return null;
 if(identityFields.includes(field))return identityComparisonKey(canonical);
 if(field!=='facebook'&&field!=='instagram')return canonical;
 const u=new URL(canonical);
 if(u.hash)return canonical;
 if(field==='facebook'&&u.pathname==='/profile.php'&&/^\?id=\d{1,24}$/.test(u.search))
  return 'https://facebook.com/profile.php'+u.search;
 if(u.search||!/^\/[a-z0-9._-]+\/?$/i.test(u.pathname))return canonical;
 return 'https://'+field+'.com'+u.pathname.replace(/\/$/,'').toLowerCase();
}

/** Lenient phone parsing for RETIREMENT matching only. A retired value may
 * have been recorded in a looser notation than the strict canonical form
 * (parentheses, dots, country code without plus). Parsing here can only widen
 * what is blocked, never what is proposed or published. Letters (extensions)
 * are rejected so that no unrelated digits are ever merged. */
function lenientPhoneKey(value:unknown):string|null{
 if(typeof value!=='string'||value.length>64||!/^[\d\s().+-]+$/.test(value))return null;
 let digits=value.replace(/\D/g,'');
 // A country code is only recognized on a full 11-digit national+506 number.
 if(digits.length===13&&digits.startsWith('00506'))digits=digits.slice(5);
 else if(digits.length===11&&digits.startsWith('506'))digits=digits.slice(3);
 if(/^[245678]\d{7}$/.test(digits))return digits.slice(0,4)+'-'+digits.slice(4);
 if(/^800\d{7}$/.test(digits))return digits.slice(0,3)+'-'+digits.slice(3,6)+'-'+digits.slice(6);
 return null;
}

/** Conservative retirement equivalence for research. www/path slash may
 * actually serve different content: block rediscovery, never infer approval or
 * agreement. Keep path case, other subdomains and web queries distinct.
 * Only ever used to BLOCK: it widens what a retirement covers (root-dot hosts,
 * fragments that never reach a server, social tracking parameters and looser
 * phone notation) and never rewrites a value or authorizes a destination. */
export function fieldRetirementKey(field:string,value:unknown):string|null{
 if(phoneFields.includes(field))return fieldComparisonKey(field,value)??lenientPhoneKey(value);
 const canonical=fieldComparisonKey(field,value);
 if(canonical===null)return canonical;
 if(field==='web'){
  const u=new URL(canonical);
  u.hash='';
  const host=u.hostname.replace(/\.$/,'').replace(/^www\./,'');
  return 'https://'+host+u.pathname.replace(/\/$/,'')+u.search;
 }
 if(field==='facebook'||field==='instagram'){
  const u=new URL(canonical);
  const id=field==='facebook'&&u.pathname==='/profile.php'?/^\d{1,24}$/.exec(u.searchParams.get('id')??'')?.[0]:undefined;
  if(id)return 'https://facebook.com/profile.php?id='+id;
  // Profile-shaped paths address the same profile whatever tracking query or
  // fragment follows; anything else keeps the conservative comparison key.
  if(/^\/[a-z0-9._-]+\/?$/i.test(u.pathname)&&u.pathname!=='/profile.php')
   return 'https://'+field+'.com'+u.pathname.replace(/\/$/,'').toLowerCase();
 }
 return canonical;
}
