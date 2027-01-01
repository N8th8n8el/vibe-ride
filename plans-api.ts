import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { allowed, read, write } from './rides-api.ts';

const isPlan = (p: unknown) => !!p && typeof p === 'object' && 'name' in p && typeof p.name === 'string' && 'start' in p && /^\d{4}-\d\d-\d\d$/.test(String(p.start));

/** Keeps each training plan as <folder>/<id>.json. */
export function plansHandler(folder: string) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const match = /^\/api\/plans(?:\/([\w-]{1,64}))?$/.exec(req.url ?? '');
    if (!match) return next();
    const reply = (status: number, body = '{}') => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(body); };
    if (!allowed(req.headers.host, req.headers.origin)) return reply(403);
    const id = match[1], path = join(folder, `${id}.json`);
    try {
      if (!id) {
        if (req.method !== 'GET') return reply(405);
        const files = (await readdir(folder).catch(() => [])).filter(f => /^[\w-]{1,64}\.json$/.test(f));
        const plans = await Promise.all(files.map(async f => {
          try {
            const plan = JSON.parse(await readFile(join(folder, f), 'utf8'));
            if (isPlan(plan)) return { done: [], routes: {}, ...plan, id: f.slice(0, -5) };
          } catch { /* reported below */ }
          console.warn(`Skipped ${f}: not a readable plan`);
          return null;
        }));
        return reply(200, JSON.stringify(plans.filter(p => p !== null)));
      }
      if (req.method === 'DELETE') { await rm(path, { force: true }); return reply(200); }
      if (req.method !== 'PUT') return reply(405);
      let plan: unknown;
      try { plan = JSON.parse(await read(req)); } catch { return reply(400); }
      if (!isPlan(plan)) return reply(400);
      await mkdir(folder, { recursive: true });
      await write(path, JSON.stringify(plan, null, 2));
      reply(200);
    } catch { reply(500); }
  };
}

export const plansAPI = (folder: string): Plugin => ({
  name: 'plans',
  configureServer(server) { server.middlewares.use(plansHandler(folder)); },
  configurePreviewServer(server) { server.middlewares.use(plansHandler(folder)); },
});
