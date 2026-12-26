// Real-world routes: GPX import, elevation profile, riding physics and virtual gears. No DOM or network.

export interface Point { lat: number; lon: number; ele: number | null }
/** Elevation in metres, sampled every SPACING metres along the route. */
export interface Route { ele: number[] }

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
  return { ele: ele.map(e => Math.round(e * 100) / 100) };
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
export function ascent(r: Route): number {
  let up = 0, low = r.ele[0], high = low; // a climb ends, and counts, once it drops 2 m; smaller wiggles are noise
  for (const e of r.ele) {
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
      const push = power / Math.max(this.speed, 1.5);
      this.speed = clamp(this.speed + (push - resist) / this.mass * h, 0, 22); // brakes at ~80 km/h
      this.distance = Math.min(this.distance + this.speed * h, this.length);
    }
  }
}
