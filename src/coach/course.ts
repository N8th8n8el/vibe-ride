// The road under the coach, the pace he asks for on it, and the sessions he invents. No DOM or Three.

import { formatStep, parseWorkout, stepWatts, totalDuration, type Step } from '../core.ts';
import { altitudeAt, climbingPower, type Route } from '../route.ts';
import type { Course } from './types.ts';

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const ease = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/** Watts the coach asks for on a slope: 75% of FTP on the flat, 100% from 8% up, 50% from -6% down. More where that would not move the bike. */
export function paceFor(slope: number, ftp: number, mass = 0): number {
  return Math.max(ftp * (0.75 + 0.25 * ease(slope / 0.08) - 0.25 * ease(-slope / 0.06)), climbingPower(slope, mass) * 1.1);
}

// Two waves that do not repeat together. The tightest bend has a radius of about 300 m.
const side = (d: number) => 18 * Math.sin(d / 140) + 9 * Math.sin(d / 61);

const CLIMB = [[0.5, -0.01], [0.65, 0], [0.75, 0.012], [1, 0.06], [1.2, 0.1], [1.5, 0.13]]; // share of FTP, gradient
function gradientFor(share: number): number {
  const i = CLIMB.findIndex(([s]) => s >= share);
  if (i <= 0) return CLIMB.at(i)![1]; // 0 is the first entry, -1 the last
  const [a, from] = CLIMB[i - 1], [b, to] = CLIMB[i];
  return from + (to - from) * (share - a) / (b - a);
}
const speedFor = (share: number) => 9 - 3 * clamp((share - 0.55) / 0.65, 0, 1);

/** Moving average over r values on each side; the first and last value go on beyond the ends. */
function blend(values: Float64Array, r: number): Float64Array {
  const at = (i: number) => values[clamp(i, 0, values.length - 1)];
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += at(i);
  return values.map((_, i) => {
    const mean = sum / (2 * r + 1);
    sum += at(i + r + 1) - at(i - r);
    return mean;
  });
}

/** Reads a list of evenly spaced values; the ends go on flat. */
function lookup(values: Float64Array, x: number): number {
  const last = values.length - 1, p = clamp(x, 0, last), i = Math.min(Math.floor(p), Math.max(0, last - 1));
  return last ? values[i] + (values[i + 1] - values[i]) * (p - i) : values[0];
}

const BLEND = 3;  // s before and after a block change in which the gradient moves
const GRID = 4;   // m between altitude samples

/** A road that climbs as steeply as the workout is hard. */
export function workoutCourse(steps: Step[], ftp: number): Course & { distanceAt(elapsed: number): number } {
  const total = totalDuration(steps);
  const tick = Math.max(0.5, total / 200_000), n = Math.ceil(total / tick); // very long workouts get coarser ticks
  const gradients = new Float64Array(n), speeds = new Float64Array(n);
  for (let i = 0, step = 0, start = 0; i < n; i++) {
    const t = Math.min((i + 0.5) * tick, total);
    while (step < steps.length - 1 && t >= start + steps[step].duration) start += steps[step++].duration;
    const share = stepWatts(steps[step], t - start, ftp) / ftp;
    gradients[i] = gradientFor(share);
    speeds[i] = speedFor(share);
  }
  const r = Math.max(1, Math.round(BLEND / tick));
  gradients.fill(0, 0, r).fill(0, -r); // levels out before the flat ends
  const gradient = blend(gradients, r), speed = blend(speeds, r);

  const distance = new Float64Array(n + 1), height = new Float64Array(n + 1); // at every tick
  for (let i = 0; i < n; i++) {
    distance[i + 1] = distance[i] + speed[i] * tick;
    height[i + 1] = height[i] + gradient[i] * speed[i] * tick;
  }
  // Resampled by distance, so that drawing the road needs no search.
  const length = distance[n], cells = Math.ceil(length / GRID), grid = length / (cells || 1);
  const altitudes = new Float64Array(cells + 1);
  for (let k = 0, i = 0; k <= cells; k++) {
    const d = Math.min(k * grid, length);
    while (i < n - 1 && distance[i + 1] < d) i++;
    altitudes[k] = n ? height[i] + gradient[i] * (d - distance[i]) : 0;
  }
  return {
    altitude: d => lookup(altitudes, d / (grid || 1)),
    side,
    distanceAt: elapsed => lookup(distance, elapsed / tick),
  };
}

