import { scheduleSchema } from './clinic-schema.ts';
import { parseOverrideExpiration } from './override-utils.ts';
import type { LiveOverride } from './live-overrides-client.ts';

export async function loadClinicOverrides(db: D1Database, knownSlugs: ReadonlySet<string>, now: Date) {
  const rows = await db.prepare(
    'SELECT clinic_slug, is_temporarily_closed, override_status_text, schedule_json, expires_at, revision FROM admin_overrides WHERE active = 1 ORDER BY clinic_slug'
  ).all<Record<string, unknown>>();
  if (!rows.success) throw new Error('LIVE_UNAVAILABLE');
  const items: LiveOverride[] = [];
  for (const row of rows.results) {
    const slug = String(row.clinic_slug);
    if (!knownSlugs.has(slug)) continue;
    const end = parseOverrideExpiration(row.expires_at);
    if (row.expires_at !== null && (end === null || end <= now.getTime())) continue;
    const schedule = row.schedule_json ? scheduleSchema.parse(JSON.parse(String(row.schedule_json))) : null;
    items.push({
      slug, temporarilyClosed: row.is_temporarily_closed === 1,
      message: typeof row.override_status_text === 'string' ? row.override_status_text.slice(0, 500) : null,
      schedule, expiresAt: end === null ? null : new Date(end).toISOString(), revision: Number(row.revision),
    });
  }
  return { checkedAt: now.toISOString(), items };
}
