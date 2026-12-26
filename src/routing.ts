// Route lookup. Uses free public services: Photon (place names), BRouter and Valhalla
// (cycling routes with elevation) and Open-Meteo (elevation for tracks that have none). Only called on request.
import { distances, parseGPX, type Point } from './route.ts';

const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

async function get(url: string, service: string, attempts = 4): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let r: Response;
    try { r = await fetch(url, { signal: AbortSignal.timeout(45_000), referrerPolicy: 'no-referrer' }); }
    catch { throw new Error(`${service} could not be reached`); }
    if (r.ok) return r;
    const text = (await r.text()).trim();
    const busy = r.status === 429 || r.status === 503 || text.includes('watchdog'); // BRouter's overload message
    if (busy && attempt < attempts) { await pause(attempt * 2000); continue; }
    throw new Error(`${service}: ${text && !text.startsWith('<') ? text.slice(0, 150) : `not available right now (${r.status})`}`);
  }
}

type Stop = { lat: number; lon: number };

/** `near` breaks ties between places that share a name. */
async function locate(place: string, near?: Stop): Promise<Stop & { label: string }> {
  const bias = near ? `&lat=${near.lat.toFixed(3)}&lon=${near.lon.toFixed(3)}&zoom=9&location_bias_scale=0.1` : '';
  const m = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/.exec(place);
  if (m) return { lat: +m[1], lon: +m[2], label: place };
  const search = async (filter: string) =>
    (await (await get(`https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(place)}${bias}${filter}`, 'Place search')).json()).features?.[0];
  // Towns, passes and peaks first; otherwise a ski area or a shop can win.
  const f = await search('&osm_tag=place&osm_tag=mountain_pass&osm_tag=natural') ?? await search('');
  if (!f) throw new Error(`Could not find “${place}”`);
  const p = f.properties;
  return { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
    label: [...new Set([p.name, p.city, p.state, p.country])].filter(Boolean).join(', ') };
}

/** One leg at a time: the free server gives up on long requests when it is busy. */
async function viaBRouter(stops: Stop[]): Promise<Point[]> {
  const points: Point[] = [];
  for (let i = 1; i < stops.length; i++) {
    const lonlats = [stops[i - 1], stops[i]].map(s => `${s.lon.toFixed(5)},${s.lat.toFixed(5)}`).join('|');
    const r = await get(`https://brouter.de/brouter?lonlats=${encodeURIComponent(lonlats)}&profile=fastbike&alternativeidx=0&format=gpx`, 'Route planner', 2);
    points.push(...parseGPX(await r.text()).points.slice(i > 1 ? 1 : 0)); // legs share their joining point
  }
  return points;
}

/** Decodes a polyline with six decimals, Valhalla's format. */
export function decodeShape(shape: string): Stop[] {
  const out: Stop[] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let value = 0, shift = 0, c;
    do { c = shape.charCodeAt(i++) - 63; value |= (c & 31) << shift; shift += 5; } while (c >= 32);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (i < shape.length) { lat += next(); lon += next(); out.push({ lat: lat / 1e6, lon: lon / 1e6 }); }
  return out;
}

async function viaValhalla(stops: Stop[]): Promise<Point[]> {
  const query = { locations: stops.map(({ lat, lon }) => ({ lat, lon })), costing: 'bicycle', elevation_interval: 30,
    costing_options: { bicycle: { bicycle_type: 'Road', use_roads: 0.8 } }, directions_type: 'none' };
  const r = await get(`https://valhalla1.openstreetmap.de/route?json=${encodeURIComponent(JSON.stringify(query))}`, 'Route planner');
  const { trip } = await r.json() as { trip: { legs: { shape: string; elevation: number[]; elevation_interval: number }[] } };
  return trip.legs.flatMap((leg, n) => {
    const shape = decodeShape(leg.shape), d = distances(shape.map(p => ({ ...p, ele: null })));
    const { elevation: e } = leg, scale = (e.length - 1) / (d.at(-1) || 1); // samples are evenly spaced
    return shape.map((p, k) => {
      const x = d[k] * scale, a = Math.min(Math.floor(x), e.length - 1), b = Math.min(a + 1, e.length - 1);
      return { ...p, ele: Math.round((e[a] + (e[b] - e[a]) * (x - a)) * 10) / 10 };
    }).slice(n ? 1 : 0);
  });
}

/** Cycling route through the given places, in order. */
export async function planRoute(places: string[]): Promise<{ points: Point[]; via: string[] }> {
  const stops: (Stop & { label: string })[] = [];
  for (const p of places) {
    if (stops.length) await pause(700); // these are free services, so go easy on them
    stops.push(await locate(p, stops.at(-1)));
  }
  const points = await viaBRouter(stops).catch(() => viaValhalla(stops));
  return { points, via: stops.map(s => s.label) };
}

/** Fills in elevation for tracks exported without it. */
export async function addElevation(points: Point[]): Promise<Point[]> {
  if (points.filter(p => p.ele !== null).length > points.length / 2) return points;
  const d = distances(points), gap = Math.max(100, d.at(-1)! / 1500);
  let next = 0;
  const chosen = points.filter((_, i) => {
    if (d[i] < next && i < points.length - 1) return false;
    next = d[i] + gap;
    return true;
  });
  const out: Point[] = [];
  for (let i = 0; i < chosen.length; i += 100) {
    const part = chosen.slice(i, i + 100), list = (k: 'lat' | 'lon') => part.map(p => p[k].toFixed(5)).join(',');
    const r = await get(`https://api.open-meteo.com/v1/elevation?latitude=${list('lat')}&longitude=${list('lon')}`, 'Elevation service');
    const { elevation } = await r.json() as { elevation: number[] };
    out.push(...part.map((p, k) => ({ ...p, ele: elevation[k] })));
  }
  return out;
}
