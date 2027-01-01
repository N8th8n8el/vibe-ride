// Workout format, ride engine, Bluetooth packet formats and export. No DOM, so it all runs in tests.

export interface Step { duration: number; start: number; end: number; unit: '%' | 'w' }
export interface Sample { t: number; power: number; cadence: number | null; heart?: number | null; target?: number; altitude?: number; distance?: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

// ---------- Workout text ----------
// 10m 50-75%              ramp
// 5x (3m 110%, 2m 55%)    repeats
// 1m30s 220w              absolute watts
// # comment

export class ParseError extends Error {
  line: number;
  constructor(line: number, message: string) { super(`Line ${line}: ${message}`); this.line = line; }
}

export function parseDuration(s: string): number | null {
  let m = /^(\d{1,4}):([0-5]\d)$/.exec(s);
  if (m) return +m[1] * 60 + +m[2];
  m = /^(?:(\d{1,2})h)?(?:(\d{1,4})m)?(?:(\d{1,5})s)?$/.exec(s);
  return s && m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : null;
}

/** In the returned steps, start and end differ for a ramp. */
export function parseWorkout(text: string): Step[] {
  const steps: Step[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const fail = (message: string): never => { throw new ParseError(i + 1, message); };
    let line = raw.split('#')[0].trim().toLowerCase();
    if (!line) return;
    let count = 1;
    const repeat = /^(\d+)\s*x\s*/.exec(line);
    if (repeat) {
      count = +repeat[1];
      if (count < 1 || count > 100) fail('repeats must be 1 to 100');
      line = line.slice(repeat[0].length);
      if (line.startsWith('(') && line.endsWith(')')) line = line.slice(1, -1);
    }
    const block = line.split(',').map((part): Step => {
      const s = part.trim();
      const m = /^(\S+)\s+(\d+(?:\.\d+)?)\s*(?:-\s*(\d+(?:\.\d+)?)\s*)?(%|w)$/.exec(s);
      if (!m) return fail(`“${s}” should look like 5m 90%, 10m 50-75% or 3m 220w`);
      const duration = parseDuration(m[1]);
      if (!duration || duration > 86400) return fail(`“${m[1]}” is not a duration (try 30s, 5m, 1m30s or 1:30)`);
      const start = +m[2], end = m[3] === undefined ? start : +m[3], unit = m[4] as Step['unit'];
      if (Math.max(start, end) > (unit === '%' ? 300 : 2000)) fail(`“${s}” is above ${unit === '%' ? '300%' : '2000 W'}`);
      return { duration, start, end, unit };
    });
    for (let n = 0; n < count; n++) steps.push(...block);
  });
  return steps;
}

export function formatStep({ duration, start, end, unit }: Step): string {
  const t = Math.round(duration), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60;
  const time = (h ? `${h}h` : '') + (m ? `${m}m` : '') + (s ? `${s}s` : '');
  const a = Math.round(start), b = Math.round(end);
  return `${time} ${a === b ? a : `${a}-${b}`}${unit}`;
}

export const totalDuration = (steps: Step[]) => steps.reduce((sum, s) => sum + s.duration, 0);

export function stepWatts(step: Step, offset: number, ftp: number): number {
  const v = step.start + (step.end - step.start) * clamp(offset / step.duration, 0, 1);
  return step.unit === '%' ? v / 100 * ftp : v;
}

// ---------- Zwift import ----------

