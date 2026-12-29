// Real-world routes: GPX import, elevation profile, riding physics and virtual gears. No DOM or network.

export interface Point { lat: number; lon: number; ele: number | null }
/** Distance along the route in metres, then the place. */
export type TrackPoint = [d: number, lat: number, lon: number];
/** Elevation in metres, sampled every SPACING metres along the route. Routes saved by older versions have no path. */
export interface Route { ele: number[]; path?: TrackPoint[] }

export const SPACING = 20;
const G = 9.81, CRR = 0.004, DRAG = 0.196; // DRAG = ½ · air density · frontal drag area
export const WHEEL = 2.1; // metres per wheel turn
export const COG = 14;    // teeth on the Zwift Cog

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

export function parseGPX(xml: string): { name: string; points: Point[] } {
  xml = xml.replace(/<!--[\s\S]*?-->/g, '');
  const read = (tag: string) => [...xml.matchAll(new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g'))].flatMap(([, attrs, body = '']) => {
    const attr = (k: string) => parseFloat(new RegExp(`\\b${k}\\s*=\\s*["']([^"']+)`).exec(attrs)?.[1] ?? '');
    const lat = attr('lat'), lon = attr('lon'), ele = parseFloat(/<ele>\s*([^<]+)/.exec(body)?.[1] ?? '');
    return Number.isFinite(lat) && Number.isFinite(lon) ? [{ lat, lon, ele: Number.isFinite(ele) ? ele : null }] : [];
  });
  let points = read('trkpt');
  if (points.length < 2) points = read('rtept');
  if (points.length < 2) throw new Error('No track found in this .gpx file');
  const name = (/<name>([\s\S]*?)<\/name>/.exec(xml)?.[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/, '$1')
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e as string]!).trim();
  return { name, points };
}

export function distances(points: Point[]): number[] {
  const rad = Math.PI / 180;
  let total = 0;
  return points.map((p, i) => {
    if (i) {
      const q = points[i - 1];
      const a = Math.sin((p.lat - q.lat) * rad / 2) ** 2
        + Math.cos(p.lat * rad) * Math.cos(q.lat * rad) * Math.sin((p.lon - q.lon) * rad / 2) ** 2;
      total += 2 * 6371000 * Math.asin(Math.sqrt(a));
    }
    return total;
  });
}

function between(a: TrackPoint, b: TrackPoint, d: number): [lat: number, lon: number] {
  const f = b[0] > a[0] ? clamp((d - a[0]) / (b[0] - a[0]), 0, 1) : 0;
  return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}
/** The route's shape for the map, within 3 m but with far fewer points, since browsers store little. */
export function buildTrack(points: Point[], all = distances(points)): TrackPoint[] {
  const metres = 6371000 * Math.PI / 180, [start] = points;
  // Longitudes go on past 180° at the date line, so that the map draws no line around the world.
  const full = points.map((p, i): TrackPoint => [all[i], p.lat, start.lon + (p.lon - start.lon + 540) % 360 - 180]);
  // Douglas-Peucker, but comparing places at the same distance, so that the rider's position stays right too.
  const keep = new Set([0, full.length - 1]), parts = [[0, full.length - 1]];
  for (let part; (part = parts.pop());) {
    const [from, to] = part;
    let worst = 3, at = 0;
    for (let i = from + 1; i < to; i++) {
      const [d, lat, lon] = full[i], [a, b] = between(full[from], full[to], d);
      const off = Math.hypot(lat - a, (lon - b) * Math.cos(lat * Math.PI / 180)) * metres;
      if (off > worst) { worst = off; at = i; }
    }
    if (at) { keep.add(at); parts.push([from, at], [at, to]); }
  }
  return full.filter((_, i) => keep.has(i)).map(([d, lat, lon]) => [Math.round(d), +lat.toFixed(5), +lon.toFixed(5)]);
}
/** The part of the track up to the given distance, ending at the exact position there. */
export function trackUntil(track: TrackPoint[], d: number): [lat: number, lon: number][] {
  const next = track.findIndex(p => p[0] > d), i = next < 0 ? track.length - 1 : Math.max(1, next);
  return [...track.slice(0, i).map(([, lat, lon]): [number, number] => [lat, lon]), between(track[i - 1], track[i], d)];
}

/** Resamples to even spacing and smooths, since raw elevation steps would feel like walls. */
export function buildRoute(points: Point[]): Route {
  const all = distances(points);
  const known = points.flatMap((p, i) => p.ele === null ? [] : [{ d: all[i], ele: p.ele }]);
  const length = all.at(-1)!;
  if (known.length < 2) throw new Error('This route has no elevation data');
  if (length < 200) throw new Error('This route is shorter than 200 m');
  if (length > 400_000) throw new Error('This route is longer than 400 km');
  let ele: number[] = [], j = 0;
  for (let d = 0; d <= length; d += SPACING) {
    while (j < known.length - 2 && known[j + 1].d < d) j++;
    const a = known[j], b = known[j + 1];
    ele.push(a.ele + (b.ele - a.ele) * (b.d > a.d ? clamp((d - a.d) / (b.d - a.d), 0, 1) : 0));
  }
  for (let pass = 0; pass < 2; pass++) {
    ele = ele.map((_, i) => {
      const r = Math.min(3, i, ele.length - 1 - i); // symmetric window, so the ends stay in place
      let sum = 0;
      for (let k = i - r; k <= i + r; k++) sum += ele[k];
      return sum / (2 * r + 1);
    });
  }
  return { ele: ele.map(e => Math.round(e * 100) / 100), path: buildTrack(points, all) };
}

