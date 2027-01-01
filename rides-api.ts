import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { Intervals, IntervalsError } from './intervals.ts';

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);
const MAX_BYTES = 50e6;
class TooLarge extends Error {}

/** Other websites can reach a local server too, so only this app's own pages are let in. */
export function allowed(host = '', origin?: string): boolean {
  return LOCAL.has(host.replace(/:\d+$/, '')) && (origin === undefined || origin === `http://${host}`);
}

export async function read(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) { chunks.push(chunk); if ((size += chunk.length) > MAX_BYTES) throw new TooLarge(); }
  return Buffer.concat(chunks).toString();
}
export async function write(path: string, text: string) {
  await writeFile(`${path}.tmp`, text); // a crash halfway must not damage an earlier version
  await rename(`${path}.tmp`, path);
}

/** Keeps each ride as <folder>/<id>.json, and simulated ones in <folder>/simulated. */
export function ridesHandler(folder: string, intervals = new Intervals()) {
  const uploads = new Map<string, Promise<string | true>>(); // so two tabs never upload the same ride at once
  const summaries = new Map<string, { changed: number; summary: unknown }>(); // so files are only read again when they change

  async function list(dir: string) {
    const files = (await readdir(dir).catch(() => [])).filter(f => /^[\d-]+\.json$/.test(f));
    const all = await Promise.all(files.map(async f => {
      const path = join(dir, f);
      try {
        const changed = (await stat(path)).mtimeMs, cached = summaries.get(path);
        if (cached?.changed === changed) return cached.summary;
        const { samples: _, ...summary } = JSON.parse(await readFile(path, 'utf8'));
        summary.id = f.slice(0, -5);
        summaries.set(path, { changed, summary });
        return summary;
      } catch { console.warn(`Skipped ${path}: not a readable ride`); return null; }
    }));
    return all.filter(s => s !== null);
  }

  async function upload(id: string) {
    const path = join(folder, `${id}.json`), ride = JSON.parse(await readFile(path, 'utf8'));
    if (ride.intervals) return ride.intervals as string | true;
    ride.intervals = await intervals.upload({ ...ride, id });
    await write(path, JSON.stringify(ride));
    return ride.intervals as string | true;
  }

  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url ?? '';
    const match = /^\/api\/(simulated-)?rides(?:\/(\d{4}-\d\d-\d\d-\d{6}))?$/.exec(url);
    const sync = /^\/api\/intervals(?:\/(\d{4}-\d\d-\d\d-\d{6}))?$/.exec(url);
    if (!match && !sync) return next();
    const reply = (status: number, body: string) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(body); };
    if (!allowed(req.headers.host, req.headers.origin)) return reply(403, '{}');
    if (sync) {
      const id = sync[1];
      try {
        if (id) {
          if (req.method !== 'POST') return reply(405, '{}');
          if (!uploads.has(id)) uploads.set(id, upload(id).finally(() => uploads.delete(id)));
          return reply(200, JSON.stringify({ intervals: await uploads.get(id) }));
        }
        if (req.method === 'GET') return reply(200, JSON.stringify(await intervals.status()));
        if (req.method === 'DELETE') return reply(200, JSON.stringify(await intervals.disconnect()));
        if (req.method === 'PATCH') {
          const { auto } = JSON.parse(await read(req));
          return typeof auto === 'boolean' ? reply(200, JSON.stringify(await intervals.setAuto(auto))) : reply(400, '{}');
        }
        if (req.method !== 'PUT') return reply(405, '{}');
        const { key } = JSON.parse(await read(req));
        if (typeof key !== 'string' || !/^[\x21-\x7e]{8,200}$/.test(key)) throw new IntervalsError('That does not look like an API key.');
        return reply(200, JSON.stringify(await intervals.connect(key)));
      } catch (e) {
        return reply(e instanceof IntervalsError ? 502 : 500, JSON.stringify({ error: e instanceof IntervalsError ? e.message : 'The ride could not be uploaded.' }));
      }
    }
    if (!match) return;
    const dir = match[1] ? join(folder, 'simulated') : folder, id = match[2], path = join(dir, `${id}.json`);
    try {
      if (!id) return req.method === 'GET' ? reply(200, JSON.stringify(await list(dir))) : reply(405, '{}');
      if (req.method === 'GET') return reply(200, await readFile(path, 'utf8'));
      if (req.method === 'DELETE') { await rm(path, { force: true }); return reply(200, '{}'); }
      if (req.method !== 'PUT') return reply(405, '{}');
      const text = await read(req);
      let ride: { samples?: unknown };
      try { ride = JSON.parse(text); } catch { return reply(400, '{}'); }
      if (!Array.isArray(ride?.samples)) return reply(400, '{}');
      await mkdir(dir, { recursive: true });
      await write(path, text);
      reply(200, '{}');
    } catch (e) {
      if (e instanceof TooLarge) return reply(413, '{}');
      reply((e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500, '{}');
    }
  };
}

export const ridesAPI = (folder: string): Plugin => ({
  name: 'rides',
  configureServer(server) { server.middlewares.use(ridesHandler(folder)); },
  configurePreviewServer(server) { server.middlewares.use(ridesHandler(folder)); },
});
