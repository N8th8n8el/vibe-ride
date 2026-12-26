import type { Sample } from './core.ts';

// Base types: [code, size, "no value"]
const ENUM = [0x00, 1, 0xff], U8 = [0x02, 1, 0xff], U16 = [0x84, 2, 0xffff], U32 = [0x86, 4, 0xffffffff], U32Z = [0x8c, 4, 0];
type Field = [id: number, type: number[], value: number | null];

const START = 0, STOP = 1, STOP_ALL = 4, CYCLING = 2, INDOOR = 6, VIRTUAL = 58;
const PAUSE = 3; // a gap of this many seconds between samples was a pause

function crc(bytes: ArrayLike<number>): number {
  let c = 0;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? c >> 1 ^ 0xa001 : c >> 1;
  }
  return c;
}

/** A Garmin FIT activity. Expects about one sample per second of riding; t is in epoch ms. */
export function exportFIT(samples: Sample[]): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  const put = (v: number, size: number) => { for (let i = 0; i < size; i++) out.push(Math.floor(v / 2 ** (8 * i)) & 0xff); };
  const defined = new Map<number, string>();
  /** Writes a message, preceded by its definition when that changed. `local` is its slot, 0-15. */
  const message = (local: number, global: number, fields: Field[]) => {
    const layout = fields.map(([id, [code, size]]) => [id, size, code]);
    if (defined.get(local) !== String(layout)) {
      defined.set(local, String(layout));
      out.push(0x40 | local, 0, 0); put(global, 2); out.push(fields.length, ...layout.flat());
    }
    out.push(local);
    for (const [, [, size, none], v] of fields) put(v === null ? none : Math.min(Math.max(Math.round(v), 0), 2 ** (8 * size) - 2), size);
  };
  const stamp = (t: number) => Math.floor(t / 1000) - 631065600; // FIT counts from 1989-12-31 UTC
  const event = (at: number, type: number) => message(1, 21, [[253, U32, at], [0, ENUM, 0], [1, ENUM, type]]);

  const start = stamp(samples[0].t), end = stamp(samples.at(-1)!.t);
  const hasHeart = samples.some(s => s.heart);
  const isRoute = samples[0].distance !== undefined;
  message(0, 0, [[0, ENUM, 4], [1, U16, 255], [2, U16, 0], [3, U32Z, start], [4, U32, start]]);
  event(start, START);

  let paused = 0, climbed = 0, previous: Sample | undefined;
  for (const s of samples) {
    const at = stamp(s.t);
    let speed = 0;
    if (previous) {
      const before = stamp(previous.t), gap = at - before;
      if (gap <= 0) continue; // two samples within one clock second
      if (gap >= PAUSE) { paused += gap; event(before, STOP); event(at, START); }
      else speed = ((s.distance ?? 0) - (previous.distance ?? 0)) / ((s.t - previous.t) / 1000);
      climbed += Math.max(0, (s.altitude ?? 0) - (previous.altitude ?? 0));
    }
    previous = s;
    message(2, 20, [[253, U32, at], [7, U16, s.power], [4, U8, s.cadence],
      ...(hasHeart ? [[3, U8, s.heart || null]] as Field[] : []),
      ...(isRoute ? [[2, U16, (s.altitude! + 500) * 5], [5, U32, s.distance! * 100], [6, U16, speed * 1000]] as Field[] : [])]);
  }
  event(end, STOP_ALL);

  const mean = (v: number[]) => v.length ? v.reduce((a, b) => a + b) / v.length : null;
  const max = (v: number[]) => v.length ? v.reduce((a, b) => Math.max(a, b)) : null;
  const power = samples.map(s => s.power), cadence = samples.flatMap(s => s.cadence || []); // coasting is not averaged
  const heart = samples.flatMap(s => s.heart || []);
  const elapsed = (end - start) * 1000, timer = elapsed - paused * 1000;
  const work = mean(power)! * timer / 1000; // J; at typical efficiency, kJ of work is close to kcal burned
  const totals: Field[] = [[253, U32, end], [254, U16, 0], [2, U32, start], [7, U32, elapsed], [8, U32, timer],
    [9, U32, isRoute ? samples.at(-1)!.distance! * 100 : null], [11, U16, work / 1000]];
  const effort = (id: number): Field[] => [[id - 2, U8, mean(heart)], [id - 1, U8, max(heart)], [id, U8, mean(cadence)], [id + 1, U8, max(cadence)], [id + 2, U16, mean(power)],
    [id + 3, U16, max(power)], [id + 4, U16, isRoute ? climbed : null]];
  const sub = isRoute ? VIRTUAL : INDOOR;
  message(3, 19, [...totals, [0, ENUM, 9], [1, ENUM, STOP], ...effort(17), [25, ENUM, CYCLING], [39, ENUM, sub]]);
  message(4, 18, [...totals, [0, ENUM, 8], [1, ENUM, STOP], ...effort(18), [5, ENUM, CYCLING], [6, ENUM, sub],
    [25, U16, 0], [26, U16, 1], [48, U32, work]]);
  message(5, 34, [[253, U32, end], [0, U32, timer], [1, U16, 1], [2, ENUM, 0], [3, ENUM, 26], [4, ENUM, STOP],
    [5, U32, end - new Date(samples.at(-1)!.t).getTimezoneOffset() * 60]]);

  const data = out.splice(0);
  out.push(14, 0x10); put(2140, 2); put(data.length, 4); out.push(0x2e, 0x46, 0x49, 0x54); // ".FIT"
  put(crc(out), 2);
  const file = new Uint8Array(out.length + data.length + 2);
  file.set(out); file.set(data, out.length);
  const sum = crc(file.subarray(0, -2));
  file.set([sum & 0xff, sum >> 8], file.length - 2);
  return file;
}
