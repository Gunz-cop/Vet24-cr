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