export function routeCourse(route: Route): Course {
  return { altitude: d => altitudeAt(route, d), side };
}

// ---------- The coach's own sessions ----------

const NAMES = ['The Parked Car Protocol', 'Regret, With Intervals', 'Glacier Chasing for Beginners', 'The Unpaid Parking Ticket',
  'Tea Break Cancelled', 'Revenge of the Shopping Trolley', 'Gnome Man\'s Land', 'Suspiciously Uphill', 'This Was Your Idea',
  'Legs, Meet Consequences', 'The Polite Volcano', 'Buffering, Please Pedal', 'Excuses Not Included', 'Escape From the Sofa',
  'Mildly Furious Badgers', 'The Last Biscuit Sprint', 'Continental Drift Racing', 'Wobbly Wheels of Justice',
  'Nobody Move, Except You', 'A Strongly Worded Climb'];

const EASY = 85; // % of FTP from which a block counts as an effort

/** A random session of the given length, 1 to 90 minutes, in the workout text format. */
export function coachWorkout(minutes: number, random: () => number = Math.random): { name: string; text: string } {
  const int = (lo: number, hi: number, by = 1) => lo + by * Math.min(Math.floor(random() * ((hi - lo) / by + 1)), Math.round((hi - lo) / by));
  const pick = <T>(list: T[]) => list[int(0, list.length - 1)];
  const block = (duration: number, start: number, end = start) => formatStep({ duration, start, end, unit: '%' });
  const total = Math.round(clamp(minutes, 1, 90) * 60), name = pick(NAMES);

  if (total <= 300) {
    const warm = Math.round(total * 0.2), on = total < 120 ? 10 : int(15, 25, 5), off = total < 120 ? 10 : int(15, 20, 5);
    const reps = Math.floor((total * 0.9 - warm) / (on + off)); // what is left over goes to the finish
    const efforts = Array.from({ length: reps }, () => `${block(on, int(95, 120, 5))}, ${block(off, 50)}`);
    return { name, text: [block(warm, 50, 70), ...efforts, block(total - warm - reps * (on + off), 55, 45)].join('\n') + '\n' };
  }

  const sets: (() => string)[] = [
    () => `${int(3, 8)}x (${block(int(30, 60, 15), int(112, 120, 2))}, ${block(int(30, 60, 15), 50)})`,
    () => `${int(4, 10)}x (${block(int(15, 20, 5), 120)}, ${block(40, 50)})`,
    () => `${int(2, 4)}x (${block(int(120, 300, 30), int(95, 105))}, ${block(int(90, 150, 30), 55)})`,
    () => `${int(2, 4)}x (${block(120, int(88, 92))}, ${block(60, int(105, 110))})`,
    () => block(int(180, 360, 30), 85, int(105, 115, 5)),
    () => block(int(240, 480, 60), int(85, 90)),
    () => [60, 120, 180, 120, 60].map(t => `${block(t, 110 - t / 12)}, ${block(60, 55)}`).join('\n'),
  ];
  const warm = Math.round(clamp(total * 0.15, 60, 600)), cool = Math.round(clamp(total * 0.1, 45, 480));
  let room = total - warm - cool, budget = Math.min(total * 0.45, 35 * 60); // s, in all and of efforts
  const chosen: string[] = [];
  const add = (text: string) => {
    const steps = parseWorkout(text), length = totalDuration(steps) + 30; // with the least rest after it
    const effort = totalDuration(steps.filter(s => Math.max(s.start, s.end) >= EASY));
    if (length > room || effort > budget) return false;
    chosen.push(text); room -= length; budget -= effort;
    return true;
  };
  for (let tries = 0, last = -1; tries < 40; tries++) {
    const kind = int(0, sets.length - 1);
    if (kind !== last && add(sets[kind]())) last = kind;
  }
  if (!chosen.length) add(`3x (${block(30, 110)}, ${block(30, 50)})`);

  const spare = Math.floor(room / chosen.length / 5) * 5, rest = 30 + spare;
  const lines = chosen.flatMap(text => [text, ...rest >= 240 ? [block(60, 55), block(rest - 60, int(65, 72))] : [block(rest, 60)]]);
  return { name, text: [block(warm, 50, 75), ...lines, block(cool + room - spare * chosen.length, 60, 45)].join('\n') + '\n' };
}
