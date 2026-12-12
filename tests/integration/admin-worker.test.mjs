import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { parseFrontmatter } from 'astro/markdown';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { attachEditorEvidence, toEvidenceV2 } from '../../src/lib/admin/clinic-proposal-evidence.ts';
import { runProposalRunner } from '../../src/lib/admin/proposal-runner.ts';

// Real compiled product, ephemeral stores and test-only outbound JWKS fixture.
// No test flags, signing keys or bypass are included in the product bundle.
test('Worker compilado: Access, host, métodos, assets y retiro legacy', async () => {
  const build = JSON.parse(readFileSync('dist/server/wrangler.json', 'utf8'));
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'fixture-key', alg: 'RS256', use: 'sig' };
  const issuer = 'https://test-access.cloudflareaccess.com';
  const now = Math.floor(Date.now() / 1000);
  const sign = (claims = {}, kid = 'fixture-key') => new SignJWT({ iss: issuer, aud: 'fixture-aud', sub: 'editor', nbf: now - 30, exp: now + 600, ...claims }).setProtectedHeader({ alg: 'RS256', kid }).sign(privateKey);
  const outbound = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: 'admin-integration',
    modules: [build.main, ...readdirSync('dist/server', { recursive: true }).filter(path => path.endsWith('.mjs') && path !== build.main)].map(path => ({ type: 'ESModule', path: resolve('dist/server', path) })),
    compatibilityDate: build.compatibility_date,
    compatibilityFlags: build.compatibility_flags,
    cf: false,
    bindings: { ADMIN_ORIGIN: 'https://vet24cr.com', ADMIN_ENABLED: 'true', ACCESS_TEAM_DOMAIN: issuer, ACCESS_AUD: 'fixture-aud', ADMIN_SUBJECTS: 'editor' },
    assets: { directory: resolve('dist/client'), binding: 'ASSETS', run_worker_first: build.assets.run_worker_first, routerConfig: { has_user_worker: true } },
    d1Databases: ['DB'],
    kvNamespaces: ['SESSION'],
    outboundService: async request => {
      outbound.push(request.url);
      assert.equal(request.url, `${issuer}/cdn-cgi/access/certs`, 'No external operations permitted');
      return Response.json({ keys: [jwk] });
    },
  }));
  try {
    const db = await mf.getD1Database('DB');
    await db.exec('CREATE TABLE status_overrides (slug TEXT PRIMARY KEY, status TEXT); INSERT INTO status_overrides VALUES (\'sentinel\', \'unchanged\');');
    const before = await db.prepare('SELECT * FROM status_overrides').all();
    const token = await sign();
    const fetch = (path, method = 'GET', jwt, host = 'https://vet24cr.com') => mf.dispatchFetch(`${host}${path}`, { method, redirect: 'manual', headers: jwt ? { 'Cf-Access-Jwt-Assertion': jwt } : {} });
    const check = async (response, status, method = 'GET') => {
      assert.equal(response.status, status, response.status === status ? undefined : `${response.url}: ${await response.text()}`);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.equal(response.headers.get('location'), null);
      if (method === 'HEAD') assert.equal(await response.text(), '');
    };
    for (const path of ['/admin', '/admin/', '/admin/index.html', '/admin/nueva/', '/api/admin', '/api/admin/clinics/', '/admin/accidental.html']) {
      for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS']) {
        await check(await fetch(path, method), 401, method);
        await check(await fetch(path, method, token, 'https://preview.workers.dev'), 403, method);
      }
    }
    for (const claims of [{ aud: 'wrong' }, { iss: 'https://evil.example' }, { exp: now - 1 }, { nbf: now + 600 }, { sub: '' }]) {
      await check(await fetch('/api/admin/', 'GET', await sign(claims)), claims.sub === '' ? 403 : 401);
    }
    const deniedPage = await fetch('/admin/');
    assert.equal(deniedPage.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.match(await deniedPage.text(), /<meta charset="utf-8"/i);
    const deniedApi = await fetch('/api/admin/');
    assert.equal(deniedApi.headers.get('content-type'), 'application/json; charset=utf-8');
    await check(await fetch('/api/admin/', 'GET', await sign({ sub: 'other' })), 403);
    await check(await fetch('/api/admin/', 'GET', await sign({}, 'unknown-key')), 401);
    await check(await fetch('/api/admin/', 'GET', token.slice(0, -12) + 'forged'), 401);
    for (const path of ['/admin/', '/admin/nueva/', '/admin/editar/hems-una-heredia/']) {
      const html = await fetch(path, 'GET', token);
      await check(html, 200);
      assert.equal(html.headers.get('content-type'), 'text/html; charset=utf-8');
      const markup = await html.text();
      assert.match(markup.slice(0, 1024), /<meta charset="utf-8"/i);
      assert.match(markup, /Administración/);
      const head = await fetch(path, 'HEAD', token);
      await check(head, 200, 'HEAD');
      assert.equal(head.headers.get('content-type'), 'text/html; charset=utf-8');
      const rejected = await fetch(path, 'POST', token);
      await check(rejected, 405);
      assert.equal(rejected.headers.get('allow'), 'GET, HEAD');
    }
    for (const path of ['/admin%2Fsecret', '/%61dmin/', '/ADMIN/', '/api%2Fadmin/', '/api/ADMIN/']) {
      const response = await fetch(path, 'GET', token);
      assert.ok([400, 403, 404].includes(response.status), `${path}: ${response.status}`);
    }
    for (const suffix of ['', '/']) {
      for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
        const legacy = await fetch(`/api/status-override${suffix}`, method);
        await check(legacy, ['GET', 'HEAD'].includes(method) ? 503 : 405, method);
        for (const name of ['analytics', 'cron-check-links']) await check(await fetch(`/api/${name}${suffix}`, method), 410, method);
      }
    }
    assert.deepEqual((await db.prepare('SELECT * FROM status_overrides').all()).results, before.results);
    assert.ok(outbound.length >= 1 && outbound.length <= 2, 'JWKS cache prevents repeated fetches');
  } finally { await mf.dispose(); }
});

