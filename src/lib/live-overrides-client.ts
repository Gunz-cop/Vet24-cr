import { z } from 'zod';
import { scheduleSchema } from './clinic-schema.ts';
import { evaluateScheduleV1, type ScheduleEvaluation } from './schedule.ts';
import { isOverrideUnexpired } from './override-utils.ts';

export const liveOverrideSchema = z.strictObject({
  slug: z.string().min(1),
  temporarilyClosed: z.boolean(),
  message: z.string().max(500).nullable(),
  schedule: scheduleSchema.nullable(),
  expiresAt: z.iso.datetime().nullable(),
  revision: z.number().int().nonnegative(),
});
const batchSchema = z.strictObject({ checkedAt: z.iso.datetime(), items: z.array(liveOverrideSchema) });
export type LiveOverride = z.output<typeof liveOverrideSchema>;
export type LiveSnapshot = {
  checkedAt: string | null;
  items: ReadonlyMap<string, LiveOverride>;
  available: boolean;
};

export function evaluateLiveClinicSchedule(base: unknown, slug: string, snapshot: LiveSnapshot, date = new Date()): ScheduleEvaluation {
  const override = snapshot.items.get(slug);
  const active = override && isOverrideUnexpired(override.expiresAt, date.getTime()) ? override : undefined;
  if (active?.temporarilyClosed) {
    return { state: 'CLOSED', reason: 'temporary_closed', statusBadgeText: 'Cerrado temporalmente', isOpen: false, badgeClass: 'bg-brand-surface text-brand-text-muted border-brand-border' };
  }
  const age = date.getTime() - Date.parse(snapshot.checkedAt ?? '');
  if (!snapshot.available || !Number.isFinite(age) || age < -5000 || age > 60_000) {
    return { state: 'UNCONFIRMED', reason: 'live_unavailable', statusBadgeText: 'Disponibilidad por confirmar', isOpen: false, badgeClass: 'bg-brand-surface text-brand-text-muted border-brand-border' };
  }
  return evaluateScheduleV1(active?.schedule ?? base, date);
}

type Listener = (snapshot: LiveSnapshot) => void;
const listeners = new Set<Listener>();
let snapshot: LiveSnapshot = { checkedAt: null, items: new Map(), available: false };
let cleanup: (() => void) | null = null;

function emit() {
  for (const notify of listeners) notify(snapshot);
}

/** One batch reader per page, shared by cards, maps and filters. */
export function observeClinicOverrides(listener: Listener): () => void {
  listeners.add(listener);
  listener(snapshot);
  if (!cleanup) {
    let running = false;
    let stopped = false;
    let current: AbortController | null = null;
    const refresh = async () => {
      if (document.hidden || running || stopped) return;
      running = true;
      current = new AbortController();
      const timeout = window.setTimeout(() => current?.abort(), 5000);
      try {
        const response = await fetch('/api/clinic-overrides/', { cache: 'no-store', signal: current.signal });
        if (!response.ok) throw new Error('LIVE_UNAVAILABLE');
        const batch = batchSchema.parse(await response.json());
        if (stopped) return;
        if (!snapshot.checkedAt || Date.parse(batch.checkedAt) >= Date.parse(snapshot.checkedAt)) {
          const items = new Map<string, LiveOverride>();
          for (const item of batch.items) {
            const previous = snapshot.items.get(item.slug);
            items.set(item.slug, previous && previous.revision > item.revision ? previous : item);
          }
          snapshot = { checkedAt: batch.checkedAt, items, available: true };
        }
      } catch {
        if (!stopped) snapshot = { ...snapshot, available: false };
      } finally {
        window.clearTimeout(timeout);
        running = false;
        if (!stopped) emit();
      }
    };
    const recheck = window.setInterval(refresh, 30_000);
    const tick = window.setInterval(() => { if (!document.hidden) emit(); }, 5000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    cleanup = () => {
      stopped = true;
      current?.abort();
      window.clearInterval(recheck);
      window.clearInterval(tick);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      cleanup = null;
    };
    void refresh();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) cleanup?.();
  };
}
