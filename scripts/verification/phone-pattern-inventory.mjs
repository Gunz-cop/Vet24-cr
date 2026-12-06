// Read-only inventory (AUD-SITE-04). It reads the fichas and prints, per ficha, only a
// pattern class and the verification metadata, never the phone number itself.
// A repetitive pattern is a REASON TO REVIEW, not evidence that a number is false:
// real businesses do use easy-to-remember numbers. Nothing is changed or called.
import { readdirSync, readFileSync } from 'node:fs';

const dir = 'src/content/clinicas/';
const field = (text, name) => new RegExp(`^${name}:\\s*"?(.*?)"?\\s*$`, 'm').exec(text)?.[1] ?? '';
const digits = value => value.replace(/\D/g, '');
function pattern(phone) {
  const d = digits(phone).slice(-8);
  if (d.length < 8) return null;
  const tail = d.slice(4);
  if (/^(\d)\1{3}$/.test(tail)) return 'tail_one_digit_x4';
  if (/^(\d\d)\1$/.test(tail)) return 'tail_pair_repeated';
  if (d.slice(0, 4) === tail) return 'halves_equal';
  if (tail === '1234' || tail === '4321') return 'tail_sequence';
  return null;
}
const rows = readdirSync(dir).filter(f => f.endsWith('.md')).map(f => {
  const text = readFileSync(dir + f, 'utf8');
  return {
    slug: f.replace(/\.md$/, ''), province: field(text, 'provincia'), lastVerified: field(text, 'last_verified'),
    source: field(text, 'verification_source'), recordStatus: field(text, 'record_status'), phoneVerified: field(text, 'phone_verified') === 'true',
    pattern: pattern(field(text, 'telefono1')), phone: digits(field(text, 'telefono1')),
  };
});
const sharedPhones = new Map();
for (const r of rows) sharedPhones.set(r.phone, (sharedPhones.get(r.phone) || 0) + 1);
for (const r of rows) r.sharedWithOthers = r.phone !== '' && sharedPhones.get(r.phone) > 1;
const flagged = rows.filter(r => r.pattern || r.sharedWithOthers).map(({ phone, ...rest }) => rest);
const batch = rows.filter(r => r.lastVerified === '2026-06-09' && r.source === 'Búsqueda web - directorio local');
const rate = list => `${list.filter(r => r.pattern).length}/${list.length}`;
console.log(JSON.stringify({
  totals: { fichas: rows.length, withPattern: rows.filter(r => r.pattern).length, sharedPhone: rows.filter(r => r.sharedWithOthers).length },
  batch20260609DirectorioLocal: { size: batch.length, withPattern: rate(batch), phoneVerifiedTrue: batch.filter(r => r.phoneVerified).length },
  outsideBatch: { size: rows.length - batch.length, withPattern: rate(rows.filter(r => !batch.includes(r))) },
  flagged,
}, null, 1));
