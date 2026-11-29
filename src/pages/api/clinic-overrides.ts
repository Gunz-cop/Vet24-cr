import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { env } from 'cloudflare:workers';
import { loadClinicOverrides } from '../../lib/clinic-overrides-batch.ts';

export const prerender = false;
export const GET: APIRoute = async () => {
  const headers = { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8' };
  try {
    const clinics = await getCollection('clinicas', ({ data }) => data.estado !== 'inactivo');
    const snapshot = await loadClinicOverrides(env.DB, new Set(clinics.map(c => c.data.slug)), new Date());
    return Response.json(snapshot, { headers });
  } catch {
    return Response.json({ error: 'LIVE_UNAVAILABLE' }, { status: 503, headers });
  }
};
