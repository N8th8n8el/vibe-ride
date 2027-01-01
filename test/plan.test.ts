import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Engine, parseWorkout, totalDuration, type Sample } from '../src/core.ts';
import { LIBRARY } from '../src/library.ts';
import { addDays, buildPlan, isDone, nextSession, rampResult, type PlanSettings } from '../src/plan.ts';
import { buildRoute, parseGPX, rideTime } from '../src/route.ts';
import { RAMP_TEST } from '../src/workouts.ts';

const sessions = (p: PlanSettings) => buildPlan(p).flatMap(w => w.sessions);
const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;
const isHard = (s: { text?: string; hold?: { high: number } }) => !!s.text || s.hold!.high > .85;
const trip = { name: 'Tenerife', from: '2030-05-22', to: '2030-05-28', days: [22, 24, 25, 27, 28].map(d => `2030-05-${d}`) };

test('the plan holds together for every start day, number of rides and trip', () => {
  for (let d = 0; d < 7; d++) for (const rides of [3, 4, 5] as const) for (let t = 0; t < 60; t++) {
    const start = addDays('2030-05-06', d), from = addDays(start, t), to = addDays(from, t % 16), riding = [from, to].filter((x, i) => !i || x !== from);
    const plan: PlanSettings = { start, rides, ...(t && { trip: { name: 'Tenerife', from, to, days: riding } }) };
    const all = sessions(plan), label = JSON.stringify(plan);
    assert.equal(new Set(all.map(s => s.id)).size, all.length, label);
    assert.ok(all.every((s, i) => s.date >= start && (!i || s.date > all[i - 1]!.date)), label);
    assert.ok(all.at(-1)!.test, label);
    assert.ok(all.filter(s => /^\d/.test(s.id)).length >= 9, label);
    for (const [i, w] of buildPlan(plan).entries()) { // whole weeks, without a gap
      assert.ok(w.sessions.filter(s => !s.outdoors).length <= rides + 1, label);
      assert.equal(w.start, addDays(buildPlan(plan)[0]!.start, i * 7), label);
    }
    if (plan.trip && from <= addDays(all.at(-1)!.date, 3)) assert.deepEqual(all.filter(s => s.outdoors).map(s => s.date), riding, label); // otherwise the plan ends before it
    if (plan.trip) for (const s of all.filter(s => !s.outdoors)) {
      assert.ok(s.date < from || s.date > plan.trip.to, `${s.id} during the trip: ${label}`);
      const before = days(s.date, from);
      if (before > 0 && before <= 2 && s.id !== 'start-test') assert.ok(s.id.endsWith('opener') || s.id.startsWith('start'), `${s.id} just before the trip: ${label}`);
    }
  }
});

test('Mondays, Thursdays and Saturdays are free', () => {
  for (let d = 0; d < 7; d++) for (const rides of [3, 4, 5] as const) for (let t = 0; t < 60; t++) {
    const start = addDays('2030-05-06', d), from = addDays(start, t), plan: PlanSettings = { start, rides, ...(t && { trip: { name: 'Tenerife', from, to: addDays(from, 5) } }) };
    for (const s of sessions(plan)) if (s.id !== 'start-test' && !s.id.endsWith('extra')) assert.ok([0, 2, 3, 5].includes(new Date(s.date).getUTCDay()), `${s.id} on ${s.date}: ${JSON.stringify(plan)}`);
  }
});

test('hard days are never next to each other', () => {
  for (const plan of [{ start: '2030-05-05', rides: 4, trip }, { start: '2030-05-06', rides: 5 }, { start: '2030-05-09', rides: 3 }] as PlanSettings[]) {
    const hard = sessions(plan).filter(s => !s.outdoors && isHard(s));
    hard.forEach((s, i) => { if (i) assert.ok(days(hard[i - 1]!.date, s.date) >= 2, `${hard[i - 1]!.id} and ${s.id}`); });
  }
});