test('middleware compilado rechaza llamadas directas que omiten el wrapper Worker', async () => {
  const modules = readdirSync('dist/server', { recursive: true }).filter(p => p.endsWith('.mjs')).map(p => ({ type: 'ESModule', path: resolve('dist/server', p) }));
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: 'middleware-only', cf: false, compatibilityDate: '2026-06-09', compatibilityFlags: ['nodejs_compat'],
    bindings: { ADMIN_ORIGIN: 'https://vet24cr.com', ADMIN_ENABLED: 'true', ACCESS_TEAM_DOMAIN: 'https://unreachable.cloudflareaccess.com', ACCESS_AUD: 'fixture', ADMIN_SUBJECTS: 'editor' },
    modules: [{ type: 'ESModule', path: resolve('dist/server/middleware-fixture.mjs'), contents: `import { onRequest } from './virtual_astro_middleware.mjs'; export default { fetch(request) { return onRequest({request, locals: {}}, () => new Response('PRIVATE FIXTURE')); } };` }, ...modules],
    outboundService: () => { throw new Error('No network request permitted without a JWT'); },
  }));
  try {
    for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS']) for (const path of ['/admin/', '/api/admin/']) {
      const response = await mf.dispatchFetch(`https://vet24cr.com${path}`, { method, redirect: 'manual' });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.ok(!(await response.text()).includes('PRIVATE FIXTURE'));
    }
    const alternative = await mf.dispatchFetch('https://preview.workers.dev/admin/', { redirect: 'manual' });
    assert.equal(alternative.status, 403);
  } finally { await mf.dispose(); }
});

