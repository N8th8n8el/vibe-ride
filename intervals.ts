import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { exportFIT } from './src/fit.ts';
import type { RideFile } from './src/history.ts';

interface Account { key: string; name: string; since: string }

/** An error whose message is meant for the rider. */
export class IntervalsError extends Error {}

/** Uploads rides to Intervals.icu. The key stays outside the project, so it is neither served nor committed. */
export class Intervals {
  #file: string; #url: string;
  constructor(file = join(homedir(), '.config/erg-trainer/intervals.json'), url = 'https://intervals.icu') {
    this.#file = file; this.#url = url;
  }
  async #account(): Promise<Account | null> { try { return JSON.parse(await readFile(this.#file, 'utf8')); } catch { return null; } }

  /** Everything but the key. */
  async status() {
    const a = await this.#account();
    return a ? { connected: true, name: a.name, since: a.since } : { connected: false };
  }

  async #request(key: string, path: string, init: RequestInit = {}) {
    let r: Response;
    try {
      r = await fetch(`${this.#url}/api/v1/athlete/0${path}`, { ...init, // 0 is whoever the key belongs to
        headers: { Authorization: `Basic ${Buffer.from(`API_KEY:${key}`).toString('base64')}` }, signal: AbortSignal.timeout(30_000) });
    } catch { throw new IntervalsError('Intervals.icu could not be reached. Check the internet connection.'); }
    if (r.status === 401 || r.status === 403) throw new IntervalsError('Intervals.icu did not accept the API key.');
    if (r.status === 429) throw new IntervalsError('Intervals.icu is busy. Try again in a few minutes.');
    if (!r.ok) throw new IntervalsError(`Intervals.icu reported an error (${r.status}).`);
    try { return await r.json(); } catch { throw new IntervalsError('Intervals.icu sent an unexpected answer.'); }
  }

  async connect(key: string) {
    const athlete = await this.#request(key, '');
    const account: Account = { key, name: String(athlete.name ?? athlete.id ?? 'your account'), since: new Date().toISOString() };
    await mkdir(dirname(this.#file), { recursive: true });
    await writeFile(this.#file, JSON.stringify(account), { mode: 0o600 });
    await chmod(this.#file, 0o600); // the mode above only applies to new files
    return this.status();
  }
  async disconnect() { await rm(this.#file, { force: true }); return this.status(); }

  /** Returns the activity's ID there, or true when Intervals.icu had the file already and names none. */
  async upload(ride: RideFile): Promise<string | true> {
    const account = await this.#account();
    if (!account) throw new IntervalsError('Connect Intervals.icu first.');
    const body = new FormData();
    body.append('file', new Blob([exportFIT(ride.samples)]), `ride-${ride.id}.fit`);
    const query = new URLSearchParams({ name: ride.name, device_name: 'Vibe Ride', external_id: `erg-trainer-${ride.id}` });
    const answer = await this.#request(account.key, `/activities?${query}`, { method: 'POST', body });
    return answer.activities?.[0]?.id ?? answer.id ?? true;
  }
}
