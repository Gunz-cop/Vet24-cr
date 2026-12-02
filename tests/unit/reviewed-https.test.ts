import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TLSSocket } from 'node:tls';
import { dialPinned } from '../../scripts/clinics/reviewed-transport.ts';

test('pinned HTTPS verifies trust and hostname and bounds a real loopback response', { timeout: 10000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vet24-https-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const keyPath = join(dir, 'key.pem');
  const certPath = join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=clinic.test', '-addext', 'subjectAltName=DNS:clinic.test',
    '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' });
  const ca = readFileSync(certPath, 'utf8');
  let requests = 0;
  const stall = new AbortController();
  let resolveStalledSocketClosed!:()=>void;
  const stalledSocketClosed=new Promise<void>(resolve=>{resolveStalledSocketClosed=resolve;});
  const server = createServer({ key: readFileSync(keyPath), cert: ca }, (req, res) => {
    requests++;
    assert.equal(req.headers.host, 'clinic.test');
    assert.equal((req.socket as TLSSocket & { servername: string }).servername, 'clinic.test');
    assert.equal(req.headers['accept-encoding'], 'identity');
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/unexpected' });
      res.end();
    } else if (req.url === '/oversized') {
      res.write('1234');
      res.end('5678');
    } else if (req.url === '/compressed') {
      res.writeHead(200, { 'Content-Encoding': 'gzip' });
      res.end('data');
    } else if (req.url === '/partial') {
      res.writeHead(200, { 'Content-Length': 8 });
      res.write('1234', () => res.destroy());
    } else if (req.url === '/stall') {
      req.socket.once('close',resolveStalledSocketClosed);
      res.write('data', () => stall.abort());
    } else {
      res.end('ok');
    }
  });
  server.listen(0, '127.0.0.1');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const tls = { port: address.port, ca };
  const options = { ip: '127.0.0.1', signal: AbortSignal.timeout(3000), maxBytes: 6 };
  const request = (path: string) => dialPinned({ ...options, url: new URL('https://clinic.test' + path) }, tls);
  assert.equal(Buffer.from((await request('/')).body).toString(), 'ok');
  assert.equal((await request('/redirect')).status, 302);
  await assert.rejects(request('/oversized'), /oversized/);
  await assert.rejects(request('/compressed'), /unsupported_content/);
  await assert.rejects(dialPinned({ ...options, maxBytes: 8, url: new URL('https://clinic.test/partial') }, tls), /incomplete_response|socket hang up/);
  await assert.rejects(dialPinned({ ...options, url: new URL('https://other.test/') }, tls), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
  await assert.rejects(dialPinned({ ...options, url: new URL('https://clinic.test/') }, { port: tls.port }), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
  await assert.rejects(dialPinned({ ...options, signal: stall.signal, url: new URL('https://clinic.test/stall') }, tls), /abort|incomplete_response/i);
  await stalledSocketClosed;
  assert.equal(requests, 6);
});