test('contratos admin D1: replay, CAS de reportes, paginación y propuesta durable', async (t) => {
  const build = JSON.parse(readFileSync('dist/server/wrangler.json', 'utf8'));
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'admin-contract-key', alg: 'RS256', use: 'sig' };
  const issuer = 'https://admin-contracts.cloudflareaccess.com';
  const now = Math.floor(Date.now() / 1000);
  const gitRevision = (ref) => execFileSync('git', ['rev-parse', ref], { encoding: 'utf8' }).trim();
  const expectedCommit = gitRevision('HEAD');
  const cevetSlug = 'cevet-san-pedro';
  const cevetPath = `src/content/clinicas/${cevetSlug}.md`;
  const cevetBlob = gitRevision(`${expectedCommit}:${cevetPath}`);
  let githubBlobSha = null;
  const token = await new SignJWT({ iss: issuer, aud: 'admin-aud', sub: 'editor', nbf: now - 30, exp: now + 600 }).setProtectedHeader({ alg: 'RS256', kid: 'admin-contract-key' }).sign(privateKey);
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: 'admin-contracts', modules: [build.main, ...readdirSync('dist/server', { recursive: true }).filter(path => path.endsWith('.mjs') && path !== build.main)].map(path => ({ type: 'ESModule', path: resolve('dist/server', path) })),
    compatibilityDate: build.compatibility_date, compatibilityFlags: build.compatibility_flags, cf: false,
    bindings: { ADMIN_ORIGIN: 'https://vet24cr.com', ADMIN_ENABLED: 'true', ADMIN_BASE_COMMIT: expectedCommit, GITHUB_API_URL: 'https://api.github.test', GITHUB_REPOSITORY: 'org/repo', GITHUB_TOKEN: 'fixture-token', ACCESS_TEAM_DOMAIN: issuer, ACCESS_AUD: 'admin-aud', ADMIN_SUBJECTS: 'editor' },
    assets: { directory: resolve('dist/client'), binding: 'ASSETS', run_worker_first: build.assets.run_worker_first, routerConfig: { has_user_worker: true } },
    d1Databases: ['DB'], kvNamespaces: ['SESSION'],
    outboundService: async request => {
      if (request.url === `${issuer}/cdn-cgi/access/certs`) return Response.json({ keys: [jwk] });
      const url = new URL(request.url);
      if (url.pathname.endsWith(`/commits/${expectedCommit}`)) return Response.json({ sha: expectedCommit });
      if (url.searchParams.get('ref') === expectedCommit && url.pathname.includes('/contents/src/content/clinicas/')) {
        return Response.json({ sha: url.pathname.endsWith(`/contents/${cevetPath}`) ? cevetBlob : githubBlobSha });
      }
      throw new Error(`Unexpected outbound request: ${request.url}`);
    },
  }));
  try {
    const db = await mf.getD1Database('DB');
    const migration = ['0001_admin_panel.sql', '0002_proposal_runner.sql']
      .map(name => readFileSync(`migrations/${name}`, 'utf8')).join('\n').replace(/^--.*$/gm, '');
    for (const statement of migration.split(';').map(sql => sql.trim()).filter(Boolean)) await db.prepare(statement).run();
    const headers = { 'Cf-Access-Jwt-Assertion': token, Origin: 'https://vet24cr.com' };
    const fetch = (path, init = {}) => mf.dispatchFetch(`https://vet24cr.com${path}`, { redirect: 'manual', ...init, headers: { ...headers, ...(init.headers || {}) } });
    const catalogResponse = await fetch('/api/admin/clinics/?limit=1');
    assert.equal(catalogResponse.status, 200);
    const blankFilters = await fetch('/api/admin/clinics/?q=&provincia=&estado=&issue=&verification=&alerts=&reports=&limit=1');
    assert.equal(blankFilters.status, 200, await blankFilters.text());
    const catalog = await catalogResponse.json();
    assert.equal(catalog.counts.totalFiltered > 0, true);
    const slug = catalog.items[0].slug;
    const detailResponse = await fetch(`/api/admin/clinics/${slug}/`);
    assert.equal(detailResponse.status, 200);
    const detail = await detailResponse.json();
    githubBlobSha = gitRevision(`${expectedCommit}:src/content/clinicas/${slug}.md`);
    assert.equal(detail.blobSha, githubBlobSha);
    const rawClinic = execFileSync('git', ['show', `${expectedCommit}:src/content/clinicas/${slug}.md`]);

    await t.test('una ficha CEVET intacta admite una propuesta de teléfono sobre el blob de Git', async () => {
      const source = await fetch(`/api/admin/clinics/${cevetSlug}/`);
      assert.equal(source.status, 200);
      const cevet = await source.json();
      assert.equal(cevet.baseCommit, expectedCommit);
      assert.equal(cevet.blobSha, cevetBlob);
      const response = await fetch('/api/admin/clinic-proposals/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ slug: cevetSlug, newClinic: false, baseCommit: cevet.baseCommit, blobSha: cevet.blobSha, clinic: { telefono1: '2123-4567' } }),
      });
      const result = await response.json();
      assert.equal(response.status, 202, JSON.stringify(result));
      assert.equal(result.status, 'under_review');
      assert.deepEqual(result.reviewFields, ['telefono1']);
      await db.prepare('DELETE FROM clinic_proposals WHERE operation_id = ?').bind(result.operationId).run();
    });

    const overrideKey = crypto.randomUUID();
    const overrideBody = { expectedRevision: 0, temporarilyClosed: false, message: '', schedule: null, expiresAt: null };
    const override = await fetch(`/api/admin/overrides/${slug}/`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': overrideKey }, body: JSON.stringify(overrideBody) });
    assert.equal(override.status, 200, await override.text());
    const replay = await fetch(`/api/admin/overrides/${slug}/`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': overrideKey }, body: JSON.stringify(overrideBody) });
    assert.equal(replay.status, 200);
    assert.equal(replay.headers.get('Idempotency-Replayed'), 'true');
    const payloadConflict = await fetch(`/api/admin/overrides/${slug}/`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': overrideKey }, body: JSON.stringify({ ...overrideBody, message: 'otro payload' }) });
    assert.equal(payloadConflict.status, 409);

    const schedule = { version: 1, timeZone: 'America/Costa_Rica', days: Array.from({ length: 7 }, () => ({ kind: 'closed' })), exceptions: [] };
    const activeOverride = await fetch(`/api/admin/overrides/${slug}/`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ expectedRevision: 1, temporarilyClosed: true, message: 'Cierre de prueba', schedule, expiresAt: new Date(Date.now() + 86400000).toISOString() }) });
    assert.equal(activeOverride.status, 200, await activeOverride.text());
    const publicOverride = await fetch(`/api/status-override?slug=${slug}`);
    assert.equal(publicOverride.status, 200);
    const publicPayload = await publicOverride.json();
    assert.equal(publicPayload.override.override_schedule_text, 'Domingo cerrado | Lunes cerrado | Martes cerrado | Miércoles cerrado | Jueves cerrado | Viernes cerrado | Sábado cerrado');
    assert.notEqual(publicPayload.override.override_schedule_text, '[object Object]');
    const messageOnly = await fetch(`/api/admin/overrides/${slug}/`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ expectedRevision: 2, temporarilyClosed: false, message: 'Horario especial por mantenimiento', schedule: null, expiresAt: null }) });
    assert.equal(messageOnly.status, 200, await messageOnly.text());
    const publicMessage = await (await fetch(`/api/status-override?slug=${slug}`)).json();
    assert.equal(publicMessage.override.override_status_text, 'Horario especial por mantenimiento');

    await db.prepare("INSERT INTO reports (clinic_slug, clinic_name, reason, description, contact) VALUES (?, ?, ?, ?, ?)").bind(slug, detail.clinic.nombre, 'datos', 'Fixture D1', '8888-8888').run();
    const reportsResponse = await fetch(`/api/admin/reports/?slug=${slug}&limit=1`);
    assert.equal(reportsResponse.status, 200);
    const reports = await reportsResponse.json();
    assert.equal(reports.items.length, 1);
    const report = reports.items[0];
    const reportKey = crypto.randomUUID();
    const reportBody = { expectedRevision: report.revision, status: 'reviewed', resolutionNote: 'Revisado en fixture' };
    const patched = await fetch(`/api/admin/reports/${report.id}/`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': reportKey }, body: JSON.stringify(reportBody) });
    assert.equal(patched.status, 200);
    const reportReplay = await fetch(`/api/admin/reports/${report.id}/`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': reportKey }, body: JSON.stringify(reportBody) });
    assert.equal(reportReplay.status, 200);
    assert.equal(reportReplay.headers.get('Idempotency-Replayed'), 'true');
    const staleKey = crypto.randomUUID();
    const stale = await fetch(`/api/admin/reports/${report.id}/`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': staleKey }, body: JSON.stringify(reportBody) });
    assert.equal(stale.status, 409);
    const staleReplay = await fetch(`/api/admin/reports/${report.id}/`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': staleKey }, body: JSON.stringify(reportBody) });
    assert.equal(staleReplay.status, 409);
    assert.equal(staleReplay.headers.get('Idempotency-Replayed'), 'true');

    const proposalKey = crypto.randomUUID();
    const proposalBody = JSON.stringify({ slug, newClinic: false, baseCommit: detail.baseCommit, blobSha: detail.blobSha, clinic: detail.clinic, evidence: { schemaVersion: 1, slug, observedAt: new Date().toISOString(), fuentes: [{ url: 'https://example.com/ficha', tipo: 'publica' }], facts: [{ field: 'direccion', value: detail.clinic.direccion, references: [0], confidence: 'medium' }], conflicts: [] } });
    const proposal = await fetch('/api/admin/clinic-proposals/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': proposalKey }, body: proposalBody });
    assert.equal(proposal.status, 202);
    const partialProposal = await fetch('/api/admin/clinic-proposals/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ slug, newClinic: false, baseCommit: detail.baseCommit, blobSha: detail.blobSha, clinic: { direccion: detail.clinic.direccion }, evidence: { schemaVersion: 1, slug, observedAt: new Date().toISOString(), fuentes: [{ url: 'https://example.com/ficha', tipo: 'publica' }], facts: [{ field: 'direccion', value: detail.clinic.direccion, references: [0], confidence: 'medium' }], conflicts: [] } }) });
    assert.equal(partialProposal.status, 202, await partialProposal.text());
    const closedSchedule = { version: 1, timeZone: 'America/Costa_Rica', days: Array.from({ length: 7 }, () => ({ kind: 'closed' })), exceptions: [] };
    const scheduleProposal = await fetch('/api/admin/clinic-proposals/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ slug, newClinic: false, baseCommit: detail.baseCommit, blobSha: detail.blobSha, clinic: { schedule_v1: closedSchedule }, evidence: { schemaVersion: 1, slug, observedAt: new Date().toISOString(), fuentes: [{ url: 'https://example.com/ficha', tipo: 'publica' }], facts: [{ field: 'horario', value: 'cerrado', references: [0], confidence: 'medium' }], conflicts: [] } }) });
    const scheduleResult = await scheduleProposal.json();
    assert.equal(scheduleProposal.status, 202, JSON.stringify(scheduleResult));
    const storedProposal = JSON.parse((await db.prepare("SELECT payload_json FROM clinic_proposals WHERE operation_id = ?").bind(scheduleResult.operationId).first()).payload_json);
    assert.equal(scheduleResult.status, 'under_review');
    assert.deepEqual(scheduleResult.reviewFields, ['schedule_v1']);
    assert.match(storedProposal.changes.horarioTexto, /Domingo cerrado/);
    assert.equal(storedProposal.evidence.schemaVersion, 2);
    assert.equal((await db.prepare('SELECT stage FROM clinic_proposals WHERE operation_id = ?').bind(scheduleResult.operationId).first()).stage, 'evidence_review');

    const proposePatch = (clinic, evidence = null, bodyMarkdown) =>
      fetch('/api/admin/clinic-proposals/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ slug, newClinic: false, baseCommit: detail.baseCommit, blobSha: detail.blobSha, clinic, evidence, bodyMarkdown }),
      });
    const network = await proposePatch({ instagram: 'https://www.instagram.com/sede/' });
    assert.equal(network.status, 202);
    assert.deepEqual((await network.json()).reviewFields, ['instagram']);
    const phone = await proposePatch({ telefono1: '2123-4567' });
    assert.equal(phone.status, 202);
    const phoneResult = await phone.json();
    const storedPhone = JSON.parse((await db.prepare('SELECT payload_json FROM clinic_proposals WHERE operation_id = ?').bind(phoneResult.operationId).first()).payload_json);
    assert.deepEqual(storedPhone.changes, { telefono1: '2123-4567' });
    assert.equal(storedPhone.evidence.schemaVersion, 2);
    assert.equal((await proposePatch({}, null, 'Nombre del reportante: Identidad Sintética')).status, 422);
    const observedAt = new Date().toISOString();
    const sourceInput = { kind: 'direct_confirmation', url: '', platform: '', method: 'telefono', reference: 'ref-llamada-a' };
    const value = '2123-4567';
    const confirmed = toEvidenceV2(null, slug, observedAt);
    attachEditorEvidence(confirmed, sourceInput, [{ field: 'telefono1', value }], observedAt);
    let confirmedOperation;
    let emptyOperation;

    await t.test('a. confirmación directa de teléfono encola una propuesta v2', async () => {
      const response = await proposePatch({ telefono1: value }, confirmed);
      assert.equal(response.status, 202);
      confirmedOperation = await response.json();
      assert.equal(confirmedOperation.status, 'pending');
      assert.deepEqual(confirmedOperation.reviewFields, []);
      assert.equal(confirmed.facts[0].value, value);
      assert.equal(confirmed.sources[0].reuse, 'public_fact');
    });

    await t.test('b. el mismo cambio sin tipo se retiene como reported', async () => {
      const evidence = toEvidenceV2(null, slug, observedAt);
      attachEditorEvidence(evidence, { ...sourceInput, kind: '', method: '', reference: '' }, [{ field: 'telefono1', value }], observedAt);
      const response = await proposePatch({ telefono1: value }, evidence);
      assert.equal(response.status, 202);
      const reported = await response.json();
      assert.equal(reported.status, 'under_review');
      assert.deepEqual(reported.reviewFields, ['telefono1']);
      assert.equal(evidence.facts[0].status, 'reported');
    });

    await t.test('c. el panel muestra la retenida y la quita al descartar con motivo', async () => {
      const page = await fetch('/admin/?view=retenidas');
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.match(html, /Campos retenidos/);
      assert.match(html, /Motivo del descarte/);
      assert.ok(html.includes(`data-discard="${phoneResult.operationId}"`));
      assert.ok(html.includes(slug));
      assert.match(html, /Falta evidencia confirmada y vigente/);
      for (const path of [`/admin/editar/${slug}/`, '/admin/nueva/']) {
        const editor = await fetch(path);
        const form = await editor.text();
        assert.match(form, /Tipo de fuente/);
        assert.match(form, /value="official_site"/);
        assert.match(form, /value="official_social"/);
        assert.match(form, /value="direct_confirmation"/);
      }

      const discard = (reason) => fetch(`/api/admin/clinic-proposals/${phoneResult.operationId}/discard/`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1' },
        body: JSON.stringify({ reason }),
      });
      assert.equal((await discard('')).status, 422);
      const reason = 'Fuente insuficiente para este cambio';
      const result = await discard(reason);
      assert.equal(result.status, 200);
      assert.equal((await result.json()).status, 'discarded');
      assert.equal((await discard(reason)).status, 200);
      const queue = await (await fetch('/api/admin/clinic-proposals/')).json();
      assert.ok(!queue.items.some(item => item.operationId === phoneResult.operationId));
      assert.ok(!(await (await fetch('/admin/?view=retenidas')).text()).includes(`data-discard="${phoneResult.operationId}"`));
      const row = await db.prepare("SELECT stage, blob_sha, json_extract(payload_json, '$.discard.reason') AS reason FROM clinic_proposals WHERE operation_id = ?").bind(phoneResult.operationId).first();
      assert.deepEqual({ ...row }, { stage: 'discarded', blob_sha: null, reason });
      assert.equal((await discard('Otro motivo')).status, 409);
    });

    await t.test('d. una referencia con correo o teléfono se rechaza antes de encolar', async () => {
      const before = await db.prepare('SELECT COUNT(*) AS total FROM clinic_proposals').first();
      for (const reference of ['ref-81234567', 'ref-8123-4567', 'informante@example.test']) {
        const altered = structuredClone(confirmed);
        altered.sources[0].reference = reference;
        assert.equal((await proposePatch({ telefono1: value }, altered)).status, 422);
      }
      assert.deepEqual(await db.prepare('SELECT COUNT(*) AS total FROM clinic_proposals').first(), before);
    });

    await t.test('e. vaciar un teléfono está permitido sin evidencia', async () => {
      assert.notEqual(detail.clinic.telefono1, '');
      const response = await proposePatch({ telefono1: '' });
      assert.equal(response.status, 202);
      emptyOperation = await response.json();
      assert.equal(emptyOperation.status, 'pending');
      assert.deepEqual(emptyOperation.reviewFields, []);
    });

    await t.test('a, c, d y e. el runner escribe solo las dos operaciones elegibles a GitHub simulado', async () => {
      await db.prepare("UPDATE clinic_proposals SET next_attempt_at = '2099-01-01' WHERE stage IS NULL AND operation_id NOT IN (?, ?)")
        .bind(confirmedOperation.operationId, emptyOperation.operationId).run();
      const branches = new Set();
      const blobs = [];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        const path = new URL(String(url)).pathname.split('/repos/org/repo')[1];
        if (path === '/git/ref/heads/main') return Response.json({ object: { sha: expectedCommit } });
        if (path.startsWith('/git/ref/heads/')) {
          return branches.has(decodeURIComponent(path.slice('/git/ref/heads/'.length)))
            ? Response.json({ object: { sha: expectedCommit } }) : Response.json({}, { status: 404 });
        }
        if (path === '/git/refs' && init?.method === 'POST') {
          branches.add(JSON.parse(init.body).ref.slice('refs/heads/'.length));
          return Response.json({});
        }
        if (path.includes('/contents/')) return Response.json({ sha: detail.blobSha, content: rawClinic.toString('base64') });
        if (path === '/git/blobs') {
          blobs.push(JSON.parse(init.body).content);
          return Response.json({ sha: 'blob-' + blobs.length });
        }
        if (path === '/git/trees' || path === '/git/commits') return Response.json({ sha: 'fixture-sha' });
        if (path.startsWith('/git/refs/heads/')) return Response.json({});
        if (path === '/pulls' && init?.method === 'POST') return Response.json({ html_url: 'https://example.test/pull/1' });
        if (path === '/pulls') return Response.json([]);
        throw new Error('Llamada GitHub inesperada: ' + path);
      };
      try {
        const env = { DB: db, GITHUB_API_URL: 'https://api.github.test', GITHUB_REPOSITORY: 'org/repo', GITHUB_TOKEN: 'fixture' };
        for (let tick = 0; tick < 7; tick += 1) await runProposalRunner(env);
      } finally { globalThis.fetch = originalFetch; }

      assert.equal(blobs.length, 4);
      const phones = blobs.filter(blob => blob.startsWith('---')).map(blob => parseFrontmatter(blob).frontmatter.telefono1);
      assert.deepEqual(phones.sort(), ['', value]);
      const written = blobs.filter(blob => blob.startsWith('{')).map(blob => JSON.parse(blob));
      assert.ok(written.some(evidence => evidence.facts.some(fact => fact.value === value && fact.status === 'confirmed')));
      assert.ok(!branches.has('admin/clinic-proposal/' + phoneResult.operationId));
      const operations = await db.prepare('SELECT operation_id AS id, status FROM clinic_proposals WHERE operation_id IN (?, ?)').bind(confirmedOperation.operationId, emptyOperation.operationId).all();
      assert.deepEqual(operations.results.map(row => row.status), ['pr_open', 'pr_open']);
    });

    // The independent concurrency cases below have their own request window.
    await db.prepare('DELETE FROM admin_rate_buckets').run();
    githubBlobSha = 'b'.repeat(40);
    const remoteConflict = await fetch('/api/admin/clinic-proposals/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ slug, newClinic: false, baseCommit: detail.baseCommit, blobSha: detail.blobSha, clinic: detail.clinic, evidence: { schemaVersion: 1, slug, observedAt: new Date().toISOString(), fuentes: [{ url: 'https://example.com/ficha', tipo: 'publica' }], facts: [{ field: 'direccion', value: detail.clinic.direccion, references: [0], confidence: 'medium' }], conflicts: [] } }) });
    assert.equal(remoteConflict.status, 409);

    // Replay precedes mutable state: GitHub now disagrees (the blob moved), a NEW request with
    // that body is refused, but the stored answer of the original key is replayed as it was.
    const proposalReplay = await fetch('/api/admin/clinic-proposals/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': proposalKey }, body: proposalBody });
    assert.equal(proposalReplay.status, 202, await proposalReplay.text());
    assert.equal(proposalReplay.headers.get('Idempotency-Replayed'), 'true');
    const otherBody = await fetch('/api/admin/clinic-proposals/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': proposalKey }, body: JSON.stringify({ ...JSON.parse(proposalBody), baseCommit: 'c'.repeat(40) }) });
    assert.equal(otherBody.status, 409);
    assert.equal((await otherBody.json()).error, 'IDEMPOTENCY_CONFLICT');

    // DIFFERENT keys competing for the same failed operation: exactly one retry takes effect and
    // the loser stores and replays a conflict instead of a success its own mutation never made.
    const subject = (await db.prepare('SELECT subject FROM clinic_proposals LIMIT 1').first()).subject;
    await db.prepare("INSERT INTO clinic_proposals (operation_id, subject, idempotency_key, payload_hash, slug, base_commit, payload_json, status, retryable) VALUES ('op-retry', ?, ?, 'h', ?, ?, '{}', 'failed', 1)").bind(subject, crypto.randomUUID(), slug, expectedCommit).run();
    const retry = (key, reason = 'reintento') => fetch('/api/admin/operations/op-retry/retry/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': key }, body: JSON.stringify({ reason }) });
    const [r1, r2] = [crypto.randomUUID(), crypto.randomUUID()];
    const racing = await Promise.all([retry(r1), retry(r2)]);
    assert.deepEqual(racing.map(r => r.status).sort(), [200, 409], 'one retry wins, one is a CONFLICT');
    assert.deepEqual({ ...await db.prepare("SELECT status, retryable FROM clinic_proposals WHERE operation_id = 'op-retry'").first() }, { status: 'pending', retryable: 0 });
    const winnerKey = racing[0].status === 200 ? r1 : r2;
    const loserKey = winnerKey === r1 ? r2 : r1;
    // The winner's key replays its 200 even though the operation is no longer 'failed'.
    const winnerReplay = await retry(winnerKey);
    assert.equal(winnerReplay.status, 200);
    assert.equal(winnerReplay.headers.get('Idempotency-Replayed'), 'true');
    const loserReplay = await retry(loserKey);
    assert.equal(loserReplay.status, 409, 'the loser never gets a success replayed');
    assert.equal(loserReplay.headers.get('Idempotency-Replayed'), 'true');
    // A permanent failure cannot be resurrected by a late retry.
    await db.prepare("UPDATE clinic_proposals SET status = 'failed', retryable = 0, error_code = 'PERMANENT' WHERE operation_id = 'op-retry'").run();
    assert.equal((await retry(crypto.randomUUID())).status, 409);
    assert.equal((await db.prepare("SELECT status FROM clinic_proposals WHERE operation_id = 'op-retry'").first()).status, 'failed');

    // The same for report PATCH and for overrides: two keys, same expected revision.
    const patch = (key, expectedRevision, note) => fetch(`/api/admin/reports/${report.id}/`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': key }, body: JSON.stringify({ expectedRevision, status: 'resolved', resolutionNote: note }) });
    const reportRevision = Number((await db.prepare('SELECT revision FROM admin_report_state WHERE report_id = ?').bind(report.id).first()).revision);
    const patches = await Promise.all([patch(crypto.randomUUID(), reportRevision, 'A'), patch(crypto.randomUUID(), reportRevision, 'B')]);
    assert.deepEqual(patches.map(r => r.status).sort(), [200, 409]);
    assert.equal(Number((await db.prepare('SELECT revision FROM admin_report_state WHERE report_id = ?').bind(report.id).first()).revision), reportRevision + 1);
    const overrideRevision = Number((await db.prepare('SELECT revision FROM admin_overrides WHERE clinic_slug = ?').bind(slug).first()).revision);
    const put = (key, message) => fetch(`/api/admin/overrides/${slug}/`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': key }, body: JSON.stringify({ expectedRevision: overrideRevision, temporarilyClosed: false, message, schedule: null, expiresAt: null }) });
    const puts = await Promise.all([put(crypto.randomUUID(), 'Aviso A'), put(crypto.randomUUID(), 'Aviso B')]);
    assert.deepEqual(puts.map(r => r.status).sort(), [200, 409], 'a lost revision race is a 409, not a 503');
    assert.equal(Number((await db.prepare('SELECT revision FROM admin_overrides WHERE clinic_slug = ?').bind(slug).first()).revision), overrideRevision + 1);
    assert.equal(Number((await db.prepare('SELECT COUNT(*) AS n FROM override_audit WHERE clinic_slug = ? AND revision = ?').bind(slug, overrideRevision + 1).first()).n), 1);
    assert.equal(Number((await db.prepare('SELECT COUNT(*) AS n FROM admin_idempotency WHERE status = 200 AND path LIKE ?').bind(`%/overrides/${slug}/`).first()).n >= 1), 1);
  } finally { await mf.dispose(); }
});

