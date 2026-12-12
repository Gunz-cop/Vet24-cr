import { attachEditorEvidence } from './clinic-proposal-evidence.ts';

export function readEvidenceSource(form: HTMLFormElement, fallback: string) {
  const value = (id: string) => (form.querySelector(`#evidence-${id}`) as (Element & { value: string }) | null)?.value.trim() ?? '';
  const date = value('observed-at');
  if (value('source-kind') && !date) throw new Error('Indica la fecha de observación.');
  const source = {
    kind: value('source-kind'), url: value('source-url'), platform: value('platform'),
    method: value('method'), reference: value('reference'),
    service: (value('service') || undefined) as Parameters<typeof attachEditorEvidence>[1]['service'],
  };
  return { source, observedAt: date ? new Date(`${date}Z`).toISOString() : fallback };
}
