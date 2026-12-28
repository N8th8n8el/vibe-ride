import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkout, totalDuration } from '../src/core.ts';
import { Brain, LINES } from '../src/coach/brain.ts';
import { coachWorkout, paceFor, routeCourse, workoutCourse } from '../src/coach/course.ts';
import { RouteRide } from '../src/route.ts';
import type { Order, RideState } from '../src/coach/types.ts';

const near = (a: number, b: number, tolerance: number) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not near ${b}`);
/** Repeatable random numbers (mulberry32). */
const seeded = (seed: number) => () => {
  seed = seed + 0x6d2b79f5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 2 ** 32;
};

test('the pace rises with the slope', () => {
  near(paceFor(0, 200), 150, 1);
  near(paceFor(0.08, 200), 200, 1);
  near(paceFor(0.2, 200), 200, 1);
  near(paceFor(-0.1, 200), 100, 1);
  for (let s = -0.25; s < 0.25; s += 0.001) {
    const step = paceFor(s + 0.001, 200) - paceFor(s, 200);
    assert.ok(step >= 0 && step < 2);
  }
});

test('a workout becomes a road that climbs with the pace', () => {
  const c = workoutCourse(parseWorkout('5m 50%\n5m 100%\n5m 120%\n5m 50-100%\n5m 50%'), 250);
  const gradient = (t: number) => { const d = c.distanceAt(t); return (c.altitude(d + 5) - c.altitude(d - 5)) / 10; };
  near(gradient(150), -0.01, 0.011);
  near(gradient(450), 0.06, 0.005);
  near(gradient(750), 0.1, 0.005);
  assert.ok(gradient(960) < gradient(1050) && gradient(1050) < gradient(1140));
  near(c.distanceAt(160) - c.distanceAt(150), 90, 1);
  near(c.distanceAt(760) - c.distanceAt(750), 60, 1);
});

test('the road has no jumps or kinks and never ends', () => {
  for (const text of ['30s 50%\n10s 120%\n10s 50%\n1m 300w', '1s 100%', '100x (30s 120%, 30s 50%)']) {
    const steps = parseWorkout(text), c = workoutCourse(steps, 200), total = totalDuration(steps), end = c.distanceAt(total);
    for (let t = -5; t < total + 5; t += 0.1) {
      const step = c.distanceAt(t + 0.1) - c.distanceAt(t);
      assert.ok(step >= 0 && step < 1);
    }
    for (let d = -50; d < end + 50; d++) {
      const slope = c.altitude(d + 1) - c.altitude(d), next = c.altitude(d + 2) - c.altitude(d + 1);
      assert.ok(Math.abs(next - slope) < 0.025, `kink at ${d}`);
      assert.ok(Math.abs(c.side(d + 1) - c.side(d)) < 0.3);
    }
    assert.equal(c.altitude(-1e9), c.altitude(0));
    assert.equal(c.altitude(1e9), c.altitude(end));
    assert.ok(Number.isFinite(c.side(-1e9)) && Number.isFinite(c.side(1e9)));
  }
  assert.equal(workoutCourse([], 200).altitude(10), 0);
  assert.equal(workoutCourse([], 200).distanceAt(10), 0);
});

test('a route keeps its real altitude', () => {
  const c = routeCourse({ ele: [100, 102, 104, 103] });
  assert.deepEqual([-100, 0, 10, 40, 60, 1000].map(c.altitude), [100, 100, 101, 104, 103, 103]);
  assert.ok(Number.isFinite(c.side(-100)));
});

test('the coach invents sensible sessions of any length', () => {
  const texts = new Set<string>(), names = new Set<string>();
  for (let minutes = 1; minutes <= 90; minutes++) for (let seed = 0; seed < 40; seed++) {
    const { name, text } = coachWorkout(minutes, seeded(seed * 100 + minutes)), steps = parseWorkout(text);
    const peaks = steps.map(s => Math.max(s.start, s.end));
    near(totalDuration(steps), minutes * 60, 60);
    assert.ok(steps[0].start <= 60 && peaks[0] <= 75, text);
    assert.ok(peaks.at(-1)! <= 60, text);
    assert.ok(Math.max(...peaks) <= 120 && Math.max(...peaks) >= 85, text);
    assert.ok(steps.every(s => s.duration >= 5 && Math.min(s.start, s.end) >= 45), text);
    if (minutes <= 5) assert.ok(steps.slice(1, -1).every(s => s.duration <= 30), text);
    texts.add(text); names.add(name);
  }
  assert.ok(texts.size > 3000 && names.size > 12);
  for (const edge of [0, 0.999999]) for (const minutes of [0, 1, 6, 45, 200]) parseWorkout(coachWorkout(minutes, () => edge).text);
});

// ---------- Brain ----------

type Said = Order & { at: number };
/** A ride whose state can change between stretches. */
class Ride {
  said: Said[] = [];
  brain: Brain;
  state: RideState = { kind: 'route', seconds: 0, progress: 0.2, left: null, paused: false, power: 200, cadence: 85, heart: 140, ftp: 250, pace: 200, slope: 0, block: null };
  constructor(seed = 1) { this.brain = new Brain(seeded(seed)); }
  /** Returns what was said in this stretch. */
  go(seconds: number, change: Partial<RideState> = {}): Said[] {
    Object.assign(this.state, change);
    const from = this.said.length;
    for (let t = 0; t < seconds; t += 0.25) {
      const order = this.brain.update({ ...this.state }, 0.25);
      if (order) this.said.push({ ...order, at: this.state.seconds });
      if (!this.state.paused) {
        this.state.seconds += 0.25;
        if (this.state.block) this.state.block = { ...this.state.block, remaining: this.state.block.remaining - 0.25 };
      }
    }
    return this.said.slice(from);
  }
}
type Topic = keyof typeof LINES;
const topic = (o: Order) => (Object.keys(LINES) as Topic[]).find(k => LINES[k].some(line =>
  new RegExp(`^${line.replace(/[?.]/g, '\\$&').replace(/\{\w+\}/g, '\\d+ (watts|percent)')}$`).test(o.say)))!;
const topics = (said: Order[]) => said.map(topic);
const insults = (said: Said[]) => said.filter(o => topic(o).startsWith('insult'));

test('every line can be spoken', () => {
  for (const [key, lines] of Object.entries(LINES)) {
    assert.ok(lines.length >= (key.startsWith('insult') ? 12 : 6), key);
    assert.equal(new Set(lines).size, lines.length);
    for (const line of lines) {
      assert.ok(line.replace(/\{\w+\}/g, 'two words').split(/\s+/).length <= 14, line);
      assert.match(line, /^[A-Za-z ,.!?{}]+$/);
      assert.doesNotMatch(line, /\b[A-Z]{2,}\b/);
    }
  }
});

test('insults wait for the grace period, escalate and stop', () => {
  const ride = new Ride();
  assert.equal(topics(ride.go(15, { power: 50 }))[0], 'start');
  const said = insults(ride.go(100));
  near(said[0].at, 23, 1);
  assert.deepEqual([...new Set(topics(said))], ['insult1', 'insult2', 'insult3']);
  assert.deepEqual([said[0].mood, said.at(-1)!.mood, said.at(-1)!.sound], ['pushing', 'furious', 'airhorn']);
  for (let i = 1; i < said.length; i++) assert.ok(said[i].at - said[i - 1].at >= 10 && said[i].at - said[i - 1].at <= 14);

  const back = ride.go(12, { power: 200 });
  assert.deepEqual([topic(back[0]), back[0].mood, back[0].sound], ['recovered', 'proud', 'cheer']);
  assert.equal(topic(insults(ride.go(20, { power: 50 }))[0]), 'insult1');
});

test('a new pace gives time to react', () => {
  const ride = new Ride();
  ride.go(60, { power: 120, pace: 120 });
  assert.equal(insults(ride.go(15.5, { pace: 250 })).length, 0);
  assert.ok(insults(ride.go(12)).length > 0);
  const easier = new Ride();
  easier.go(60);
  assert.ok(!topics(easier.go(17, { pace: 100 })).includes('tooHard'));
  assert.ok(topics(easier.go(12)).includes('tooHard'));
});

test('an easier pace alone earns no cheer', () => {
  const ride = new Ride();
  ride.go(40, { power: 100 });
  assert.ok(!topics(ride.go(40, { pace: 100 })).includes('recovered'));
});

test('orders keep their distance, but the coach never falls silent', () => {
  for (let seed = 0; seed < 30; seed++) {
    const ride = new Ride(seed), random = seeded(seed + 99);
    for (let i = 0; i < 40; i++) ride.go(15, { power: 60 + random() * 240, cadence: 50 + random() * 50, slope: random() * 0.1 });
    ride.said.slice(1).forEach((o, i) => assert.ok(o.at - ride.said[i].at >= 8));
    const calm = new Ride(seed);
    calm.go(600);
    calm.said.slice(1).forEach((o, i) => assert.ok(o.at - calm.said[i].at >= 15 && o.at - calm.said[i].at <= 26));
    assert.ok(topics(calm.said).filter(t => t === 'praise').length <= 9);
  }
});

test('announces blocks at once and warns before hard ones', () => {
  const ride = new Ride();
  ride.go(60, { kind: 'workout', power: 125, pace: 125, block: { index: 0, count: 3, remaining: 60, nextPace: 252 } });
  const warning = ride.said.at(-1)!;
  assert.equal(topic(warning), 'warning');
  near(warning.at, 55, 0.5);
  assert.match(warning.say, /250 watts/);
  const [block] = ride.go(2, { power: 250, pace: 252, block: { index: 1, count: 3, remaining: 2, nextPace: 125 } });
  assert.deepEqual([topic(block), block.sound, block.at], ['hard', 'whistle', 60]);
  assert.match(block.say, /250 watts/);
  const [next] = ride.go(5, { power: 125, pace: 125, block: { index: 2, count: 3, remaining: 300, nextPace: null } });
  assert.deepEqual([topic(next), next.at], ['easy', 63]);
});

test('a pause is quiet', () => {
  const ride = new Ride();
  assert.equal(ride.go(5, { paused: true }).length, 0); // not started yet
  ride.go(40, { paused: false, power: 50 });
  assert.deepEqual(topics(ride.go(300, { paused: true, power: 0 })), ['pause']);
  assert.deepEqual(topics(ride.go(15, { paused: false })), ['resume']);
});

test('without a power reading there is nothing to say about it', () => {
  const ride = new Ride();
  const allowed = ['start', 'idle', 'cadence'];
  assert.ok(topics(ride.go(600, { power: null, cadence: null })).every(t => allowed.includes(t)));
  assert.ok(topics(ride.go(30, { cadence: 45 })).includes('cadence'));
});

test('comments on slowness, haste, hills and the finish', () => {
  const ride = new Ride();
  ride.go(30);
  assert.ok(topics(ride.go(30, { power: 160 })).includes('nudge'));
  assert.ok(topics(ride.go(30, { power: 260 })).includes('tooHard'));
  assert.ok(topics(ride.go(20, { power: 200, slope: 0.08 })).includes('steep'));
  assert.ok(topics(ride.go(10, { slope: 0, progress: 0.91 })).includes('lastTenth'));
  const short = new Ride();
  short.go(550, { progress: 0.5 });
  assert.ok(topics(short.go(15, { progress: 0.91, left: 55 })).includes('lastMinute'));
  assert.ok(!topics(short.go(30, { progress: 0.95, left: 30 })).includes('lastTenth'));
});

test('no line returns before the others were used', () => {
  for (let seed = 0; seed < 20; seed++) {
    const ride = new Ride(seed);
    ride.go(900, { power: 40 });
    const said = ride.said.filter(o => topic(o) === 'insult3').map(o => o.say), size = LINES.insult3.length;
    assert.ok(said.length > size * 2);
    for (let i = 0; i + size <= said.length; i += size) assert.equal(new Set(said.slice(i, i + size)).size, size);
    said.slice(1).forEach((line, i) => assert.notEqual(line, said[i]));
  }
});

test('the pace on a route always keeps the bike moving', () => {
  for (const slope of [0, 0.05, 0.1, 0.18, 0.25]) {
    const flat = Array.from({ length: 200 }, (_, i) => i * 20 * slope), ride = new RouteRide({ ele: flat }, 87);
    for (let i = 0; i < 300; i++) ride.advance(1, paceFor(ride.slope, 215, ride.mass));
    assert.ok(ride.speed > 1, `${slope}`);
  }
});

test('announces a block by whether the pace goes up or down', () => {
  const say = (from: number, to: number) => {
    const brain = new Brain(() => 0.5);
    const state = (index: number, pace: number): RideState => ({ kind: 'workout', seconds: 30, progress: 0.3, left: 900, paused: false, power: pace, cadence: 90, heart: null, ftp: 200, pace, slope: 0, block: { index, count: 5, remaining: 60, nextPace: null } });
    for (let i = 0; i < 20; i++) brain.update(state(0, from), 0.25);
    return brain.update(state(1, to), 0.25)?.mood ?? null;
  };
  assert.equal(say(100, 160), 'pushing'); // was called easing off
  assert.equal(say(240, 180), 'calm');
  assert.equal(say(124, 130), null);
});

test('one minute left follows the clock, not the share ridden', () => {
  const brain = new Brain(() => 0.5), said: string[] = [];
  for (let i = 0; i < 400; i++) {
    const order = brain.update({ kind: 'route', seconds: 70 + i / 4, progress: 0.6, left: 2000, paused: false, power: 200, cadence: 90, heart: null, ftp: 250, pace: 200, slope: 0, block: null }, 0.25);
    if (order) said.push(order.say);
  }
  assert.ok(!said.some(s => LINES.lastMinute.includes(s)));
});
