import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { simulateSlope, parseClick } from '../src/core.ts';
import { LIBRARY } from '../src/library.ts';
import * as r from '../src/route.ts';
import { decodeShape } from '../src/routing.ts';

const view = (...b: number[]) => new DataView(Uint8Array.from(b).buffer);
const near = (a: number, b: number, tolerance: number) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not near ${b}`);
/** Steady slope heading north. */
const ramp = (slope: number, metres: number) => r.buildRoute(Array.from({ length: metres / 50 + 1 }, (_, i) =>
  ({ lat: i * 50 / 111194.93, lon: 0, ele: 100 + i * 50 * slope })));

test('reads GPX tracks and routes, with or without elevation', () => {
  const g = r.parseGPX('<gpx><metadata><name>A &amp; B</name></metadata><trk><trkseg><trkpt lon="6" lat="45"><ele>700</ele></trkpt><trkpt lat="45.01" lon="6"/></trkseg></trk></gpx>');
  assert.equal(g.name, 'A & B');
  assert.deepEqual(g.points, [{ lat: 45, lon: 6, ele: 700 }, { lat: 45.01, lon: 6, ele: null }]);
  assert.equal(r.parseGPX('<gpx><rte><rtept lat="1" lon="2"></rtept><rtept lat="1.1" lon="2"/></rte></gpx>').points.length, 2);
  assert.throws(() => r.parseGPX('<gpx/>'));
});

test('builds an evenly spaced profile', () => {
  const route = ramp(0.08, 2000);
  near(r.routeLength(route), 2000, 20);
  near(r.slopeAt(route, 1000), 0.08, 0.001);
  near(r.slopeAt(route, 0), 0.08, 0.001);
  near(r.slopeAt(route, 5000), 0.08, 0.001);
  near(r.ascent(route), 160, 3);
});

test('smooths elevation steps', () => {
  const route = r.buildRoute(Array.from({ length: 100 }, (_, i) => ({ lat: i * 20 / 111194.93, lon: 0, ele: i < 50 ? 100 : 105 })));
  for (let d = 0; d < 1900; d += 10) assert.ok(r.slopeAt(route, d) < 0.05);
});

test('road speeds are realistic', () => {
  const ride = (slope: number, power: number) => {
    const x = new r.RouteRide(ramp(slope, 20000), 84);
    x.advance(300, power);
    return x.speed * 3.6;
  };
  near(ride(0, 200), 33, 2);
  near(ride(0.08, 250), 12, 1);
  assert.ok(ride(-0.06, 0) > 45);
  assert.equal(ride(0.08, 0), 0);
});

test('virtual gears give the road force at the matching cadence', () => {
  const mass = 84, real = 40 / 14;
  for (const slope of [-0.03, 0, 0.08]) for (const gear of [0, 8, 15, 23]) {
    const cadence = 1.4, wheel = cadence * real * r.WHEEL, road = cadence * r.GEARS[gear] * r.WHEEL;
    const sent = r.trainerSlope(slope, gear, real, wheel, mass);
    const trainerPower = (mass * 9.81 * (sent + 0.004) + 0.196 * wheel ** 2) * wheel;
    const roadPower = (mass * 9.81 * (slope + 0.004) + 0.196 * road ** 2) * road;
    near(trainerPower, roadPower, 0.01);
  }
});

test('slope command', () => {
  assert.deepEqual([...simulateSlope(0.08, 0.004, 0.39)], [0x11, 0, 0, 0x20, 0x03, 40, 39]);
  assert.deepEqual([...simulateSlope(-0.01, 0.004, 0.39)].slice(3, 5), [0x9c, 0xff]);
});

test('Zwift Click buttons', () => {
  assert.deepEqual(parseClick(view(0x23, 8, 0xff, 0xff, 0xff, 0xff, 0x0f)), { up: false, down: false });
  assert.deepEqual(parseClick(view(0x23, 8, 0xff, 0xdf, 0xff, 0xff, 0x0f)), { up: true, down: false });  // bit 12
  assert.deepEqual(parseClick(view(0x23, 8, 0xff, 0xfd, 0xff, 0xff, 0x0f)), { up: false, down: true });  // bit 8
  assert.deepEqual(parseClick(view(0x37, 8, 0, 16, 1)), { up: true, down: false });
  assert.equal(parseClick(view(0x19, 0x10, 0x64)), null);
  assert.equal(parseClick(view(0x23)), null);
});

test('decodes route shapes', () => {
  assert.deepEqual(decodeShape('_izlhA~rlgdF_{geC~ywl@_kwzCn`{nI'), // Google's reference line, at six decimals
    [{ lat: 38.5, lon: -120.2 }, { lat: 40.7, lon: -120.95 }, { lat: 43.252, lon: -126.453 }]);
});

test('keeps a small track that still puts the rider in the right place', () => {
  const points = Array.from({ length: 3000 }, (_, i) => // a winding loop of about 60 km
    ({ lat: 46.5 + 0.08 * Math.sin(i / 477) + 0.004 * Math.sin(i / 25), lon: 11.8 + 0.12 * Math.cos(i / 477), ele: 0 }));
  const track = r.buildTrack(points), all = r.distances(points), { width, height } = r.trackBounds(track);
  assert.ok(track.length < 1000, `${track.length} points`);
  const metres = Math.PI / 180 * 6371000;
  points.forEach((p, i) => near(r.trackUntil(track, all[i]).at(-1)![1], (p.lat - points[0].lat) * metres, Math.max(width, height) / 1000 + 3)); // 3 m for rounding
});

test('finds places on the track, also on the way back and past the ends', () => {
  const north = (m: number) => ({ lat: m / 111194.93, lon: 6, ele: 0 });
  const track = r.buildTrack([north(0), north(500), north(1000), north(0)]);
  assert.deepEqual(track, [[0, 0, 0], [1000, 0, 1000], [2000, 0, 0]]);
  assert.deepEqual(r.trackUntil(track, 1250), [[0, 0], [0, 1000], [0, 750]]);
  assert.deepEqual(r.trackUntil(track, 0).at(-1), [0, 0]);
  assert.deepEqual(r.trackUntil(track, 9999).at(-1), [0, 0]);
  const east = r.buildTrack([{ lat: 0, lon: 179.99, ele: 0 }, { lat: 0, lon: -179.99, ele: 0 }]); // across the date line
  near(east[1][1], 2224, 1);
});

test('included routes are complete, rideable and credited', () => {
  const folder = new URL('../public/routes/', import.meta.url);
  assert.deepEqual(readdirSync(folder).sort(), LIBRARY.map(x => `${x.id}.gpx`).sort());
  for (const { id, via } of LIBRARY) {
    const xml = readFileSync(new URL(`${id}.gpx`, folder), 'utf8'), { name, points } = r.parseGPX(xml), route = r.buildRoute(points);
    assert.ok(name && points.every(p => p.ele !== null), id);
    assert.ok(r.ascent(route) > 600, id);
    assert.ok(route.track!.length > 50, `${id} has no map`);
    near(route.track!.at(-1)![0], r.routeLength(route), 21);
    for (let d = 0; d < r.routeLength(route); d += 50) assert.ok(Math.abs(r.slopeAt(route, d, 100)) < 0.24, `${id} at ${d} m`);
    assert.match(xml, /OpenStreetMap contributors, ODbL[\s\S]*Heights: /, id);
    assert.match(via, /© OpenStreetMap contributors, heights /, id);
  }
});
