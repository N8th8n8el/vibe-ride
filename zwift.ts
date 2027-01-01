import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import { allowed, read } from './rides-api.ts';

interface Tokens { access: string; expires: number; refresh: string; until: number | null } // ms; until is null if Zwift names no end

/** An error whose message is meant for the rider. */
export class ZwiftError extends Error {}
const LOGIN_AGAIN = 'The Zwift login is no longer valid. Log in again.';

/**
 * Gets the signature that unlocks a Zwift Click v2, as the Zwift app does. The interface is not an official one; it is
 * known from the open-source project zwiftboard. The password is only passed on. The tokens stay outside the project.
 */
export class Zwift {
  #file: string; #login: string; #unlock: string;
  #queue: Promise<unknown> = Promise.resolve(); // one at a time, as each refresh may replace the token
  constructor(file = join(homedir(), '.config/vibe-ride/zwift.json'), login = 'https://secure.zwift.com', api = 'https://us-or-rly101.zwift.com') {
    this.#file = file;
    this.#login = `${login}/auth/realms/zwift/protocol/openid-connect`;
    this.#unlock = `${api}/api/d-lock-service/device/authenticate`;
  }
  async #tokens(): Promise<Tokens | null> { try { return JSON.parse(await readFile(this.#file, 'utf8')); } catch { return null; } }
  #next<T>(job: () => Promise<T>): Promise<T> {
    const p = this.#queue.then(job);
    this.#queue = p.catch(() => {});
    return p;
  }

  /** Everything but the tokens. */
  async status() {
    const t = await this.#tokens();
    return t && (t.until === null || t.until > Date.now()) ? { connected: true, until: t.until } : { connected: false };
  }

  async #post(url: string, body: BodyInit, headers: Record<string, string> = {}) {
    try { return await fetch(url, { method: 'POST', body, headers, signal: AbortSignal.timeout(10_000) }); }
    catch { throw new ZwiftError('Zwift could not be reached. Check the internet connection.'); }
  }
  async #grant(form: Record<string, string>, refused: string, old = ''): Promise<Tokens> {
    const r = await this.#post(`${this.#login}/token`, new URLSearchParams({ client_id: 'Zwift Game Client', ...form }));
    const t = await r.json().catch(() => ({}));
    if (['invalid_grant', 'invalid_client', 'unauthorized_client'].includes(t.error)) {
      if (old) await rm(this.#file, { force: true });
      throw new ZwiftError(refused);
    }
    if (!r.ok || typeof t.access_token !== 'string') throw new ZwiftError(`Zwift's login reported an error (${r.status}).`);
    const now = Date.now(), tokens: Tokens = {
      access: t.access_token, expires: now + (t.expires_in ?? 0) * 1000,
      refresh: t.refresh_token ?? old, until: t.refresh_expires_in > 0 ? now + t.refresh_expires_in * 1000 : null,
    };
    await mkdir(dirname(this.#file), { recursive: true });
    await writeFile(this.#file, JSON.stringify(tokens), { mode: 0o600 });
    await chmod(this.#file, 0o600); // the mode above only applies to new files
    return tokens;
  }
  #refresh(t: Tokens) { return this.#grant({ grant_type: 'refresh_token', refresh_token: t.refresh }, LOGIN_AGAIN, t.refresh); }

  connect(username: string, password: string) {
    return this.#next(async () => {
      await this.#grant({ grant_type: 'password', username, password }, 'Zwift did not accept this email and password.');
      return this.status();
    });
  }
  disconnect() {
    return this.#next(async () => {
      const t = await this.#tokens();
      await rm(this.#file, { force: true });
      if (t) await this.#post(`${this.#login}/logout`, new URLSearchParams({ client_id: 'Zwift Game Client', refresh_token: t.refresh })).catch(() => {});
      return this.status();
    });
  }

  /** Returns Zwift's answer to what a locked controller sent. */
  unlock(challenge: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
    return this.#next(async () => {
      let t = await this.#tokens();
      if (!t) throw new ZwiftError('Log in to Zwift first.');
      const ask = () => this.#post(this.#unlock, challenge,
        { Authorization: `Bearer ${t!.access}`, 'Content-Type': 'application/x-protobuf-lite', Accept: 'application/x-protobuf-lite' });
      const fresh = t.expires < Date.now() + 60_000;
      if (fresh) t = await this.#refresh(t);
      let r = await ask();
      if (r.status === 401 && !fresh) { t = await this.#refresh(t); r = await ask(); }
      if (!r.ok) throw new ZwiftError(`Zwift did not unlock the controller (${r.status}).`);
      const answer = new Uint8Array(await r.arrayBuffer());
      if (!answer.length) throw new ZwiftError('Zwift sent an empty answer.');
      return answer;
    });
  }
}

export function zwiftHandler(zwift = new Zwift()) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = /^\/api\/zwift(\/unlock)?$/.exec(req.url ?? '');
    if (!match) return next();
    const reply = (status: number, body: unknown = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    if (!allowed(req.headers.host, req.headers.origin)) return reply(403);
    try {
      if (match[1]) {
        if (req.method !== 'POST') return reply(405);
        const { challenge } = JSON.parse(await read(req));
        if (typeof challenge !== 'string' || !/^([\da-f]{2}){1,512}$/.test(challenge)) return reply(400);
        return reply(200, { answer: Buffer.from(await zwift.unlock(Uint8Array.from(Buffer.from(challenge, 'hex')))).toString('hex') });
      }
      if (req.method === 'GET') return reply(200, await zwift.status());
      if (req.method === 'DELETE') return reply(200, await zwift.disconnect());
      if (req.method !== 'PUT') return reply(405);
      const { email, password } = JSON.parse(await read(req));
      if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) throw new ZwiftError('Enter your email and password.');
      return reply(200, await zwift.connect(email, password));
    } catch (e) {
      if (e instanceof SyntaxError) return reply(400);
      reply(e instanceof ZwiftError ? 502 : 500, { error: e instanceof ZwiftError ? e.message : 'Something went wrong.' });
    }
  };
}

export const zwiftAPI = (): Plugin => ({
  name: 'zwift',
  configureServer(server) { server.middlewares.use(zwiftHandler()); },
  configurePreviewServer(server) { server.middlewares.use(zwiftHandler()); },
});
