import type { Sample } from './core.ts';

export type Kind = 'workout' | 'route';
export interface Summary {
  id: string; kind: Kind; name: string; start: string; ftp: number;
  seconds: number; power: number; maxPower: number; work: number; // W, W, kJ
  cadence: number | null; heart: number | null; maxHeart: number | null;
  distance?: number; climbed?: number; // m
  session?: string; test?: true; // the part of the training plan it was ridden for, and whether it was an FTP test
  intervals?: string | true; // set once uploaded to Intervals.icu; its ID there when known
}
export interface RideFile extends Summary { samples: Sample[] }

/** Estimated energy burned by riding, in kcal, without what the body uses at rest: roughly 24% of it reaches the pedals. */
export const burned = (kJ: number) => Math.round(kJ / 4.184 / .24);

/** Averages over a ride. Coasting and missing readings do not count towards cadence and heart rate. */
export const averages = (samples: Sample[]) => ({
  power: mean(samples.map(s => s.power)), cadence: mean(samples.flatMap(s => s.cadence || [])), heart: mean(samples.flatMap(s => s.heart || [])),
});
const mean = (v: number[]) => v.length ? Math.round(v.reduce((a, b) => a + b) / v.length) : null;
const max = (v: number[]) => v.length ? v.reduce((a, b) => Math.max(a, b)) : null;

/** Expects at least one sample, and one per second of riding. */
export function rideFile(name: string, ftp: number, samples: Sample[], extra: Pick<Summary, 'session' | 'test'> = {}): RideFile {
  const d = new Date(samples[0].t), pad = (n: number) => String(n).padStart(2, '0');
  const power = samples.map(s => s.power), heart = samples.flatMap(s => s.heart || []);
  const average = averages(samples), route = samples[0].distance !== undefined;
  return {
    id: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`,
    kind: route ? 'route' : 'workout', name, start: d.toISOString(), ftp,
    seconds: samples.length, power: average.power!, maxPower: max(power)!, work: Math.round(power.reduce((a, b) => a + b) / 1000),
    cadence: average.cadence, heart: average.heart, maxHeart: max(heart),
    ...(route && {
      distance: Math.round(samples.at(-1)!.distance!),
      climbed: Math.round(samples.reduce((sum, s, i) => sum + (i ? Math.max(0, s.altitude! - samples[i - 1].altitude!) : 0), 0)),
    }),
    ...extra, samples,
  };
}

/** Rides live in files behind the local server. The browser keeps a copy until the server has it. */
export class History {
  #url: string; #prefix: string;
  constructor(simulated: boolean) {
    this.#url = simulated ? '/api/simulated-rides' : '/api/rides';
    this.#prefix = simulated ? 'unsavedSimulated:' : 'unsaved:';
  }
  /** Keeps a ride in the browser, also while it is still going on. */
  keep(ride: RideFile): boolean {
    try { localStorage.setItem(this.#prefix + ride.id, JSON.stringify(ride)); return true; } catch { return false; }
  }
  #kept(id: string): RideFile | null {
    try { return JSON.parse(localStorage.getItem(this.#prefix + id)!); } catch { return null; }
  }
  #keptIds() { return Object.keys(localStorage).filter(k => k.startsWith(this.#prefix)).map(k => k.slice(this.#prefix.length)); }

  async #fetch(path = '', init?: RequestInit) {
    const r = await fetch(this.#url + path, init);
    if (!r.ok || !r.headers.get('content-type')?.includes('json')) throw new Error('The ride files could not be reached. Is the server running?');
    return r;
  }
  async save(ride: RideFile) {
    await this.#fetch(`/${ride.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ride) });
    localStorage.removeItem(this.#prefix + ride.id);
  }
  /** Writes rides left over from a crash or a stopped server. */
  async flush() {
    for (const id of this.#keptIds()) {
      const ride = this.#kept(id);
      if (ride) await this.save(ride);
    }
  }
  /** Newest first. */
  async list(): Promise<{ rides: Summary[]; error: string }> {
    const rides = new Map<string, Summary>();
    let error = '';
    try { for (const r of await (await this.#fetch()).json() as Summary[]) rides.set(r.id, r); }
    catch (e) { error = e instanceof TypeError ? 'The ride files could not be reached. Is the server running?' : (e as Error).message; }
    for (const id of this.#keptIds()) { const r = this.#kept(id); if (r) rides.set(id, r); }
    return { rides: [...rides.values()].sort((a, b) => b.id.localeCompare(a.id)), error };
  }
  async get(id: string): Promise<RideFile> { return this.#kept(id) ?? await (await this.#fetch(`/${id}`)).json(); }
  async delete(id: string) {
    await this.#fetch(`/${id}`, { method: 'DELETE' });
    localStorage.removeItem(this.#prefix + id);
  }
}

// ---------- Intervals.icu ----------
export interface Account { connected: boolean; name?: string; since?: string; auto?: boolean }

export async function ask<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, init); } catch { throw new Error('Is the server running?'); }
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(answer.error ?? 'Something went wrong.');
  return answer;
}
export const intervals = {
  status: () => ask<Account>('intervals'),
  connect: (key: string) => ask<Account>('intervals', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) }),
  setAuto: (auto: boolean) => ask<Account>('intervals', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ auto }) }),
  disconnect: () => ask<Account>('intervals', { method: 'DELETE' }),
  upload: async (id: string) => (await ask<{ intervals: string | true }>(`intervals/${id}`, { method: 'POST' })).intervals,
};
const SHORT = 120; // s; quick tests are not worth sending by themselves

/** Whether to upload a ride without being asked: only if that is on, those since it was turned on, and not yet there. */
export const isDue = (r: Summary, account: Account) =>
  account.connected && !!account.auto && !r.intervals && r.seconds >= SHORT && r.start >= account.since!;
