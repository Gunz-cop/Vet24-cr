import { parseDocument } from 'yaml';
import { clinicSchema } from '../clinic-schema.ts';

// Only delimit the YAML block. A real YAML parser reads and updates the mapping.
function splitSource(source: string) {
  // Astro also accepts historic `---id: …` openings. The writer emits standard delimiters.
  const start = /^\uFEFF?---(?:[ \t]*\r?\n)?/.exec(source);
  if (!start) throw new Error('INVALID_CLINIC_MARKDOWN');
  const afterStart = source.slice(start[0].length);
  const closing = /^---[ \t]*(?:\r?\n|$)/m.exec(afterStart);
  if (!closing) throw new Error('INVALID_CLINIC_MARKDOWN');
  return { yaml: afterStart.slice(0, closing.index), body: afterStart.slice(closing.index + closing[0].length) };
}

export function markdownBody(source: string) {
  return splitSource(source).body;
}

export function proposalMarkdown(source: string | null, changes: Record<string, unknown>, body?: string) {
  const previous = source === null ? { yaml: '{}', body: '' } : splitSource(source);
  const doc = parseDocument(previous.yaml);
  if (doc.errors.length) throw new Error('INVALID_CLINIC_MARKDOWN');
  const current = source === null ? {} : clinicSchema.parse(doc.toJS({ maxAliasCount: 50 }));
  for (const [field, value] of Object.entries(changes)) doc.set(field, value);
  const output = doc.toJS({ maxAliasCount: 50 });
  if (!clinicSchema.strict().safeParse(output).success) throw new Error('INVALID_CLINIC_MARKDOWN');
  const content = source !== null && Object.keys(changes).length === 0 && body === undefined
    ? source : `---\n${doc.toString()}---\n${body ?? previous.body}`;
  return { content, current, previousBody: previous.body };
}
