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
  assert.deepEqual(parseClick(view(0x23, 8, 0xfd, 0xff, 0xff, 0xff, 0x0f)), { up: true, down: false });  // ↑, as the left one has no +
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
  const track = r.buildTrack(points), all = r.distances(points);
  assert.ok(track.length < 1000, `${track.length} points`);
  points.forEach((p, i) => { // 3 m, and 2 m for rounding
    const [lat, lon] = r.trackUntil(track, all[i]).at(-1)!;
    near(r.distances([p, { lat, lon, ele: 0 }])[1], 0, 5);
  });
});

test('finds places on the track, also on the way back and past the ends', () => {
  const place = (lat: number) => ({ lat, lon: 6, ele: 0 });
  const track = r.buildTrack([place(0), place(0.005), place(0.01), place(0)]);
  assert.deepEqual(track, [[0, 0, 6], [1112, 0.01, 6], [2224, 0, 6]]);
  const back = r.trackUntil(track, 1390);
  assert.deepEqual(back.slice(0, 2), [[0, 6], [0.01, 6]]); near(back[2][0], 0.0075, 1e-9);
  assert.deepEqual(r.trackUntil(track, 0).at(-1), [0, 6]);
  assert.deepEqual(r.trackUntil(track, 9999).at(-1), [0, 6]);
  const east = r.buildTrack([{ lat: 0, lon: 179.99, ele: 0 }, { lat: 0, lon: -179.99, ele: 0 }]);
  near(east[1][2], 180.01, 1e-5); // across the date line
});

test('included routes are complete, rideable and credited', () => {
  const folder = new URL('../public/routes/', import.meta.url);
  assert.deepEqual(readdirSync(folder).sort(), LIBRARY.map(x => `${x.id}.gpx`).sort());
  for (const { id, via, name: listed, terrain } of LIBRARY) {
    const xml = readFileSync(new URL(`${id}.gpx`, folder), 'utf8'), { name, points } = r.parseGPX(xml), route = r.buildRoute(points);
    assert.ok(name && points.every(p => p.ele !== null), id);
    assert.equal(name, listed);
    const hilly = r.ascent(route) / r.routeLength(route) * 1000; // metres up per kilometre
    assert.equal(hilly < 8 ? 'easy' : hilly < 28 ? 'rolling' : 'climb', terrain, `${id}: ${hilly}`);
    assert.ok(route.path!.length > 50, `${id} has no map`);
    near(route.path!.at(-1)![0], r.routeLength(route), 21);
    for (let d = 0; d < r.routeLength(route); d += 50) assert.ok(Math.abs(r.slopeAt(route, d, 100)) < 0.24, `${id} at ${d} m`);
    assert.match(xml, /OpenStreetMap contributors, ODbL[\s\S]*Heights: /, id);
    assert.match(via, /© OpenStreetMap contributors, heights /, id);
  }
});

test('climbing splits into done and to go', () => {
  const route = ramp(0.08, 2000);
  near(r.ascent(route, 0, 1000), 80, 2);
  near(r.ascent(route, 1000), 80, 2);
  near(r.ascent(route, 505, 1505), 80, 0.5);
  assert.equal(r.ascent(route, 700, 700), 0);
  assert.equal(r.ascent(route, 0, r.routeLength(route)), r.ascent(route));
});
test('the time left matches riding on at that power', () => {
  const ride = new r.RouteRide(ramp(0.05, 5000), 84);
  ride.advance(60, 200);
  const left = r.timeLeft(ride, () => 200)!, before = ride.distance;
  assert.equal(ride.distance, before); // only looks ahead
  ride.advance(left - 1, 200); assert.ok(!ride.finished);
  ride.advance(1, 200); assert.ok(ride.finished);
  assert.equal(r.timeLeft(ride, () => 200), 0);
  assert.equal(r.timeLeft(new r.RouteRide(ramp(0.05, 5000), 84), () => 0), null);
});
test('the time left learns the power on each slope', () => {
  // Two equal hills, ridden hard uphill and almost coasting downhill.
  const hills = r.buildRoute(Array.from({ length: 401 }, (_, i) => ({ lat: i * 50 / 111194.93, lon: 0, ele: 100 + 350 * (1 - Math.abs(i % 200 - 100) / 100) })));
  const rider = (slope: number) => slope > 0 ? 260 : 20;
  const ride = new r.RouteRide(hills, 84), ridden: { slope: number; power: number }[] = [];
  let seconds = 0, guess = 0, plain = 0;
  while (!ride.finished) {
    if (!guess && ride.distance >= 10000) {
      const average = ridden.reduce((sum, s) => sum + s.power, 0) / ridden.length;
      guess = seconds + r.timeLeft(ride, r.powerBySlope(ridden))!; plain = seconds + r.timeLeft(ride, () => average)!;
    }
    const slope = ride.slope, power = rider(slope);
    ride.advance(1, power); ridden.push({ slope, power }); seconds++;
  }
  near(guess, seconds, 60);
  assert.ok(Math.abs(guess - seconds) < Math.abs(plain - seconds) / 2);
  near(r.powerBySlope([{ slope: 0.06, power: 200 }])(-0.05), 200, 0.001); // not ridden yet: the average
});
test('estimates the time for a whole route', () => {
  const gentle = ramp(0.05, 5000), steep = ramp(0.2, 3000);
  assert.equal(r.rideTime(gentle, 84, 200), r.timeLeft(new r.RouteRide(gentle, 84), () => 200));
  assert.ok(r.rideTime(gentle, 84, 250)! < r.rideTime(gentle, 84, 200)!);
  assert.equal(r.timeLeft(new r.RouteRide(steep, 84), () => 160), null); // stalls without pushing harder
  near(r.rideTime(steep, 84, 160)!, 3000 / 1.65, 40);
  for (const { id } of LIBRARY) {
    const route = r.buildRoute(r.parseGPX(readFileSync(new URL(`../public/routes/${id}.gpx`, import.meta.url), 'utf8')).points);
    assert.ok(r.rideTime(route, 87, 100), id);
  }
});
