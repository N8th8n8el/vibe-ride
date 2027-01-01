import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rideFile } from '../src/history.ts';
import { bin } from '../src/chart.ts';
import { plansHandler } from '../plans-api.ts';
import { allowed, ridesHandler } from '../rides-api.ts';

const t = new Date(2026, 0, 2, 3, 4, 5).getTime();
const workout = rideFile('Test', 200, [100, 300].map((power, i) => ({ t: t + i * 1000, power, cadence: i ? null : 90, heart: null, target: 200 })));

test('summarises rides', () => {
  const { samples: _, ...s } = workout;
  assert.deepEqual({ ...s, start: 0 }, { id: '2026-01-02-030405', kind: 'workout', name: 'Test', start: 0, ftp: 200,
    seconds: 2, power: 200, maxPower: 300, work: 0, cadence: 90, heart: null, maxHeart: null });
  const route = rideFile('R', 200, [10, 15, 12, 14].map((altitude, i) => ({ t: t + i * 1000, power: 1, cadence: 1, altitude, distance: i * 5 })));
  assert.equal(route.kind, 'route'); assert.equal(route.climbed, 7); assert.equal(route.distance, 15);
});

test('bins values and keeps gaps', () => {
  assert.deepEqual(bin([1, 3, null, undefined, 5, null], 3), [2, null, 5]);
  assert.deepEqual(bin([1, 2], 400), [1, 2]);
});

test('only lets the app itself in', () => {
  assert.ok(allowed('127.0.0.1:5180')); assert.ok(allowed('localhost:5180', 'http://localhost:5180'));
  assert.ok(!allowed('evil.example:5180')); assert.ok(!allowed('127.0.0.1:5180', 'https://evil.example')); assert.ok(!allowed(undefined));
});

test('stores one file per plan', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plans-')), handle = plansHandler(dir);
  const server = http.createServer((q, r) => handle(q, r, () => { r.statusCode = 404; r.end(); })).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/plans`, plan = { name: 'FTP', start: '2030-05-05', rides: 4 };
  const put = (id: string, body: string) => fetch(`${url}/${id}`, { method: 'PUT', body });
  try {
    assert.deepEqual(await (await fetch(url)).json(), []);
    assert.equal((await put('a-1', JSON.stringify(plan))).status, 200);
    await writeFile(join(dir, 'broken.json'), '{');
    assert.deepEqual(await (await fetch(url)).json(), [{ done: [], routes: {}, ...plan, id: 'a-1' }]);
    for (const body of ['{', '{}', 'null', '{"name":"x","start":"soon"}']) assert.equal((await put('b', body)).status, 400);
    assert.equal((await put('..%2fx', JSON.stringify(plan))).status, 404);
    assert.equal((await fetch(url, { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await fetch(`${url}/a-1`, { method: 'DELETE' })).status, 200);
    assert.deepEqual(await (await fetch(url)).json(), []);
  } finally { server.close(); await rm(dir, { recursive: true }); }
});

test('stores one file per ride', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rides-')), handle = ridesHandler(dir);
  const server = http.createServer((q, r) => handle(q, r, () => { r.statusCode = 404; r.end(); })).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`, body = JSON.stringify(workout);
  try {
    assert.deepEqual(await (await fetch(url + 'rides')).json(), []);
    assert.equal((await fetch(url + 'rides/' + workout.id, { method: 'PUT', body })).status, 200);
    await writeFile(join(dir, '2026-01-01-000000.json'), '{broken');
    assert.deepEqual((await readdir(dir)).sort(), ['2026-01-01-000000.json', `${workout.id}.json`]);
    const { samples: _, ...summary } = workout;
    assert.deepEqual(await (await fetch(url + 'rides')).json(), [summary]);
    assert.deepEqual(await (await fetch(url + 'simulated-rides')).json(), []);
    assert.deepEqual(await (await fetch(url + 'rides/' + workout.id)).json(), workout);
    assert.equal((await fetch(url + 'rides/' + workout.id, { method: 'PUT', body: '{}' })).status, 400);
    assert.equal((await fetch(url + 'rides/..%2f..%2fx', { method: 'DELETE' })).status, 404);
    assert.equal((await fetch(url + 'rides/' + workout.id, { method: 'DELETE', headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await fetch(url + 'rides/' + workout.id, { method: 'DELETE' })).status, 200);
    assert.equal((await fetch(url + 'rides/' + workout.id)).status, 404);
  } finally { server.close(); await rm(dir, { recursive: true }); }
});