export function convertZWO(xml: string): { name: string; text: string } {
  xml = xml.replace(/<!--[\s\S]*?-->/g, '');
  const body = /<workout>([\s\S]*)<\/workout>/.exec(xml);
  if (!body) throw new Error('Not a readable .zwo file');
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const name = (/<name>([\s\S]*?)<\/name>/.exec(xml)?.[1] ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => entities[e]).trim();

  const lines: string[] = [];
  for (const [, tag, attrs] of body[1].matchAll(/<([A-Za-z]\w*)((?:\s+[\w:]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g)) {
    if (/^text/i.test(tag)) continue; // on-screen messages
    const a: Record<string, number> = Object.fromEntries([...attrs.matchAll(/([\w:]+)\s*=\s*["']([^"']*)["']/g)].map(m => [m[1], parseFloat(m[2])]));
    const pick = (...keys: string[]) => keys.map(k => a[k]).find(Number.isFinite) ?? NaN; // NaN marks a missing value
    const block = (duration: number, from: number, to = from) => formatStep({
      duration: clamp(duration, 1, 86400), start: from * 100, end: to * 100, unit: '%' });
    const low = pick('PowerLow', 'Power'), high = pick('PowerHigh', 'Power');
    let line: string | undefined;
    if (tag === 'SteadyState') line = block(a.Duration, pick('Power', 'PowerLow'));
    else if (tag === 'Warmup' || tag === 'Ramp') line = block(a.Duration, low, high);
    // Files disagree on which attribute holds the start; a cooldown always descends.
    else if (tag === 'Cooldown') line = block(a.Duration, Math.max(low, high), Math.min(low, high));
    else if (tag === 'IntervalsT') line = `${clamp(Math.round(a.Repeat), 1, 100)}x (${block(a.OnDuration, pick('OnPower', 'PowerOnHigh'))}, ${block(a.OffDuration, pick('OffPower', 'PowerOffHigh'))})`;
    else if (tag === 'FreeRide') line = `${block(a.Duration, 0.55)}  # was free ride`;
    lines.push(line && !/NaN|undefined/.test(line) ? line : `# skipped unsupported block: ${tag}`);
  }
  return { name, text: lines.join('\n') + '\n' };
}

// ---------- Ride engine ----------

/** Position within a workout. The caller supplies the passage of time. */
export class Engine {
  elapsed = 0;
  #bias = 1;
  readonly steps: Step[];
  readonly ftp: number;
  readonly duration: number;
  constructor(steps: Step[], ftp: number) { this.steps = steps; this.ftp = ftp; this.duration = totalDuration(steps); }
  /** Scales every target; 1 = as written. */
  get bias() { return this.#bias; }
  set bias(v) { this.#bias = clamp(Math.round(v * 100) / 100, 0.5, 1.5); }
  get finished() { return this.elapsed >= this.duration; }
  get position() {
    let start = 0;
    for (let index = 0; index < this.steps.length; index++) {
      const step = this.steps[index];
      if (this.elapsed < start + step.duration) {
        const offset = this.elapsed - start;
        return { index, step, offset, remaining: step.duration - offset };
      }
      start += step.duration;
    }
    return null;
  }
  get target() {
    const p = this.position;
    return p && stepWatts(p.step, p.offset, this.ftp) * this.bias;
  }
  advance(dt: number) { this.elapsed = Math.min(this.elapsed + Math.max(dt, 0), this.duration); }
  skip() { this.advance(this.position?.remaining ?? 0); }
  /** Goes to the last block, such as the cool-down. */
  skipToLast() { this.advance(this.duration - (this.steps.at(-1)?.duration ?? 0) - this.elapsed); }
  /** Restarts the current block, or goes to the previous one when just begun. */
  back() {
    const p = this.position;
    if (!p) return;
    this.elapsed -= p.offset;
    if (p.offset < 3 && p.index > 0) this.elapsed -= this.steps[p.index - 1].duration;
    this.elapsed = Math.max(0, this.elapsed);
  }
}

/**
 * Learns how far the trainer's meter reads from the power sensor and corrects the command.
 * Comparing the two meters, rather than sensor with target, keeps the rider's own
 * lag and surges out of the correction, so it cannot chase them.
 */
export class PowerMatch {
  offset = 0; // sensor - trainer, smoothed over ~20 s
  update(sensor: number, trainer: number, dt: number) {
    if (!(sensor > 40 && trainer > 40)) return;
    this.offset += (clamp(sensor - trainer, -60, 60) - this.offset) * Math.min(dt / 20, 1);
  }
  command(target: number): number {
    const limit = target * 0.12;
    return target - clamp(this.offset, -limit, limit);
  }
}

// ---------- Bluetooth packets (DataView in, values out) ----------

const u16 = (d: DataView, i: number) => i + 2 <= d.byteLength ? d.getUint16(i, true) : null;
const s16 = (d: DataView, i: number) => i + 2 <= d.byteLength ? d.getInt16(i, true) : null;

export const REQUEST_CONTROL = Uint8Array.of(0x00);
export const START = Uint8Array.of(0x07);
export function targetPower(watts: number): Uint8Array<ArrayBuffer> {
  const v = clamp(Math.round(watts), 0, 2500);
  return Uint8Array.of(0x05, v & 0xff, v >> 8);
}

/** Slope mode. Slope and rolling resistance are fractions, drag is in kg/m. */
export function simulateSlope(slope: number, crr: number, drag: number): Uint8Array<ArrayBuffer> {
  const d = new DataView(new ArrayBuffer(7));
  d.setUint8(0, 0x11);
  d.setInt16(1, 0, true); // wind speed
  d.setInt16(3, Math.round(clamp(slope, -1, 1) * 10_000), true);
  d.setUint8(5, clamp(Math.round(crr * 10_000), 0, 255));
  d.setUint8(6, clamp(Math.round(drag * 100), 0, 255));
  return new Uint8Array(d.buffer);
}

/**
 * Zwift Click buttons, from community reverse engineering. Returns null for other messages.
 * v2 (0x23) sends a bitmap and v1 (0x37) one field per button; in both, 0 means pressed.
 */
export function parseClick(d: DataView): { up: boolean; down: boolean } | null {
  const type = d.byteLength ? d.getUint8(0) : 0;
  if (type !== 0x23 && type !== 0x37) return null;
  const fields: Record<number, number> = {};
  for (let i = 1; i + 1 < d.byteLength;) {
    const tag = d.getUint8(i++);
    if (tag & 7) break; // only plain numbers are expected
    let value = 0, scale = 1, byte;
    do { byte = d.getUint8(i++); value += (byte & 0x7f) * scale; scale *= 128; } while (byte & 0x80 && i < d.byteLength);
    fields[tag >> 3] = value;
  }
  if (type === 0x37) return { up: fields[1] === 0, down: fields[2] === 0 };
  if (fields[1] === undefined) return null;
  const pressed = (bit: number) => Math.floor(fields[1] / bit) % 2 === 0;
  // Each controller also works alone: the right one has + and B, the left one − and the arrows up and down.
  return { up: pressed(0x1000) || pressed(0x2), down: pressed(0x100) || pressed(0x20) || pressed(0x8) };
}

/** Fitness Machine "Indoor Bike Data". */
export function parseBikeData(d: DataView): { power: number | null; cadence: number | null; speed: number | null } {
  const flags = u16(d, 0);
  let i = 2, cadence: number | null = null, power: number | null = null, speed: number | null = null;
  if (flags === null) return { power, cadence, speed };
  if (!(flags & 1)) {                 // speed is present when bit 0 is CLEAR
    const v = u16(d, i); speed = v === null ? null : v / 360; i += 2; // 0.01 km/h to m/s
  }
  if (flags & 1 << 1) i += 2;         // average speed
  if (flags & 1 << 2) { const c = u16(d, i); cadence = c === null ? null : c / 2; i += 2; }
  if (flags & 1 << 3) i += 2;         // average cadence
  if (flags & 1 << 4) i += 3;         // distance
  if (flags & 1 << 5) i += 2;         // resistance
  if (flags & 1 << 6) power = s16(d, i);
  return { power, cadence, speed };
}

/** Cycling Power "Measurement". */
export function parsePower(d: DataView) {
  const flags = u16(d, 0), power = s16(d, 2);
  if (flags === null || power === null) return null;
  let i = 4;
  if (flags & 1) i += 1;              // pedal balance
  if (flags & 1 << 2) i += 2;         // accumulated torque
  if (flags & 1 << 4) i += 6;         // wheel revolutions
  const crank = flags & 1 << 5;
  return { power, revs: crank ? u16(d, i) : null, time: crank ? u16(d, i + 2) : null };
}

/** Heart Rate "Measurement", in bpm. Sensors send 0 while they have no reading. */
export function parseHeartRate(d: DataView): number | null {
  if (d.byteLength < 2) return null;
  return (d.getUint8(0) & 1 ? u16(d, 1) : d.getUint8(1)) || null;
}

/** Cadence from cumulative crank counters. Both wrap at 16 bits; time is in 1/1024 s. */
export class CadenceCounter {
  #last: { revs: number; time: number } | null = null; #changed = 0; #rpm = 0;
  update(revs: number, time: number, now: number): number {
    const last = this.#last;
    this.#last = { revs, time };
    if (!last) { this.#changed = now; return 0; }
    const dRevs = (revs - last.revs) & 0xffff, dTime = (time - last.time) & 0xffff;
    if (dRevs && dTime) {
      const rpm = dRevs * 1024 * 60 / dTime;
      if (rpm < 250) this.#rpm = rpm;
      this.#changed = now;
    } else if (now - this.#changed > 2500) this.#rpm = 0;
    return this.#rpm;
  }
}

// ---------- Export ----------

/** Expects one sample per second of riding; t is in epoch ms. */
export function exportTCX(samples: Sample[]): string {
  const iso = (t: number) => new Date(t).toISOString();
  const start = iso(samples[0].t);
  // At typical cycling efficiency, kJ of work is close to kcal burned.
  const calories = Math.round(samples.reduce((sum, s) => sum + s.power, 0) / 1000);
  const points = samples.map(s => `<Trackpoint><Time>${iso(s.t)}</Time>${
    s.altitude === undefined ? '' : `<AltitudeMeters>${s.altitude.toFixed(1)}</AltitudeMeters>`}${
    s.distance === undefined ? '' : `<DistanceMeters>${s.distance.toFixed(1)}</DistanceMeters>`}${
    s.heart ? `<HeartRateBpm><Value>${s.heart}</Value></HeartRateBpm>` : ''}${
    s.cadence === null ? '' : `<Cadence>${clamp(Math.round(s.cadence), 0, 254)}</Cadence>`
  }<Extensions><TPX xmlns="http://www.garmin.com/xmlschemas/ActivityExtension/v2"><Watts>${Math.max(0, Math.round(s.power))}</Watts></TPX></Extensions></Trackpoint>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
<Activities><Activity Sport="Biking"><Id>${start}</Id>
<Lap StartTime="${start}"><TotalTimeSeconds>${samples.length}</TotalTimeSeconds><DistanceMeters>${(samples.at(-1)!.distance ?? 0).toFixed(1)}</DistanceMeters><Calories>${calories}</Calories><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod>
<Track>
${points.join('\n')}
</Track></Lap></Activity></Activities></TrainingCenterDatabase>
`;
}