// AUD-ADM-01: an active notice and a temporary closure are different facts.
test('avisos del panel: informativo y de horario no publican cierre; cierre, caducidad, CAS, idempotencia y auditoría', async () => {
  const build = JSON.parse(readFileSync('dist/server/wrangler.json', 'utf8'));
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'override-key', alg: 'RS256', use: 'sig' };
  const issuer = 'https://override-tests.cloudflareaccess.com';
  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({ iss: issuer, aud: 'override-aud', sub: 'editor', nbf: now - 30, exp: now + 600 }).setProtectedHeader({ alg: 'RS256', kid: 'override-key' }).sign(privateKey);
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: 'override-tests', modules: [build.main, ...readdirSync('dist/server', { recursive: true }).filter(path => path.endsWith('.mjs') && path !== build.main)].map(path => ({ type: 'ESModule', path: resolve('dist/server', path) })),
    compatibilityDate: build.compatibility_date, compatibilityFlags: build.compatibility_flags, cf: false,
    bindings: { ADMIN_ORIGIN: 'https://vet24cr.com', ADMIN_ENABLED: 'true', ACCESS_TEAM_DOMAIN: issuer, ACCESS_AUD: 'override-aud', ADMIN_SUBJECTS: 'editor' },
    assets: { directory: resolve('dist/client'), binding: 'ASSETS', run_worker_first: build.assets.run_worker_first, routerConfig: { has_user_worker: true } },
    d1Databases: ['DB'], kvNamespaces: ['SESSION'],
    outboundService: async request => {
      if (request.url === `${issuer}/cdn-cgi/access/certs`) return Response.json({ keys: [jwk] });
      throw new Error(`Unexpected outbound request: ${request.url}`);
    },
  }));
  try {
    const db = await mf.getD1Database('DB');
    const migration = readFileSync('migrations/0001_admin_panel.sql', 'utf8').replace(/^--.*$/gm, '');
    for (const statement of migration.split(';').map(sql => sql.trim()).filter(Boolean)) await db.prepare(statement).run();
    const fetch = (path, init = {}) => mf.dispatchFetch(`https://vet24cr.com${path}`, { redirect: 'manual', ...init, headers: { 'Cf-Access-Jwt-Assertion': token, Origin: 'https://vet24cr.com', ...(init.headers || {}) } });
    const slug = (await (await fetch('/api/admin/clinics/?limit=1')).json()).items[0].slug;
    const send = (method, body, key = crypto.randomUUID()) => fetch(`/api/admin/overrides/${slug}/`, { method, headers: { 'Content-Type': 'application/json', 'X-Vet24-Admin': '1', 'Idempotency-Key': key }, body: JSON.stringify(body) });
    const put = (body, key) => send('PUT', body, key);
    const row = () => db.prepare('SELECT is_temporarily_closed, active, revision, expires_at FROM admin_overrides WHERE clinic_slug = ?').bind(slug).first();
    const audit = async () => (await db.prepare('SELECT revision, before_json, after_json FROM override_audit WHERE clinic_slug = ? ORDER BY revision').bind(slug).all()).results.map(r => ({ revision: r.revision, before: JSON.parse(r.before_json), after: JSON.parse(r.after_json) }));
    const publicState = async () => (await (await fetch(`/api/status-override?slug=${slug}`)).json()).override;
    const inDays = days => new Date(Date.now() + days * 86400000).toISOString();
    const closedSchedule = { version: 1, timeZone: 'America/Costa_Rica', days: Array.from({ length: 7 }, () => ({ kind: 'closed' })), exceptions: [] };

    // Informational notice only: live, but not a closure, and it needs no expiry.
    const info = await put({ expectedRevision: 0, temporarilyClosed: false, message: 'Atención con cita previa esta semana', schedule: null, expiresAt: null });
    assert.equal(info.status, 200, await info.text());
    assert.deepEqual({ ...await row() }, { is_temporarily_closed: 0, active: 1, revision: 1, expires_at: null });
    let state = await publicState();
    assert.equal(state.is_temporarily_closed, false);
    assert.equal(state.override_status_text, 'Atención con cita previa esta semana');
    let trail = await audit();
    assert.equal(trail[0].after.temporarilyClosed, false);

    // Schedule-only notice: no message, no closure.
    const onlySchedule = await put({ expectedRevision: 1, temporarilyClosed: false, message: '', schedule: closedSchedule, expiresAt: null });
    assert.equal(onlySchedule.status, 200, await onlySchedule.text());
    assert.deepEqual({ ...await row() }, { is_temporarily_closed: 0, active: 1, revision: 2, expires_at: null });
    state = await publicState();
    assert.equal(state.is_temporarily_closed, false);
    assert.equal(state.override_status_text, null);
    assert.match(state.override_schedule_text, /Lunes cerrado/);

    // Closure rules are unchanged: expiry is mandatory and capped at seven days.
    for (const [label, expiresAt, expected] of [['sin caducidad', null, 422], ['pasada', inDays(-1), 422], ['más de siete días', inDays(8), 422]]) {
      const rejected = await put({ expectedRevision: 2, temporarilyClosed: true, message: 'Cierre', schedule: null, expiresAt });
      assert.equal(rejected.status, expected, label);
    }
    assert.equal((await row()).revision, 2, 'rejected closures leave the row unchanged');

    // Legitimate closure, with idempotent replay and a stale-revision (CAS) refusal.
    const closeKey = crypto.randomUUID();
    const closeBody = { expectedRevision: 2, temporarilyClosed: true, message: 'Cierre por mantenimiento', schedule: null, expiresAt: inDays(2) };
    const closed = await put(closeBody, closeKey);
    assert.equal(closed.status, 200, await closed.text());
    assert.equal((await row()).is_temporarily_closed, 1);
    assert.equal((await publicState()).is_temporarily_closed, true);
    const replay = await put(closeBody, closeKey);
    assert.equal(replay.headers.get('Idempotency-Replayed'), 'true');
    assert.equal((await row()).revision, 3, 'a replay does not write again');
    const stale = await put({ ...closeBody, message: 'Otro editor' });
    assert.equal(stale.status, 409);
    assert.deepEqual({ ...await row() }, { is_temporarily_closed: 1, active: 1, revision: 3, expires_at: (await row()).expires_at });
    trail = await audit();
    assert.equal(trail.length, 3);
    assert.deepEqual([trail[2].before.temporarilyClosed, trail[2].after.temporarilyClosed], [false, true]);

    // Updating an existing closure into an informational notice clears the closure.
    const relaxed = await put({ expectedRevision: 3, temporarilyClosed: false, message: 'Reabrimos con horario reducido', schedule: null, expiresAt: null });
    assert.equal(relaxed.status, 200, await relaxed.text());
    assert.deepEqual({ ...await row() }, { is_temporarily_closed: 0, active: 1, revision: 4, expires_at: null });
    assert.equal((await publicState()).is_temporarily_closed, false);
    trail = await audit();
    assert.deepEqual([trail[3].before.temporarilyClosed, trail[3].after.temporarilyClosed], [true, false]);

    // An expired closure is not published, even though the row stays active.
    await db.prepare("UPDATE admin_overrides SET is_temporarily_closed = 1, expires_at = ? WHERE clinic_slug = ?").bind('2020-01-01 00:00:00', slug).run();
    assert.equal(await publicState(), null);

    // Removal clears both facts and is audited.
    const removed = await send('DELETE', { expectedRevision: 4 });
    assert.equal(removed.status, 200, await removed.text());
    assert.deepEqual({ ...await row() }, { is_temporarily_closed: 0, active: 0, revision: 5, expires_at: null });
    assert.equal(await publicState(), null);
    trail = await audit();
    assert.equal(trail[4].after.temporarilyClosed, false);

    // AUD-ADM-03: a reservation abandoned by a dead request is recoverable, a live one is not.
    const recoveryKey = crypto.randomUUID();
    const recoveryBody = { expectedRevision: 5, temporarilyClosed: false, message: 'Aviso tras recuperación', schedule: null, expiresAt: null };
    assert.equal((await put(recoveryBody, recoveryKey)).status, 200);
    const pending = JSON.stringify({ success: false, error: 'REQUEST_IN_PROGRESS' });
    const crash = async age => {
      await db.prepare('UPDATE admin_overrides SET revision = 5, active = 0, override_status_text = NULL WHERE clinic_slug = ?').bind(slug).run();
      await db.prepare('DELETE FROM override_audit WHERE clinic_slug = ? AND revision = 6').bind(slug).run();
      await db.prepare(`UPDATE admin_idempotency SET status = 102, response_json = ?, created_at = datetime('now', ?) WHERE idempotency_key = ?`).bind(pending, age, recoveryKey).run();
    };
    await crash('-1 seconds');
    const live = await put(recoveryBody, recoveryKey);
    assert.equal(live.status, 409);
    assert.equal((await live.json()).error, 'REQUEST_IN_PROGRESS');
    await crash('-10 minutes');
    const recovered = await put(recoveryBody, recoveryKey);
    assert.equal(recovered.status, 200, await recovered.text());
    assert.deepEqual({ ...await row() }, { is_temporarily_closed: 0, active: 1, revision: 6, expires_at: null });
    const finished = await put(recoveryBody, recoveryKey);
    assert.equal(finished.headers.get('Idempotency-Replayed'), 'true');

    // AUD-ADM-03 (ownership): concurrent requests with the SAME key execute the operation once.
    // Whoever does not own the reservation answers in-progress or replays; none writes twice.
    const settleAll = async responses => Promise.all(responses.map(async r => ({ status: r.status, replayed: r.headers.get('Idempotency-Replayed') === 'true', text: await r.text() })));
    const fresh = (n) => ({ expectedRevision: 6, temporarilyClosed: false, message: `Aviso concurrente ${n}`, schedule: null, expiresAt: null });
    const parallelKey = crypto.randomUUID();
    const parallelBody = fresh('misma-clave');
    const parallel = await settleAll(await Promise.all(Array.from({ length: 5 }, () => put(parallelBody, parallelKey))));
    assert.equal(parallel.filter(r => r.status === 200 && !r.replayed).length, 1, JSON.stringify(parallel));
    for (const r of parallel) assert.ok(r.status === 200 || (r.status === 409 && JSON.parse(r.text).error === 'REQUEST_IN_PROGRESS'), r.text);
    assert.equal((await row()).revision, 7, 'one execution, one revision');
    assert.equal((await audit()).filter(a => a.revision === 7).length, 1, 'one audit row');

    // The same, over a reservation abandoned long ago: several retries race for the takeover and
    // exactly one wins. The takeover replaces the private owner token, which no response exposes.
    const racingKey = crypto.randomUUID();
    const racingBody = { ...fresh('toma'), expectedRevision: 7 };
    assert.equal((await put(racingBody, racingKey)).status, 200);
    const abandon = async () => {
      await db.prepare('UPDATE admin_overrides SET revision = 7, override_status_text = ? WHERE clinic_slug = ?').bind(parallelBody.message, slug).run();
      await db.prepare('DELETE FROM override_audit WHERE clinic_slug = ? AND revision = 8').bind(slug).run();
      await db.prepare(`UPDATE admin_idempotency SET status = 102, response_json = ?, created_at = datetime('now', '-10 minutes') WHERE idempotency_key = ?`).bind(pending, racingKey).run();
    };
    await abandon();
    const racing = await settleAll(await Promise.all(Array.from({ length: 5 }, () => put(racingBody, racingKey))));
    assert.equal(racing.filter(r => r.status === 200 && !r.replayed).length, 1, JSON.stringify(racing));
    for (const r of racing) assert.ok(r.status === 200 || (r.status === 409 && JSON.parse(r.text).error === 'REQUEST_IN_PROGRESS'), r.text);
    for (const r of [...parallel, ...racing]) assert.doesNotMatch(r.text, /owner/);
    assert.equal((await row()).revision, 8);
    assert.equal((await audit()).filter(a => a.revision === 8).length, 1);
    const closedOut = await db.prepare('SELECT status, response_json FROM admin_idempotency WHERE idempotency_key = ?').bind(racingKey).first();
    assert.equal(closedOut.status, 200);
    assert.doesNotMatch(closedOut.response_json, /owner/);
  } finally { await mf.dispose(); }
});
