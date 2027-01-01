import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Zwift, zwiftHandler } from '../zwift.ts';

const listen = async (f: http.RequestListener) => {
  const server = http.createServer(f).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

test('logs in to Zwift, keeps the login private and gets a challenge signed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zwift-')), file = join(dir, 'config/zwift.json');
  let n = 0, lifetime = 3600, revoked = false, accepts = '';
  const grants: string[] = [];
  const fake = await listen(async (q, r) => { // stands in for both of Zwift's servers
    const chunks: Buffer[] = []; for await (const c of q) chunks.push(c);
    const body = Buffer.concat(chunks);
    if (q.url!.endsWith('/token')) {
      const form = new URLSearchParams(body.toString());
      grants.push(form.get('grant_type')!);
      const good = form.get('grant_type') === 'password' ? form.get('password') === 'test pass&word' : !revoked && form.get('refresh_token') === `refresh${n}`;
      r.statusCode = good ? 200 : 401;
      if (good) { n++; accepts = `access${n}`; }
      return r.end(JSON.stringify(good ? { access_token: `access${n}`, refresh_token: `refresh${n}`, expires_in: lifetime, refresh_expires_in: 86400 } : { error: 'invalid_grant' }));
    }
    if (q.url!.endsWith('/logout')) { grants.push('logout'); r.statusCode = 204; return r.end(); }
    r.statusCode = q.headers.authorization === `Bearer ${accepts}` ? 200 : 401;
    r.end(r.statusCode === 200 ? Buffer.from([...body].reverse()) : '');
  });
  const handle = zwiftHandler(new Zwift(file, fake.url, fake.url));
  const app = await listen((q, r) => { handle(q, r, () => { r.statusCode = 404; r.end(); }); });
  const call = async (method: string, path = '', body?: unknown, headers = {}) => {
    const r = await fetch(`${app.url}/api/zwift${path}`, { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return [r.status, await r.json()];
  };
  const unlock = () => call('POST', '/unlock', { challenge: '010203' });
  try {
    assert.deepEqual(await call('GET'), [200, { connected: false }]);
    assert.deepEqual(await unlock(), [502, { error: 'Log in to Zwift first.' }]);
    assert.deepEqual(await call('PUT', '', { email: 'a@example.com', password: 'wrong' }), [502, { error: 'Zwift did not accept this email and password.' }]);
    const [status, answer] = await call('PUT', '', { email: 'a@example.com', password: 'test pass&word' });
    assert.equal(status, 200); assert.deepEqual(Object.keys(answer), ['connected', 'until']); assert.ok(answer.until > Date.now() + 86_000_000);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.ok(!(await readFile(file, 'utf8')).includes('word'), 'the password is not saved');

    assert.deepEqual(await unlock(), [200, { answer: '030201' }]);
    assert.equal(grants.at(-1), 'password', 'no needless refresh');
    accepts = 'another'; // the server ended the session early
    assert.deepEqual(await unlock(), [200, { answer: '030201' }]);
    assert.equal(grants.at(-1), 'refresh_token');
    lifetime = 1; accepts = 'another';
    await unlock(); // leaves a token that is about to expire
    assert.deepEqual(await Promise.all([unlock(), unlock()]), [[200, { answer: '030201' }], [200, { answer: '030201' }]], 'two at once do not spoil each other\'s token');

    assert.equal((await call('POST', '/unlock', { challenge: 'xyz' }))[0], 400);
    assert.equal((await call('GET', '', undefined, { Origin: 'https://example.com' }))[0], 403);

    revoked = true;
    assert.deepEqual(await unlock(), [502, { error: 'The Zwift login is no longer valid. Log in again.' }]);
    assert.deepEqual(await call('GET'), [200, { connected: false }]);
    await call('PUT', '', { email: 'a@example.com', password: 'test pass&word' });
    assert.deepEqual(await call('DELETE'), [200, { connected: false }]);
    assert.equal(grants.at(-1), 'logout'); await assert.rejects(stat(file));
  } finally { app.server.close(); fake.server.close(); await rm(dir, { recursive: true }); }
});
