import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDue, rideFile } from '../src/history.ts';
import { Intervals } from '../intervals.ts';
import { ridesHandler } from '../rides-api.ts';

const listen = async (f: http.RequestListener) => {
  const server = http.createServer(f).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};
const ride = rideFile('Sweet & spot', 200, [0, 1].map(i => ({ t: Date.UTC(2026, 0, 1) + i * 1000, power: 200, cadence: 90 })));

test('uploads each ride once and keeps the key private', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'icu-')), seen: { url: string; body: Buffer }[] = [];
  let failing = false;
  const icu = await listen(async (q, r) => {
    const chunks: Buffer[] = []; for await (const c of q) chunks.push(c);
    const good = q.headers.authorization === `Basic ${btoa('API_KEY:goodkey123')}`;
    r.statusCode = !good ? 401 : failing ? 500 : 200;
    if (q.method === 'POST' && good && !failing) seen.push({ url: q.url!, body: Buffer.concat(chunks) });
    r.end(JSON.stringify(q.method === 'POST' ? { id: 'i1', activities: [{ id: 'i77' }] } : { id: 'i1', name: 'Rider' }));
  });
  const file = join(dir, 'config/intervals.json'), handle = ridesHandler(join(dir, 'rides'), new Intervals(file, icu.url));
  const app = await listen((q, r) => { handle(q, r, () => { r.statusCode = 404; r.end(); }); });
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${app.url}/api/${path}`, { method, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return [r.status, await r.json()];
  };
  try {
    await call('PUT', `rides/${ride.id}`, ride);
    assert.deepEqual(await call('GET', 'intervals'), [200, { connected: false }]);
    assert.deepEqual(await call('POST', `intervals/${ride.id}`), [502, { error: 'Connect Intervals.icu first.' }]);
    assert.deepEqual(await call('PUT', 'intervals', { key: 'wrongkey1' }), [502, { error: 'Intervals.icu did not accept the API key.' }]);
    assert.deepEqual(await call('PUT', 'intervals', { key: 'a b' }), [502, { error: 'That does not look like an API key.' }]);
    const [status, answer] = await call('PUT', 'intervals', { key: 'goodkey123' });
    assert.equal(status, 200); assert.equal(answer.name, 'Rider'); assert.ok(!('key' in answer));
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    failing = true;
    assert.equal((await call('POST', `intervals/${ride.id}`))[0], 502);
    failing = false;
    const both = await Promise.all([1, 2].map(() => call('POST', `intervals/${ride.id}`)));
    both.push(await call('POST', `intervals/${ride.id}`));
    for (const b of both) assert.deepEqual(b, [200, { intervals: 'i77' }]);
    assert.equal(seen.length, 1);
    assert.match(seen[0].url, /^\/api\/v1\/athlete\/0\/activities\?name=Sweet\+%26\+spot&/);
    assert.ok(seen[0].body.includes('.FIT')); assert.ok(seen[0].body.includes(`filename="ride-${ride.id}.fit"`));
    assert.deepEqual(JSON.parse(await readFile(join(dir, `rides/${ride.id}.json`), 'utf8')), { ...ride, intervals: 'i77' });
    assert.deepEqual(await call('DELETE', 'intervals'), [200, { connected: false }]);
  } finally { icu.server.close(); app.server.close(); await rm(dir, { recursive: true }); }
});

test('only new, longer rides upload by themselves', () => {
  const account = { connected: true, since: '2025-12-31T00:00:00.000Z' }, long = { ...ride, seconds: 600 };
  assert.ok(isDue(long, account));
  assert.ok(!isDue(ride, account)); assert.ok(!isDue({ ...long, intervals: 'i1' }, account));
  assert.ok(!isDue({ ...long, start: '2025-01-01T00:00:00.000Z' }, account)); assert.ok(!isDue(long, { connected: false }));
});