test('before a trip there is a climb from there, then a rest', () => {
  const all = sessions({ start: '2030-05-05', rides: 4, trip }), before = all.filter(s => s.date < trip.from);
  assert.equal(before.at(-1)!.date, '2030-05-19'); assert.equal(before.at(-1)!.route, 'teide-los-cristianos');
  const friday = sessions({ start: '2030-05-05', rides: 4, trip: { name: 'Tenerife', from: '2030-05-24', to: '2030-05-27' } }).filter(s => s.date < '2030-05-24');
  assert.equal(friday.at(-1)!.date, '2030-05-22'); assert.equal(friday.at(-1)!.minutes, 40); assert.equal(friday.at(-2)!.date, '2030-05-19'); // a short opener
  assert.ok(all.find(s => s.date > trip.to && s.test));
});

test('on a trip, long climbs alternate with easier days', () => {
  const out = sessions({ start: '2030-05-05', rides: 4, trip }).filter(s => s.outdoors), climbs = out.filter(s => s.terrain === 'climb');
  assert.deepEqual(out.map(s => s.date), trip.days);
  assert.deepEqual(climbs.map(s => s.date), ['2030-05-22', '2030-05-25', '2030-05-28']);
  assert.equal(new Set(climbs.map(s => s.route)).size, 3); assert.ok(climbs.every(s => s.route!.startsWith('teide')));
  assert.ok(!isDone(out[0]!, 9999)); // only ticked by hand
});

test('sessions last as long as they say, and routes are long enough', () => {
  const used = new Map<string, number>();
  for (const s of sessions({ start: '2030-05-06', rides: 5 }).concat(sessions({ start: '2030-05-05', rides: 4, trip }))) {
    if (s.text && !s.test) assert.equal(totalDuration(parseWorkout(s.text)), s.minutes * 60, s.id);
    if (!s.route || s.outdoors) continue;
    assert.equal(LIBRARY.find(r => r.id === s.route)?.terrain, s.terrain, s.id);
    const middle = (s.hold!.low + s.hold!.high) / 2, key = `${s.route} ${middle}`;
    if (!used.has(key)) used.set(key, rideTime(buildRoute(parseGPX(readFileSync(new URL(`../public/routes/${s.route}.gpx`, import.meta.url), 'utf8')).points), 87, 207 * middle)!);
    assert.ok(used.get(key)! >= s.minutes * 60, `${s.id} on ${s.route}`);
  }
});

test('finds the next session, leaving out missed ones', () => {
  const weeks = buildPlan({ start: '2030-05-06', rides: 4 });
  assert.equal(nextSession(weeks, '2030-05-06', () => false)!.id, 'start-test');
  assert.equal(nextSession(weeks, '2030-05-06', s => s.id === 'start-test')!.id, 'start-after');
  assert.equal(nextSession(weeks, '2030-05-11', () => false)!.id, 'start-long');
  assert.equal(nextSession(weeks, '2031-05-05', () => false), undefined);
  const easy = weeks[0]!.sessions[1]!;
  assert.ok(isDone(easy, 50 * 60)); assert.ok(!isDone(easy, 20 * 60));
});

test('the ramp test gives 75% of the best minute', () => {
  const steps = parseWorkout(RAMP_TEST.text), engine = new Engine(steps, 200), samples: Sample[] = [];
  while (engine.target! < 265) { samples.push({ t: samples.length * 1000, power: engine.target!, cadence: 90 }); engine.advance(1); }
  engine.skipToLast();
  assert.equal(engine.position!.remaining, 300); assert.equal(engine.target, 90);
  for (let i = 0; i < 120; i++) samples.push({ t: 0, power: 90, cadence: 80 });
  assert.deepEqual(rampResult(samples), { best: 260, ftp: 195 }); // 130% was the last full minute
  assert.equal(rampResult(samples.slice(0, 59)), null);
});