export const routeLength = (r: Route) => (r.ele.length - 1) * SPACING;
export function altitudeAt(r: Route, d: number): number {
  const x = clamp(d / SPACING, 0, r.ele.length - 1), i = Math.min(Math.floor(x), r.ele.length - 2);
  return r.ele[i] + (r.ele[i + 1] - r.ele[i]) * (x - i);
}
/** Slope as a fraction (0.08 = 8%), averaged over the given stretch. */
export function slopeAt(r: Route, d: number, stretch = 40): number {
  const a = clamp(d - stretch / 2, 0, routeLength(r) - stretch);
  return clamp((altitudeAt(r, a + stretch) - altitudeAt(r, a)) / stretch, -0.25, 0.25);
}
/** Metres of climbing, on the whole route or between two distances. */
export function ascent(r: Route, from = 0, to = routeLength(r)): number {
  const ele = [altitudeAt(r, from), ...r.ele.slice(Math.floor(from / SPACING) + 1, Math.ceil(to / SPACING)), altitudeAt(r, to)];
  let up = 0, low = ele[0], high = low; // a climb ends, and counts, once it drops 2 m; smaller wiggles are noise
  for (const e of ele) {
    if (e > high) high = e;
    else if (high - e >= 2) { if (high - low >= 2) up += high - low; low = high = e; }
    if (e < low) low = high = e;
  }
  return up + (high - low >= 2 ? high - low : 0);
}

/** Chainring-to-cog ratios, easiest first. */
export const GEARS = [0.75, 0.87, 0.99, 1.11, 1.23, 1.38, 1.53, 1.68, 1.86, 2.04, 2.22, 2.4,
  2.61, 2.82, 3.03, 3.24, 3.49, 3.74, 3.99, 4.24, 4.54, 4.84, 5.14, 5.49];

/** What the trainer is told about the bike, matching the physics below. */
export const TRAINER_CRR = CRR, TRAINER_DRAG = DRAG * 2;

/**
 * The slope to send so that the one real gear feels like the virtual one.
 *
 * With r = virtual / real ratio, one real wheel turn stands for r virtual ones, so the trainer
 * must resist with r times the road's force, evaluated at r times its own wheel speed.
 * The trainer adds rolling and air resistance for its own speed; the slope covers the rest.
 */
export function trainerSlope(slope: number, gear: number, realRatio: number, wheelSpeed: number, mass: number): number {
  const r = GEARS[gear] / realRatio;
  return r * slope + (r - 1) * CRR + (r ** 3 - 1) * DRAG * wheelSpeed ** 2 / (mass * G);
}

const STALL_SPEED = 1.5; // m/s; below this, the same power no longer pushes harder

export class RouteRide {
  distance: number;
  speed = 0; // m/s
  gear = 8;
  readonly route: Route;
  readonly length: number;
  readonly mass: number;
  constructor(route: Route, mass: number, startAt = 0) {
    this.route = route; this.mass = mass; this.length = routeLength(route);
    this.distance = clamp(startAt, 0, this.length - SPACING);
  }
  get finished() { return this.distance >= this.length; }
  get slope() { return slopeAt(this.route, this.distance); }
  get altitude() { return altitudeAt(this.route, this.distance); }
  shift(by: number) { this.gear = clamp(this.gear + by, 0, GEARS.length - 1); }
  advance(dt: number, power: number) {
    for (let left = dt; left > 0; left -= 0.25) {
      const h = Math.min(left, 0.25), angle = Math.atan(this.slope);
      const resist = this.mass * G * (Math.sin(angle) + CRR * Math.cos(angle)) + DRAG * this.speed ** 2;
      const push = power / Math.max(this.speed, STALL_SPEED);
      this.speed = clamp(this.speed + (push - resist) / this.mass * h, 0, 22); // brakes at ~80 km/h
      this.distance = Math.min(this.distance + this.speed * h, this.length);
    }
  }
}

const BANDS = [-0.04, -0.01, 0.02, 0.05, 0.08]; // slopes that separate steep descents from descents, flats and three kinds of climbs
const band = (slope: number) => BANDS.filter(b => slope >= b).length;
/**
 * The power to expect on a slope, from how this ride went on similar ones: most riders push uphill and ease off downhill.
 * Each kind of slope starts from the overall average and counts more the longer it was ridden. Expects one reading per second.
 */
export function powerBySlope(ridden: { slope: number; power: number }[]): (slope: number) => number {
  const TRUST = 60; // s on a kind of slope until it counts as much as the overall average
  const average = ridden.reduce((sum, r) => sum + r.power, 0) / (ridden.length || 1);
  const sums = Array(BANDS.length + 1).fill(average * TRUST), counts = Array(BANDS.length + 1).fill(TRUST);
  for (const { slope, power } of ridden) { sums[band(slope)] += power; counts[band(slope)]++; }
  return slope => sums[band(slope)] / counts[band(slope)];
}

/** Seconds to the finish at the given power for each slope, or null if that would take over a day. */
export function timeLeft(ride: RouteRide, power: (slope: number) => number): number | null {
  const rest = new RouteRide(ride.route, ride.mass);
  rest.distance = ride.distance; rest.speed = ride.speed;
  let seconds = 0;
  while (!rest.finished) {
    if (++seconds > 86400) return null;
    rest.advance(1, power(rest.slope));
  }
  return seconds;
}

/**
 * Seconds for a whole route at a steady power, or null if that would take over a day. Where the slope is too steep
 * for that power, it expects enough extra to keep rolling at about 6 km/h.
 */
export function rideTime(route: Route, mass: number, power: number): number | null {
  return timeLeft(new RouteRide(route, mass), slope => {
    const angle = Math.atan(slope);
    const resist = mass * G * (Math.sin(angle) + CRR * Math.cos(angle)) + DRAG * STALL_SPEED ** 2;
    return Math.max(power, resist * STALL_SPEED * 1.1); // 10% spare, to get going again
  });
}
