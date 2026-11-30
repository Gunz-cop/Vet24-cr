export type ClinicLinkField = 'web' | 'facebook' | 'instagram';

/** Normalize legacy display values and validated links at the public boundary. */
export function normalizeClinicLink(field: ClinicLinkField, value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let raw = value.trim();
  if (!raw || raw.length > 2048 || /[\s\\]/.test(raw)) return null;
  if (field === 'instagram' && /^@[a-z0-9._]{1,30}$/i.test(raw)) {
    raw = 'https://instagram.com/' + raw.slice(1);
  }
  if (!/^[a-z][a-z\d+.-]*:/i.test(raw)) {
    if (raw.startsWith('/')) return null;
    raw = 'https://' + raw;
  }
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    if (!url.hostname.includes('.') || /^[\d.]+$/.test(url.hostname)) return null;
    if (field !== 'web') {
      const domain = field + '.com';
      if (![domain, 'www.' + domain, 'm.' + domain].includes(url.hostname) || url.pathname === '/') return null;
      if (/^\/(?:sharer(?:\.php)?|share\.php|dialog)(?:\/|$)/i.test(url.pathname)) return null;
    }
    url.protocol = 'https:';
    return url.href;
  } catch {
    return null;
  }
}

/** Exact legacy page href, also the Linkzip cache key. Preserve bytes during
 * format migration; this helper is NOT a trust or safety decision. */
export function clinicPageHref(field:ClinicLinkField,value:string):string;
export function clinicPageHref(field:ClinicLinkField,value:string|null|undefined):string|null;
export function clinicPageHref(field:ClinicLinkField,value:string|null|undefined):string|null {
  if(!value)return null;
  return value.startsWith('http')?value:field==='instagram'
    ?'https://instagram.com/'+value.replace('@',''):'https://'+value;
}
/** Compact visible labels for mobile; never use a label as an href. */
export function clinicLinkLabel(field:ClinicLinkField,value:string|null|undefined):string {
  if(!value)return '';
  const href=clinicPageHref(field,value);
  if(!href)return '';
  if(field==='instagram'){
    const match=/^https?:\/\/(?:www\.)?instagram\.com\/([a-z0-9._]{1,30})\/?$/i.exec(href);
    if(match)return '@'+match[1];
  }
  return href.replace(/^https?:\/\//,'');
}
