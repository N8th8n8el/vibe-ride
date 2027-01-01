import { parseWorkout, convertZWO, totalDuration, stepWatts, formatStep, Engine, PowerMatch, exportTCX, type Sample, type Step } from './core.ts';
import { exportFIT } from './fit.ts';
import { drawCharts, gaugeAngle, gridLines, linePath, powerWindow, slopeColor, smooth, timeAxis, zoneColor, zoneIndex, ZONES } from './chart.ts';
import { routeMap } from './map.ts';
import { drawPicture } from './picture.ts';
import { ask, averages, burned, History, intervals, isDue, rideFile, type Account, type Kind, type RideFile, type Summary } from './history.ts';
import { Trainer, PowerSensor, Shifter, HeartSensor, simulated } from './devices.ts';
import { altitudeAt, ascent, buildRoute, COG, GEARS, parseGPX, routeLength, RouteRide, powerBySlope, rideTime, slopeAt, timeLeft, trainerSlope, WHEEL, type Point, type Route } from './route.ts';
import { LIBRARY } from './library.ts';
import { HOUR_WORKOUTS, RAMP_TEST } from './workouts.ts';
import { addDays, buildPlan, isDone, kindOfSession, nextSession, rampResult, sessionKey, type Hold, type Plan, type PlanSettings, type Session, type Week } from './plan.ts';
import { addElevation, planRoute } from './routing.ts';
import './style.css';

/** A workout, or a route when `route` is set. Those of the training plan have a session, and are not saved. */
interface Workout { id: string; name: string; text: string; route?: Route; via?: string; test?: true; session?: Session; plan?: Planned }
interface Ride {
  name: string; ftp: number; session?: string; test?: true; hold?: Hold;
  engine: Engine | RouteRide; match: PowerMatch; paused: boolean;
  last: number; sent: number | null; sentAt: number; recordedAt: number;
  samples: Sample[]; trace: [number, number][]; heartTrace: [number, number | null][]; recent: number[];
  startAt: number; left: number | null; // s to the finish of a route, estimated
  y: (watts: number) => number; line: SVGElement; now: SVGElement;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
const button = (id: string) => $<HTMLButtonElement>(id);
const graph = (id: string) => document.getElementById(id) as unknown as SVGSVGElement;
const EASY_WATTS = 50; // while paused and after the end

// ---------- Storage ----------
const load = <T>(key: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(key)!) ?? fallback; } catch { return fallback; } };
const save = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { notice('This browser could not save your changes.'); return false; }
};
const newId = () => crypto.randomUUID();
const settings = { ftp: 207, match: true, mass: 87, ring: 32, ...load('settings', {}) };
if (!load('ftp207', false)) { // moves browsers off the old defaults (215, and 200 before it) once, so a later choice of either sticks
  if (settings.ftp === 215 || (settings.ftp === 200 && !load('ftp215', false))) settings.ftp = 207;
  if (save('settings', settings)) save('ftp207', true);
}
if (!load('ring32', false)) { // the default was 40; move a saved 40 along once
  if (settings.ring === 40) settings.ring = 32;
  if (save('settings', settings)) save('ring32', true);
}
if (!load('mass87', false)) { // the default was 84; move a saved 84 along once
  if (settings.mass === 84) settings.mass = 87;
  if (save('settings', settings)) save('mass87', true);
}
let workouts: Workout[] = load<Workout[] | null>('workouts', null) ?? [
  { id: newId(), name: 'Sweet spot 3×10', text: '10m 50-75%\n3x (10m 90%, 4m 55%)\n8m 60-40%\n' },
  { id: newId(), name: 'VO2 5×3', text: '12m 50-80%\n5x (3m 112%, 3m 50%)\n10m 60-40%\n' },
  { id: newId(), name: 'Easy hour', text: '5m 45-62%\n50m 65%\n5m 60-40%\n' },
];
const saveWorkouts = () => save('workouts', workouts);
if (!load('hasQuickTest', false)) { // added once, so deleting it sticks
  workouts.unshift({ id: newId(), name: 'One-minute test', text: '10s 50%\n10s 75%\n10s 100%\n10s 60%\n10s 120%\n10s 50%\n' });
  if (saveWorkouts()) save('hasQuickTest', true);
}
const includedWorkouts = load<string[]>('includedWorkouts', []); // each is added once, so deleting it sticks
const newWorkouts: { id: string; name: string; text: string; test?: true }[] = [RAMP_TEST, ...HOUR_WORKOUTS].filter(w => !includedWorkouts.includes(w.id));
if (newWorkouts.length) {
  workouts.push(...newWorkouts.map(w => ({ ...w, id: newId() })));
  if (saveWorkouts()) save('includedWorkouts', [...includedWorkouts, ...newWorkouts.map(w => w.id)]);
}
let current: Workout | undefined;

// ---------- Small helpers ----------
function notice(message: string) { $('notice').textContent = message; $('notice').hidden = !message; }
const time = (s: number) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const roughly = (s: number) => {
  const m = Math.round(s / 60), h = Math.floor(m / 60);
  return m < 1 ? 'less than 1 min' : `about ${h ? `${h} h ` : ''}${m % 60 || !h ? `${m % 60} min` : ''}`.trim();
};
const tryParse = (text: string) => {
  try { return { steps: parseWorkout(text), error: '' }; }
  catch (e) { return { steps: null, error: (e as Error).message }; }
};
function svg(tag: string, attrs: Record<string, string | number>): SVGElement {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** Draws the blocks and returns the watts-to-y scale for overlays. */
function drawWorkout(el: SVGSVGElement, steps: Step[], ftp: number) {
  const total = totalDuration(steps) || 1;
  const peak = Math.max(ftp * 1.1, ...steps.flatMap(s => [stepWatts(s, 0, ftp), stepWatts(s, s.duration, ftp)])) * 1.08;
  const y = (w: number) => 100 - w / peak * 100;
  el.setAttribute('viewBox', `0 0 ${total} 100`);
  let x = 0;
  const shapes = steps.map(s => {
    const a = stepWatts(s, 0, ftp), b = stepWatts(s, s.duration, ftp), gap = Math.min(total / 900, s.duration / 5);
    const shape = svg('polygon', { points: `${x},100 ${x},${y(a)} ${x + s.duration - gap},${y(b)} ${x + s.duration - gap},100`, fill: zoneColor((a + b) / 2 / ftp) });
    x += s.duration;
    return shape;
  });
  el.replaceChildren(...shapes, svg('line', { class: 'ftp', x1: 0, x2: total, y1: y(ftp), y2: y(ftp) }));
  return y;
}

/** Draws the power zones as the dial of a speedometer, with an arc for the power to hold. */
function drawGauge(ftp: number, hold?: Hold) {
  const at = (degrees: number, r: number) => { const a = degrees * Math.PI / 180; return `${(100 + r * Math.sin(a)).toFixed(2)} ${(100 - r * Math.cos(a)).toFixed(2)}`; };
  document.getElementById('holdArc')?.remove();
  $('zones').replaceChildren(...ZONES.map(({ name, end, color }, i) => {
    const start = i ? ZONES[i - 1]!.end : 0, a = gaugeAngle(start), b = gaugeAngle(end), first = Math.ceil(start * ftp);
    const zone = svg('g', {}), title = svg('title', {}), [x, y] = at((a + b) / 2, 73).split(' ');
    const label = svg('text', { x: x!, y: y!, dy: '.35em' });
    title.textContent = `Zone ${i + 1}, ${name}: ${end === Infinity ? `from ${first} W` : `${first}–${Math.ceil(end * ftp) - 1} W`}`;
    label.textContent = String(i + 1);
    zone.append(title, svg('path', { d: `M${at(a + .7, 90)} A90 90 0 0 1 ${at(b - .7, 90)}`, stroke: color }), label);
    return zone;
  }));
  if (hold) $('zones').after(svg('path', { id: 'holdArc', d: `M${at(gaugeAngle(hold.low), 81)} A81 81 0 0 1 ${at(gaugeAngle(hold.high), 81)}` }));
}
function renderGauge(watts: number | null, ftp: number) {
  const f = (watts ?? 0) / ftp, index = watts === null ? -1 : zoneIndex(f);
  $('power').textContent = String(watts ?? '–');
  $('zone').textContent = index < 0 ? '' : `Zone ${index + 1}`;
  $('zoneName').textContent = ZONES[index]?.name ?? '';
  $('needle').style.transform = `rotate(${gaugeAngle(f)}deg)`;
  [...$('zones').children].forEach((zone, i) => zone.classList.toggle('active', i === index));
}

function drawRoute(el: SVGSVGElement, route: Route) {
  const length = routeLength(route), n = Math.min(400, route.ele.length - 1);
  const low = Math.min(...route.ele), high = Math.max(...route.ele, low + 60);
  const y = (m: number) => 92 - (m - low) / (high - low) * 84;
  el.setAttribute('viewBox', `0 0 ${length} 100`);
  el.replaceChildren(...Array.from({ length: n }, (_, i) => {
    const a = i * length / n, b = (i + 1) * length / n, ha = altitudeAt(route, a), hb = altitudeAt(route, b);
    const fill = slopeColor((hb - ha) / (b - a)); // the stroke hides seams between slices
    return svg('polygon', { points: `${a},100 ${a},${y(ha)} ${b},${y(hb)} ${b},100`, fill, stroke: fill, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' });
  }));
}
/** The maps are made when first needed. */
const maps: Record<string, ReturnType<typeof routeMap>> = {};
const mapIn = (id: 'previewMap' | 'map') => maps[id] ??= routeMap($(id), id === 'map');
const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
const ROUTE_EFFORT = 0.75; // of FTP, a steady effort that can be held for hours
const estimates = new WeakMap<Route, { key: string; seconds: number | null }>(); // the list redraws often
/** How long a whole route takes at a steady effort, such as "about 1.4 h", or nothing if it can't be ridden in a day. */
function routeTime(route: Route): string {
  const watts = settings.ftp * ROUTE_EFFORT, key = `${watts} ${settings.mass}`;
  let known = estimates.get(route);
  if (known?.key !== key) estimates.set(route, known = { key, seconds: rideTime(route, settings.mass, watts) });
  return known.seconds === null ? '' : `about ${Math.max(known.seconds / 3600, 0.1).toFixed(1)} h`;
}
const percent = (s: number) => (s * 100).toFixed(1).replace('-', '−').replace('−0.0', '0.0');

// ---------- Devices ----------
const BRAVE_HELP = 'Brave turns Web Bluetooth off by default. Open this page in Chrome, or enable brave://flags/#brave-web-bluetooth-api and restart Brave.';
const simulate = new URLSearchParams(location.search).has('simulate');
const past = new History(simulate); // simulated rides are kept apart from real ones
$('simulate').textContent = simulate ? 'Exit simulation' : 'Simulate';
$('simulate').onclick = () => { location.search = simulate ? '' : 'simulate'; };
const { trainer, powerSensor, left, right, heart } = simulate ? simulated() : { trainer: new Trainer(), powerSensor: new PowerSensor(), left: new Shifter('left'), right: new Shifter('right'), heart: new HeartSensor() };

const sensors = [trainer, powerSensor, left, right, heart];
const wakeAll = () => { lastActive = performance.now(); for (const s of sensors) s.wake(); };
/** Sensors stay awake while something is connected to them, so let go of them when nobody rides. */
const IDLE = 5 * 60_000;
let lastActive = performance.now();
function rest() {
  const now = performance.now(), pedalling = [trainer, powerSensor].some(s => (s.power ?? 0) > 0 || (s.cadence ?? 0) > 0);
  if (pedalling || (ride && !ride.paused)) lastActive = now;
  else if (now - lastActive > IDLE) for (const s of sensors) s.release();
}
for (const s of sensors) s.needed = () => !!ride;

const LOCKED = 'Zwift has locked the left Click, so its buttons do nothing. Click “Left Click is locked” to unlock it. The right Click works without that: + shifts up and B shifts down. So do the ↑ ↓ keys.';
const known: Record<string, string> = load('devices', {}); // which device was last used for what
if (known.pedals) { known.powerSensor ??= known.pedals; delete known.pedals; } // its earlier name
delete known.shifter; // from before the two controllers were told apart
for (const [id, label, sensor] of [['trainer', 'trainer', trainer], ['powerSensor', 'power sensor', powerSensor], ['left', 'left Click', left], ['right', 'right Click', right], ['heart', 'heart rate sensor', heart]] as const) {
  const b = button(id);
  const render = () => {
    const locked = sensor.status === 'on' && sensor.locked;
    b.dataset.status = locked ? 'locked' : sensor.status;
    b.textContent = { off: `Connect ${label}`, waiting: `Waiting for ${sensor.name}…`, connecting: `Connecting ${sensor.name}…`, on: locked ? `${sensor.name} is locked` : sensor.name, lost: `Reconnecting ${sensor.name}…`, asleep: `Reconnect ${sensor.name}` }[sensor.status];
    b.title = locked ? LOCKED : sensor.status === 'asleep' ? 'Disconnected to save its battery. Click to reconnect all sensors.'
      : id === 'powerSensor' && sensor.status === 'off' ? 'Optional, such as power pedals. Without one, the trainer\'s own power meter is used.'
      : id === 'left' ? 'The Zwift Click controller with − and the arrows: − or ↓ shifts down and ↑ shifts up. Press one of its buttons to wake it.'
      : id === 'right' ? 'The Zwift Click controller with + and the letters: + shifts up and B shifts down. Press one of its buttons to wake it. An original, single Click goes here too.' : '';
    if (id === 'left') renderZwift();
    b.disabled = simulate || sensor.status === 'connecting';
    if (sensor.error) notice(`Could not connect the ${label}: ${sensor.error}`);
    if (sensor.status === 'on' && !simulate) {
      known[id] = (sensor as Trainer).deviceId!; save('devices', known);
    }
    if (id === 'trainer' && ride) {
      if (sensor.status === 'lost' && !ride.paused) { setPaused(true); notice('Lost the trainer, so the ride is paused.'); }
      if (sensor.status === 'on') { ride.sent = null; notice(''); trainer.start(); }
    }
    renderEditor();
  };
  sensor.addEventListener('change', render);
  b.onclick = async () => {
    notice('');
    if (sensor.status === 'asleep') return wakeAll();
    if (sensor.status === 'on' && sensor.locked) return openZwift();
    lastActive = performance.now();
    try { await sensor.connect(); }
    catch (e) {
      const { message } = e as Error;
      if (/cancell?ed/i.test(message)) return; // the device list was closed
      notice(`Could not connect the ${label}: ${message}${'brave' in navigator ? `. ${BRAVE_HELP}` : ''}`);
    }
  };
  queueMicrotask(render);
}
for (const [id, shifter] of Object.entries({ left, right })) shifter.addEventListener('shift', e => {
  button(id).animate([{ boxShadow: '0 0 0 4px #2fa35b' }, { boxShadow: '0 0 0 4px #2fa35b00' }], 700); // shows which one it is
  if (!ride) return;
  controls[(e as CustomEvent<number>).detail > 0 ? 'harder' : 'easier']();
});

// ---------- Unlocking the left Zwift Click ----------
interface ZwiftLogin { connected: boolean; until?: number | null }
let zwift: ZwiftLogin = { connected: false };
const zwiftReady = simulate ? Promise.resolve() : ask<ZwiftLogin>('zwift').then(z => { zwift = z; renderZwift(); }).catch(() => {});
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const isLocked = () => left.status === 'on' && left.locked;
function renderZwift() {
  $('zwift').hidden = simulate || left.status === 'off';
  $('zwift').textContent = zwift.connected ? 'Zwift: logged in' : 'Log in to Zwift';
  $('zwiftNew').hidden = $('zwiftGo').hidden = zwift.connected;
  $('zwiftLogout').hidden = $('zwiftInfo').hidden = !zwift.connected;
  $('zwiftRetry').hidden = !isLocked();
  $('zwiftInfo').textContent = `You are logged in${zwift.until ? ` until ${new Date(zwift.until).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })}` : ''}. The left Click is unlocked each time it connects.`;
}
function openZwift() { $('zwiftError').textContent = ''; input('zwiftPassword').value = ''; renderZwift(); $<HTMLDialogElement>('zwiftDialog').showModal(); }
const closeZwift = () => { input('zwiftPassword').value = ''; $<HTMLDialogElement>('zwiftDialog').close(); };
/** The controller only accepts a prompt answer, so it has to ask again. */
function retryLeft() { if (left.status === 'on') { left.release(); left.wake(); } }
if (left instanceof Shifter) {
  left.unlock = async challenge => {
    await zwiftReady;
    if (!zwift.connected) return null;
    try {
      const { answer } = await ask<{ answer: string }>('zwift/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challenge: hex(challenge) }) });
      return Uint8Array.from(answer.match(/../g) ?? [], x => parseInt(x, 16));
    } finally { ask<ZwiftLogin>('zwift').then(z => { zwift = z; renderZwift(); }).catch(() => {}); } // it may have been renewed, or have ended
  };
  left.addEventListener('lock', async () => {
    await zwiftReady;
    if (!left.locked) { if ($('notice').textContent === LOCKED) notice(''); }
    else if (!zwift.connected) notice(LOCKED);
  });
  left.addEventListener('refused', e => notice(`The left Click is still locked: ${(e as CustomEvent<string>).detail}`));
}
$('zwift').onclick = openZwift;
$('zwiftClose').onclick = closeZwift;
$('zwiftRetry').onclick = () => { closeZwift(); notice(''); retryLeft(); };
$('zwiftForm').onsubmit = async e => {
  e.preventDefault();
  button('zwiftGo').disabled = true; $('zwiftError').textContent = '';
  try {
    zwift = await ask<ZwiftLogin>('zwift', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: input('zwiftEmail').value.trim(), password: input('zwiftPassword').value }) });
    closeZwift(); renderZwift();
    if (isLocked()) { notice(''); retryLeft(); }
  } catch (err) { $('zwiftError').textContent = (err as Error).message; }
  button('zwiftGo').disabled = false;
};
$('zwiftLogout').onclick = async () => {
  try { zwift = await ask<ZwiftLogin>('zwift', { method: 'DELETE' }); renderZwift(); }
  catch (err) { $('zwiftError').textContent = (err as Error).message; }
};
if (!simulate && !navigator.bluetooth) notice('brave' in navigator ? BRAVE_HELP : 'This browser has no Web Bluetooth. Open this page in Chrome or Edge.');

// Browsers only return devices from an earlier visit when this setting is on.
const canResume = !!navigator.bluetooth?.getDevices;
$('autoHelp').hidden = simulate || !navigator.bluetooth || canResume;
$('autoHelp').onclick = () => notice(`To connect automatically, open ${'brave' in navigator ? 'brave' : 'chrome'}://flags/#enable-web-bluetooth-new-permissions-backend, choose Enabled and restart the browser. Then connect each device here once more.`);
if (!simulate && canResume) navigator.bluetooth.getDevices().then(devices => {
  for (const [id, sensor] of Object.entries({ trainer, powerSensor, left, right, heart })) {
    const device = devices.find(d => d.id === known[id]);
    if (device) (sensor as Trainer).resume(device);
  }
}).catch(() => {}); // connecting by hand still works

// ---------- Library and editor ----------
type View = Kind | 'plan' | 'history';
const HELP: Record<Kind, string> = {
  workout: 'The trainer sets the power. The Zwift Click or ↑ ↓ change it by 5%.',
  route: 'The trainer follows the slope. You shift gears with the Zwift Click or ↑ ↓.',
};
const kindOf = (w: Workout): Kind => w.route || w.session?.route ? 'route' : 'workout';
function badge(id: string, kind: Kind) { $(id).dataset.kind = kind; $(id).textContent = kind === 'route' ? 'Route' : 'Workout'; }
let view: View = 'route';
let rides: Summary[] = [], opened: RideFile | undefined;

function renderList() {
  for (const b of document.querySelectorAll<HTMLElement>('#tabs button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  $('new').hidden = view !== 'workout'; $('plan').hidden = view !== 'route'; $('create').hidden = view === 'history' || view === 'plan'; $('intervals').hidden = simulate || view !== 'history';
  $('newPlan').hidden = view !== 'plan';
  $('import').textContent = view === 'route' ? 'Import .gpx' : 'Import .zwo';
  input('file').accept = view === 'route' ? '.gpx' : '.zwo';
  const item = (name: string, details: string, isCurrent: boolean, open: () => void) => {
    const li = document.createElement('li'), b = document.createElement('button'), small = document.createElement('small');
    b.textContent = name || 'Untitled'; small.textContent = details;
    b.append(small);
    b.setAttribute('aria-current', String(isCurrent));
    b.onclick = open;
    li.append(b);
    return li;
  };
  const items = view === 'plan' ? plans.map(p => planItem(p, item)) : view === 'history'
    ? rides.map(r => item(r.name, `${r.kind === 'route' ? 'Route' : 'Workout'} · ${date(r.start, { day: 'numeric', month: 'short', year: 'numeric' })}\n${time(r.seconds)} · ${r.distance === undefined ? '' : `${km(r.distance)} · `}${r.power} W`,
      r.id === opened?.id, () => openRide(r.id)))
    : workouts.filter(w => kindOf(w) === view).map(w => {
      const { steps } = w.route ? { steps: null } : tryParse(w.text);
      return item(w.name, w.route ? [km(routeLength(w.route)), `${Math.round(ascent(w.route))} m up`, routeTime(w.route)].filter(Boolean).join(', ') : steps ? time(totalDuration(steps)) : 'Has an error', w === current, () => select(w));
    });
  $('list').replaceChildren(...items);
  $('empty').textContent = items.length ? '' : view === 'history' ? 'No rides yet. They appear here when you finish one.'
    : view === 'plan' ? 'No plans yet. A plan raises your FTP with workouts and routes, and fits around a trip.' : `No ${view}s yet.`;
  $('empty').hidden = !!items.length;
  renderCalendar();
}
const date = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString('en-GB', options);

const lastOpen: Partial<Record<View, Workout>> = {};
function show(next: View) {
  if (next === 'history') { openHistory(); return; }
  view = next;
  if (next === 'plan') { select(undefined); loadPlans(); return; } // the files may have changed
  const last = lastOpen[next];
  select(last && workouts.includes(last) ? last : workouts.find(w => kindOf(w) === next));
}
for (const b of document.querySelectorAll<HTMLElement>('#tabs button')) b.onclick = () => { notice(''); show(b.dataset.view as View); };

function renderEditor() {
  $('editor').hidden = !current || view === 'history';
  if (!current) return;
  const { route, session } = current;
  renderSession(current);
  const outdoors = !!session?.outdoors, bare = outdoors && !session.route; // a ride outdoors may have a route to look at
  $('start').hidden = outdoors; $('preview').style.display = bare ? 'none' : '';
  document.querySelector<HTMLElement>('#routeOptions .row')!.hidden = outdoors;
  input('name').readOnly = $<HTMLTextAreaElement>('text').readOnly = !!session; $('delete').hidden = !!session;
  badge('kind', kindOf(current)); $('kindHelp').textContent = current.test ? 'The trainer sets the power, one minute harder each time. Press → when you can’t go on.' : HELP[kindOf(current)];
  if (outdoors) { $('kind').dataset.kind = 'route'; $('kind').textContent = 'Outdoors'; $('kindHelp').textContent = ''; }
  $('start').textContent = `Start ${kindOf(current)}`;
  $('routeOptions').hidden = !route;
  $('previewMap').hidden = !route?.path; $('noMap').hidden = !!route?.path;
  $('text').hidden = $('error').hidden = document.querySelector<HTMLElement>('.help')!.hidden = kindOf(current) === 'route';
  if (session) document.querySelector<HTMLElement>('.help')!.hidden = true;
  if (bare) {
    $('text').hidden = $('error').hidden = $('previewMap').hidden = $('routeOptions').hidden = true; $('summary').textContent = '';
    return;
  }
  if (session?.route && !route) { // still loading
    graph('preview').replaceChildren(); $('noMap').hidden = true; $('summary').textContent = $('via').textContent = ''; button('start').disabled = true;
    return;
  }
  button('start').disabled = trainer.status !== 'on';
  $('start').title = trainer.status === 'on' ? '' : 'Connect the trainer first';
  if (route) {
    drawRoute(graph('preview'), route);
    if (route.path) { mapIn('previewMap').show(route.path); mapIn('previewMap').move((+input('startAt').value || 0) * 1000); }
    let steepest = 0;
    for (let d = 0; d < routeLength(route); d += 50) steepest = Math.max(steepest, slopeAt(route, d, 100));
    $('summary').textContent = `${km(routeLength(route))} · ${Math.round(ascent(route))} m of climbing · steepest 100 m: ${percent(steepest)}%`;
    const estimate = routeTime(route);
    if (estimate) $('summary').textContent += ` · ${estimate} at ${Math.round(settings.ftp * ROUTE_EFFORT)} W (${ROUTE_EFFORT * 100}% of FTP)`;
    $('via').textContent = current.via ?? '';
    return;
  }
  const { steps, error } = tryParse(current.text);
  $('error').textContent = error;
  if (steps) {
    drawWorkout(graph('preview'), steps, settings.ftp);
    const kj = steps.reduce((sum, s) => sum + s.duration * (stepWatts(s, 0, settings.ftp) + stepWatts(s, s.duration, settings.ftp)) / 2000, 0);
    $('summary').textContent = `${time(totalDuration(steps))} · ${Math.round(kj)} kJ mechanical work · about ${burned(kj)} kcal burned (active)`;
  }
  button('start').disabled = !steps?.length || trainer.status !== 'on';
}

function select(w: Workout | undefined) {
  if (w !== current) input('startAt').value = '0';
  current = w;
  if (w) lastOpen[view = w.session ? 'plan' : kindOf(w)] = w;
  $('detail').hidden = true;
  input('name').value = w?.name ?? '';
  $<HTMLTextAreaElement>('text').value = w?.text ?? '';
  renderList(); renderEditor();
}
function add(name: string, text: string, extra: Partial<Workout> = {}) {
  const w: Workout = { id: newId(), name, text, ...extra };
  workouts.push(w); saveWorkouts(); select(w);
}

$('name').oninput = () => { if (!current || current.session) return; current.name = input('name').value; saveWorkouts(); renderList(); };
$('text').oninput = () => { if (!current || current.session) return; current.text = $<HTMLTextAreaElement>('text').value; saveWorkouts(); renderList(); renderEditor(); };
$('new').onclick = () => { add('New workout', '10m 50-75%\n20m 85%\n5m 60-40%\n'); input('name').select(); };
$('delete').onclick = () => {
  if (!current || current.session || !confirm(`Delete “${current.name}”?`)) return;
  const kind = kindOf(current);
  workouts = workouts.filter(w => w !== current);
  saveWorkouts(); show(kind);
};
$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  notice('');
  for (const file of input('file').files ?? []) {
    if (/\.gpx$/i.test(file.name)) {
      try {
        const { name, points } = parseGPX(await file.text());
        addRoute(name || file.name.replace(/\.gpx$/i, ''), await addElevation(points));
      } catch (e) { notice(`${file.name}: ${(e as Error).message}`); }
      continue;
    }
    try { const { name, text } = convertZWO(await file.text()); add(name || file.name.replace(/\.zwo$/i, ''), text); }
    catch (e) { notice(`${file.name}: ${(e as Error).message}`); }
  }
  input('file').value = '';
};
input('ftp').value = String(settings.ftp);
$('ftp').onchange = () => setFTP(+input('ftp').value);
function setFTP(watts: number) {
  settings.ftp = Math.min(Math.max(Math.round(watts) || 207, 50), 600);
  input('ftp').value = String(settings.ftp);
  save('settings', settings); renderList(); renderEditor();
}
$('startAt').oninput = renderEditor;
for (const [id, key] of [['mass', 'mass'], ['ring', 'ring']] as const) {
  const el = input(id);
  el.value = String(settings[key]);
  el.onchange = () => {
    const v = Math.round(+el.value);
    if (v >= +el.min && v <= +el.max) { settings[key] = v; save('settings', settings); renderList(); renderEditor(); }
    el.value = String(settings[key]);
  };
}
function addRoute(name: string, points: Point[], via?: string) { add(name, '', { route: buildRoute(points), via }); }

const planner = $<HTMLDialogElement>('planner');
$('plan').onclick = () => { $('planError').textContent = ''; planner.showModal(); };
$('planCancel').onclick = () => planner.close();
$('planForm').onsubmit = async e => {
  e.preventDefault();
  const places = $<HTMLTextAreaElement>('places').value.split('\n').map(s => s.trim()).filter(Boolean);
  if (places.length < 2) { $('planError').textContent = 'Enter at least a start and a finish.'; return; }
  $('planError').textContent = ''; button('planGo').disabled = true; $('planGo').textContent = 'Searching…';
  try {
    const { points, via } = await planRoute(places);
    addRoute(`${places[0]} – ${places.at(-1)}`, points, `Via ${via.join(' → ')}`);
    planner.close();
  } catch (err) { $('planError').textContent = (err as Error).message; }
  button('planGo').disabled = false; $('planGo').textContent = 'Find route';
};
input('match').checked = settings.match;
$('match').onchange = () => { settings.match = input('match').checked; save('settings', settings); };

// ---------- Training plans ----------
interface Planned { plan: Plan; weeks: Week[] }
let plans: Planned[] = [], chosen: Planned | undefined;
const unfolded = new Set<string>(); // parts of the tree, by plan or by plan and week
const today = () => new Date().toLocaleDateString('sv'); // as YYYY-MM-DD
const riddenFor = ({ plan }: Planned, s: Session) => rides.some(r => r.session === sessionKey(plan, s) && isDone(s, r.seconds));
const sessionDone = (p: Planned, s: Session) => p.plan.done.includes(s.id) || riddenFor(p, s);
const day = (iso: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => date(iso, { ...options, timeZone: 'UTC' });
const LONG_DAY: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };
const range = ({ low, high }: Hold, ftp: number) => `${Math.round(low * ftp)}–${Math.round(high * ftp)}`;
const length = (s: Session) => s.outdoors ? 'outdoors' : `${s.test ? 'about ' : ''}${s.minutes} min`;
const routeFor = ({ plan }: Planned, s: Session) => LIBRARY.find(r => r.id === (plan.routes[s.id] ?? s.route));
const weekKey = ({ plan }: Planned, week: Week) => `${plan.id}/${week.start}`;
const thisWeek = ({ weeks }: Planned) => weeks.find(w => today() <= addDays(w.start, 6)) ?? weeks.at(-1)!;

let saving = Promise.resolve(); // one change after the other
function sendPlan(id: string, init: RequestInit) {
  saving = saving.then(async () => {
    const r = await fetch(`/api/plans/${id}`, init);
    if (!r.ok) throw new Error();
  }).catch(() => notice('The plan could not be saved. Is the server running?'));
  return saving;
}
const savePlan = (plan: Plan) => sendPlan(plan.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(plan) });
async function loadPlans() {
  await saving;
  try {
    const r = await fetch('/api/plans');
    if (!r.ok) throw new Error();
    plans = (await r.json() as Plan[]).flatMap(plan => { try { return [{ plan, weeks: buildPlan(plan) }]; } catch { return []; } }) // skips files with mistakes
      .sort((a, b) => a.plan.start.localeCompare(b.plan.start) || a.plan.name.localeCompare(b.plan.name));
  } catch { if (view === 'plan') notice('The plans could not be loaded. Is the server running?'); return; }
  const last = chosen?.plan.id ?? load('lastPlan', '');
  choose(plans.find(p => p.plan.id === last) ?? plans[0]);
  if (current?.plan) current.plan = plans.find(p => p.plan.id === current!.plan!.plan.id) ?? current.plan;
  if (view === 'plan') renderList();
}
function choose(p: Planned | undefined) {
  if (p && p.plan.id !== chosen?.plan.id) {
    unfolded.add(p.plan.id).add(weekKey(p, thisWeek(p)));
    save('lastPlan', p.plan.id);
  }
  chosen = p;
}

const files = new Map<string, Promise<{ name: string; route: Route }>>();
/** One of the routes that come with the app. */
function included(id: string) {
  let file = files.get(id);
  if (!file) {
    files.set(id, file = (async () => {
      const r = await fetch(`routes/${id}.gpx`);
      if (!r.ok) throw new Error(`${id} is missing`);
      const { name, points } = parseGPX(await r.text());
      return { name, route: buildRoute(points) };
    })());
    file.catch(() => files.delete(id)); // tried again next time
  }
  return file;
}

type Item = (name: string, details: string, isCurrent: boolean, open: () => void) => HTMLLIElement;
/** A plan in the tree, with its weeks and their rides. */
function planItem(p: Planned, item: Item): HTMLLIElement {
  const { plan, weeks } = p, all = weeks.flatMap(w => w.sessions), count = (list: Session[]) => `${list.filter(s => sessionDone(p, s)).length} of ${list.length} done`;
  const branch = (key: string, li: HTMLLIElement, children: () => HTMLLIElement[]) => {
    const open = unfolded.has(key);
    li.classList.add('branch');
    li.firstElementChild!.setAttribute('aria-expanded', String(open));
    if (open) { const ul = document.createElement('ul'); ul.append(...children()); li.append(ul); }
    return li;
  };
  const toggle = (key: string) => { if (!unfolded.delete(key)) unfolded.add(key); renderList(); };
  const shown = plan.id === chosen?.plan.id && !current;
  return branch(plan.id, item(plan.name, `${day(plan.start)} – ${day(all.at(-1)!.date)} · ${count(all)}`, shown, () => {
    notice('');
    if (shown) return toggle(plan.id); // a second click closes it
    choose(p); unfolded.add(plan.id); select(undefined);
  }), () => weeks.map(week => {
    const key = weekKey(p, week);
    return branch(key, item(week.title, `${day(week.start)} – ${day(addDays(week.start, 6))}${week.sessions.length ? ` · ${count(week.sessions)}` : ''}`, false, () => toggle(key)),
      () => week.sessions.map(s => {
        const li = item(s.name, `${s.date === today() ? 'Today' : day(s.date, LONG_DAY)} · ${length(s)}`, s.id === current?.session?.id && current.plan?.plan.id === plan.id, () => { notice(''); openSession(p, s); });
        li.classList.toggle('done', sessionDone(p, s)); li.classList.toggle('past', s.date < today());
        return li;
      }));
  }));
}

function renderCalendar() {
  $('calendar').hidden = view !== 'plan' || !!current || !chosen;
  if ($('calendar').hidden) return;
  const p = chosen!, { plan, weeks } = p, { trip } = plan, now = today(), all = weeks.flatMap(w => w.sessions);
  const make = (tag: string, className: string, text = '') => { const e = document.createElement(tag); e.className = className; e.textContent = text; return e; };
  $('planName').textContent = plan.name;
  $('planInfo').textContent = `${day(plan.start)} – ${day(all.at(-1)!.date, { day: 'numeric', month: 'short', year: 'numeric' })} · ${all.filter(s => sessionDone(p, s)).length} of ${all.length} rides done`;
  const next = nextSession(weeks, now, s => sessionDone(p, s));
  $('nextRide').hidden = !next;
  if (next) { $('nextRide').textContent = `Next: ${next.name}, ${next.date === now ? 'today' : day(next.date, LONG_DAY)}`; $('nextRide').onclick = () => openSession(p, next); }
  const names = make('div', 'days');
  names.append(...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => make('span', '', d)));
  $('weeks').replaceChildren(names, ...weeks.map((week, i) => {
    const row = make('section', 'week'), head = make('h2', '', week.title), grid = make('div', 'days');
    if (week.title !== weeks[i - 1]?.title) { head.append(make('small', '', week.note)); row.append(head); } // a long trip needs its title once
    for (let d = 0; d < 7; d++) {
      const iso = addDays(week.start, d), cell = make('div', 'day'), sessions = week.sessions.filter(s => s.date === iso);
      const label = make('time', '', day(iso, { day: 'numeric' }));
      label.append(make('span', d === 0 && i === 0 || iso.endsWith('-01') ? '' : 'month', ` ${day(iso, { month: 'short' })}`)); // always shown in the list on a phone
      cell.append(label);
      cell.classList.toggle('today', iso === now); cell.classList.toggle('away', !!trip && iso >= trip.from && iso <= trip.to); cell.classList.toggle('empty', !sessions.length);
      for (const s of sessions) {
        const b = make('button', 'session', s.name), done = sessionDone(p, s), route = routeFor(p, s);
        b.dataset.kind = kindOfSession(s);
        b.classList.toggle('done', done); b.classList.toggle('past', !done && iso < now);
        b.append(make('small', '', length(s)));
        b.title = `${day(iso, LONG_DAY)}: ${s.name}${route ? `, ${route.name}` : ''}${done ? ', done' : ''}`;
        b.onclick = () => { notice(''); openSession(p, s); };
        cell.append(b);
      }
      grid.append(cell);
    }
    row.append(grid);
    return row;
  }));
}
function openSession(p: Planned, session: Session) {
  const from = routeFor(p, session), week = p.weeks.find(w => w.sessions.includes(session));
  choose(p); unfolded.add(p.plan.id);
  if (week) unfolded.add(weekKey(p, week));
  const w: Workout = { id: session.id, name: from ? `${session.name}: ${from.name}` : session.name, text: session.text ?? '', via: from?.via, test: session.test, session, plan: p };
  select(w);
  $('list').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  if (from) included(from.id).then(({ route }) => { w.route = route; if (current === w) renderEditor(); })
    .catch(() => { if (current === w) notice('The route could not be loaded. Is the server running?'); });
}
function renderSession({ session, plan: p }: Workout) {
  $('session').hidden = $('toCalendar').hidden = !session;
  if (!session || !p) return;
  const { hold, outdoors } = session;
  $('why').textContent = `${day(session.date, { weekday: 'long', day: 'numeric', month: 'long' })}. ${!hold ? '' : outdoors ? `Aim for ${range(hold, settings.ftp)} W uphill. ` : `Hold ${range(hold, settings.ftp)} W for ${hold.minutes} minutes. You don’t have to finish the route. `}${session.why}`;
  $('swapLabel').hidden = !session.route;
  const swap = $<HTMLSelectElement>('swap');
  swap.replaceChildren(...LIBRARY.filter(r => r.terrain === session.terrain).map(r => new Option(r.name, r.id)));
  swap.value = routeFor(p, session)?.id ?? '';
  input('done').checked = sessionDone(p, session); input('done').disabled = riddenFor(p, session);
}
$('toCalendar').onclick = () => { notice(''); select(undefined); };
$('swap').onchange = () => {
  const { session, plan: p } = current ?? {};
  if (!session || !p) return;
  p.plan.routes[session.id] = $<HTMLSelectElement>('swap').value;
  savePlan(p.plan); openSession(p, session);
};
$('done').onchange = () => {
  const { session, plan: p } = current ?? {};
  if (!session || !p) return;
  p.plan.done = p.plan.done.filter(d => d !== session.id);
  if (input('done').checked) p.plan.done.push(session.id);
  savePlan(p.plan); renderList();
};

const schedule = $<HTMLDialogElement>('schedule');
let editing: Plan | undefined, resting = new Set<string>(); // days of the trip without a ride
function editPlan(plan?: Plan) {
  editing = plan;
  const trip = plan?.trip;
  resting = new Set(trip?.days ? tripDates(trip.from, trip.to).filter(d => !trip.days!.includes(d)) : []);
  $('scheduleTitle').textContent = plan ? 'Change plan' : 'New plan';
  input('planTitle').value = plan?.name ?? `FTP plan${plans.length ? ` ${plans.length + 1}` : ''}`;
  input('planStart').value = plan?.start ?? today();
  $<HTMLSelectElement>('planRides').value = String(plan?.rides ?? 4);
  input('tripName').value = trip?.name ?? ''; input('tripFrom').value = trip?.from ?? ''; input('tripTo').value = trip?.to ?? '';
  $('scheduleError').textContent = ''; $('planRemove').hidden = !plan;
  renderTripDays();
  schedule.showModal();
}
/** Every day of a trip, if it lasts two months at most. */
function tripDates(from: string, to: string) {
  const dates: string[] = [];
  for (let d = from; from && d <= to && dates.length < 62; d = addDays(d, 1)) dates.push(d);
  return dates;
}
function renderTripDays() {
  const dates = tripDates(input('tripFrom').value, input('tripTo').value);
  $('tripDays').hidden = !dates.length;
  $('tripDays').querySelector('div')!.replaceChildren(...dates.map(d => {
    const label = document.createElement('label'), box = document.createElement('input');
    box.type = 'checkbox'; box.checked = !resting.has(d);
    box.onchange = () => { if (box.checked) resting.delete(d); else resting.add(d); };
    label.append(box, ` ${day(d, LONG_DAY)}`);
    return label;
  }));
}
$('tripFrom').onchange = $('tripTo').onchange = renderTripDays;
$('newPlan').onclick = () => editPlan();
$('changePlan').onclick = () => editPlan(chosen?.plan);
$('scheduleCancel').onclick = () => schedule.close();
$('planRemove').onclick = async () => {
  if (!editing || !confirm(`Delete the plan “${editing.name}”? Your rides stay in the history.`)) return;
  const { id } = editing;
  schedule.close(); chosen = undefined; select(undefined);
  await sendPlan(id, { method: 'DELETE' });
  await loadPlans(); renderList();
};
$('scheduleForm').onsubmit = async e => {
  e.preventDefault();
  const start = input('planStart').value, name = input('tripName').value.trim(), from = input('tripFrom').value, to = input('tripTo').value || from;
  const problem = !name && !from && !to ? '' : !from ? 'Enter the first day of the trip, or leave all of it empty.' : to < from ? 'The trip ends before it starts.' : from <= start ? 'The trip has to start after the plan.' : '';
  $('scheduleError').textContent = problem;
  if (problem) return;
  const plan: Plan = { id: editing?.id ?? newId(), name: input('planTitle').value.trim() || 'FTP plan', start, rides: +$<HTMLSelectElement>('planRides').value as PlanSettings['rides'],
    ...(from && { trip: { name, from, to, days: tripDates(from, to).filter(d => !resting.has(d)) } }), done: editing?.done ?? [], routes: editing?.routes ?? {} };
  schedule.close(); notice('');
  await savePlan(plan);
  choose({ plan, weeks: buildPlan(plan) }); // found again by its id
  await loadPlans(); select(undefined);
};

// ---------- Ride ----------
let ride: Ride | null = null, wakeLock: WakeLockSentinel | null | undefined = null;

async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not essential */ }
  if (!ride) wakeLock?.release();
}
document.addEventListener('visibilitychange', () => { if (ride && !document.hidden) keepAwake(); });

$('start').onclick = () => {
  if (!current) return;
  const { route, session } = current;
  const steps = route ? [] : parseWorkout(current.text);
  ride = {
    name: current.name || 'Untitled', ftp: settings.ftp, hold: session?.hold, test: current.test, session: session && current.plan && sessionKey(current.plan.plan, session),
    engine: route ? new RouteRide(route, settings.mass, (+input('startAt').value || 0) * 1000) : new Engine(steps, settings.ftp), match: new PowerMatch(), paused: false,
    last: performance.now(), sent: null, sentAt: 0, samples: [], trace: [], heartTrace: [], recent: [], recordedAt: 0, startAt: 0, left: null,
    y: route ? (drawRoute(graph('graph'), route), () => 0) : drawWorkout(graph('graph'), steps, settings.ftp),
    line: svg('polyline', { class: 'actual' }),
    now: svg('line', { class: 'now', y1: 0, y2: 100 }),
  };
  if (ride.engine instanceof RouteRide) ride.startAt = ride.engine.distance;
  $('graph').append(ride.line, ride.now);
  $('powerChart').hidden = $('heartChart').hidden = true; $('axis').replaceChildren();
  $('heartTitle').textContent = route ? 'Heart rate since the start, bpm' : 'Heart rate, bpm';
  $('rideName').textContent = current.name; badge('nowKind', kindOf(current));
  $('back').hidden = !!route || !!current.test; $('skip').hidden = !!route; $('holdBox').hidden = !session?.hold;
  $('skip').textContent = current.test ? 'I’m done, cool down' : 'Skip block';
  $('easier').textContent = route ? 'Easier gear' : '−5%';
  $('harder').textContent = route ? 'Harder gear' : '+5%';
  $('library').hidden = true; $('ride').hidden = false; input('ftp').disabled = true;
  drawGauge(settings.ftp, session?.hold);
  $('speedBox').hidden = !route;
  $('mapBox').hidden = !route?.path;
  if (route?.path) { mapIn('map').show(route.path); mapIn('map').showAll(); }
  notice(isLocked() ? LOCKED : ''); setPaused(false); trainer.start(); keepAwake(); tick();
};

function setPaused(paused: boolean) {
  if (!ride) return;
  ride.paused = paused; ride.last = performance.now();
  $('pause').textContent = paused ? 'Resume' : 'Pause';
  if (!paused) wakeAll();
}

function send(r: Ride, command: number, now: number, write: () => Promise<void>) {
  if (trainer.status !== 'on') return;
  r.sent = command; r.sentAt = now;
  write().catch(e => {
    r.sent = null; // try again on a later tick
    if (ride === r && trainer.status === 'on') notice((e as Error).message);
  });
}

function tick() {
  if (!ride) return;
  const now = performance.now(), dt = (now - ride.last) / 1000, { engine } = ride;
  ride.last = now;
  if (dt > 5 && !ride.paused) { setPaused(true); notice('The computer was asleep, so the ride is paused.'); }

  const power = powerSensor.power ?? trainer.power, cadence = powerSensor.cadence ?? trainer.cadence;
  if (!ride.paused) {
    if (engine instanceof RouteRide) engine.advance(dt, Math.max(0, power ?? 0));
    else engine.advance(dt);
    if (powerSensor.power !== null && trainer.power !== null) ride.match.update(powerSensor.power, trainer.power, dt);
    if (now - ride.recordedAt >= 990) {
      ride.recordedAt = now;
      ride.samples.push({ t: Date.now(), power: Math.max(0, Math.round(power ?? 0)), cadence: cadence === null ? null : Math.round(cadence), heart: heart.heart,
        ...(engine instanceof RouteRide && { altitude: engine.altitude, distance: engine.distance - ride.startAt }),
        ...(engine instanceof Engine && engine.target !== null && { target: Math.round(engine.target) }) });
      if (engine instanceof Engine) ride.trace.push([engine.elapsed, power ?? 0]);
      ride.heartTrace.push([engine instanceof RouteRide ? ride.samples.length : engine.elapsed, heart.heart]);
      // Simulates the rest of the route, with the power of this ride on similar slopes.
      if (engine instanceof RouteRide && ride.samples.length >= 30 && ride.samples.length % 10 === 0) {
        const { startAt } = ride;
        ride.left = timeLeft(engine, powerBySlope(ride.samples.map(s => ({ slope: slopeAt(engine.route, startAt + s.distance!), power: s.power }))));
      }
      renderLive(ride);
      if (ride.samples.length % 10 === 0) keep(ride);
    }
    if (engine.finished) return finish();
  }

  if (engine instanceof RouteRide) {
    const realRatio = settings.ring / COG;
    const wheelSpeed = trainer.speed ?? (cadence ?? 0) / 60 * realRatio * WHEEL;
    const slope = ride.paused ? 0 : trainerSlope(engine.slope, engine.gear, realRatio, wheelSpeed, engine.mass);
    const command = Math.round(slope * 1000); // steps of 0.1%
    // Repeated now and then in case the trainer dropped one.
    if ((command !== ride.sent && now - ride.sentAt >= 1000) || now - ride.sentAt >= 5000)
      send(ride, command, now, () => trainer.setSlope(command / 1000));
    renderRide(ride, power, cadence);
    return;
  }
  const target = ride.paused ? EASY_WATTS : engine.target ?? EASY_WATTS;
  const command = Math.round(!ride.paused && settings.match && powerSensor.power !== null ? ride.match.command(target) : target);
  if (command !== ride.sent && now - ride.sentAt >= 1000) send(ride, command, now, () => trainer.setTarget(command));
  renderRide(ride, power, cadence);
}

function renderRide(ride: Ride, power: number | null, cadence: number | null) {
  const { engine, recent } = ride;
  if (power === null) recent.length = 0; else recent.push(power);
  if (recent.length > 12) recent.shift(); // 3 s average
  renderGauge(recent.length ? Math.round(recent.reduce((a, b) => a + b) / recent.length) : null, ride.ftp);
  $('cadence').textContent = String(cadence === null ? '–' : Math.round(cadence));
  $('heartBox').hidden = heart.status === 'off' || heart.status === 'waiting';
  $('bpm').textContent = String(heart.heart ?? '–');
  const seconds = ride.samples.length, average = averages(ride.samples), work = ride.samples.reduce((sum, s) => sum + s.power, 0) / 1000;
  const mean = (id: string, value: number | string | null) => { $(id).textContent = value === null ? '' : `Average ${value}`; };
  mean('powerMean', average.power); mean('cadenceMean', average.cadence); mean('heartMean', average.heart);
  $('burned').textContent = String(burned(work)); mean('burnedMean', seconds ? `${burned(work / seconds * 3600)}/h` : null);
  $('numbers').style.setProperty('--count', String($('numbers').querySelectorAll(':scope > :not([hidden])').length));
  if (engine instanceof RouteRide) {
    $('target').textContent = percent(engine.slope);
    $('bias').textContent = 'Slope, %';
    $('remaining').textContent = String(engine.gear + 1);
    $('remainingLabel').textContent = `Gear of ${GEARS.length}`;
    $('speed').textContent = (ride.paused ? 0 : engine.speed * 3.6).toFixed(1);
    mean('speedMean', seconds ? ((engine.distance - ride.startAt) / seconds * 3.6).toFixed(1) : null);
    const left = engine.length - engine.distance, ahead = Math.min(500, left);
    if (ride.hold) renderHold(ride, ride.hold);
    const planned = ride.hold ? ride.hold.minutes * 60 - seconds : 0;
    $('next').textContent = ride.paused ? 'Paused' : (ride.hold ? planned > 0 ? `${time(planned)} of your plan to go · ` : 'Planned time done, so end the ride whenever you like · ' : '') + (ahead < 100 ? 'Almost there'
      : `Next ${Math.round(ahead)} m average ${percent(slopeAt(engine.route, engine.distance + ahead / 2, ahead))}%`);
    const climbed = Math.round(ascent(engine.route, ride.startAt, engine.distance)), climb = Math.round(ascent(engine.route, ride.startAt));
    $('clock').textContent = [`${km(engine.distance)} of ${km(engine.length)}`, `${Math.round(engine.altitude)} m altitude`, `${climbed} m climbed, ${climb - climbed} m to go`,
      `${time(seconds)} ridden${ride.left === null ? '' : `, ${roughly(ride.left)} to go`}`].join(' · ');
    ride.now.setAttribute('x1', String(engine.distance)); ride.now.setAttribute('x2', String(engine.distance));
    if (engine.route.path) mapIn('map').move(engine.distance);
    return;
  }
  const p = engine.position;
  if (!p) return;
  $('remainingLabel').textContent = 'Left in block';
  $('target').textContent = String(Math.round(engine.target ?? 0));
  $('bias').textContent = engine.bias === 1 ? 'Target, W' : `Target, W (${Math.round(engine.bias * 100)}%)`;
  $('remaining').textContent = time(Math.ceil(p.remaining));
  const next = engine.steps[p.index + 1];
  $('next').textContent = ride.paused ? 'Paused' : next ? `Next: ${formatStep(next)}` : 'Last block';
  $('clock').textContent = `${time(engine.elapsed)} of ${time(engine.duration)}`;
  const watts = smooth(ride.trace.map(([, w]) => w), powerWindow(engine.duration));
  ride.line.setAttribute('points', ride.trace.map(([x], i) => `${x.toFixed(1)},${Math.max(0, ride.y(watts[i]!)).toFixed(1)}`).join(' '));
  ride.now.setAttribute('x1', String(engine.elapsed)); ride.now.setAttribute('x2', String(engine.elapsed));
}

/** Compares the last half minute with the power to hold, so that single surges don't matter. */
function renderHold({ samples, ftp }: Ride, hold: Hold) {
  const power = averages(samples.slice(-30)).power, f = (power ?? 0) / ftp, state = samples.length < 30 ? '' : f > hold.high ? 'Ease off' : f < hold.low ? 'Push a little' : 'Good';
  $('hold').textContent = range(hold, ftp);
  $('holdBox').dataset.state = state === 'Good' ? 'good' : state && 'off';
  $('holdHelp').textContent = state;
}

/** Workouts share the time axis of the blocks above, which already show the power. Routes show the time ridden, as minutes would vanish on a distance axis. */
function renderLive({ engine, heartTrace, samples }: Ride) {
  const route = engine instanceof RouteRide, width = route ? Math.max(300, samples.length) : engine.duration;
  const watts = route ? smooth(samples.map(s => s.power), powerWindow(samples.length)) : [];
  drawLive('powerChart', watts.map((w, i) => [i + 1, w]), width, true);
  drawLive('heartChart', heartTrace, width);
  $('axis').innerHTML = timeAxis(width, time);
}
function drawLive(id: string, trace: [number, number | null][], width: number, fromZero = false) {
  const path = linePath(trace, fromZero), part = (s: string) => $(id).querySelector(s)!;
  $(id).hidden = !path;
  if (!path) return;
  part('svg').setAttribute('viewBox', `0 0 ${width} 100`);
  part('path').setAttribute('d', path.d);
  part('.grid').innerHTML = gridLines(path.low, path.high, path.y);
}

/** A copy in the browser, in case the page or the computer stops halfway. */
function keep(r: Ride) {
  const file = rideFile(r.name, r.ftp, r.samples, { ...(r.session && { session: r.session }), ...(r.test && { test: r.test }) });
  if (!past.keep(file)) notice('This browser could not keep a copy of the ride. It will still be saved at the end.');
  return file;
}

async function finish() {
  if (!ride) return;
  const done = ride;
  ride = null;
  (done.engine instanceof RouteRide ? trainer.setSlope(0) : trainer.setTarget(EASY_WATTS)).catch(() => {});
  wakeLock?.release();
  lastActive = performance.now();
  for (const s of sensors) if (s.status === 'lost') s.release(); // no longer worth chasing
  $('library').hidden = false; $('ride').hidden = true; input('ftp').disabled = false;
  if (!done.samples.length) { select(current); return; }
  const file = keep(done);
  openFile(file);
  let error = '';
  try { await past.save(file); }
  catch { error = `The ride could not be written to a file. ${past.keep(file) ? 'It is kept in this browser, and the app tries again when you reload it.' : 'Export it now, or it will be lost.'}`; }
  if (view === 'history') await refreshHistory();
  if (error) notice(error); else await syncRide(file);
}

// ---------- History ----------
async function refreshHistory() {
  const { rides: found, error } = await past.list();
  rides = found;
  if (error) notice(error);
  if (view === 'history') renderList();
  if (view === 'plan' && !ride) { renderList(); if (current) renderSession(current); }
}
async function openHistory() {
  view = 'history';
  $('editor').hidden = true; $('detail').hidden = !opened;
  renderList();
  await refreshHistory();
  if (view === 'history' && !opened && rides.length) await openRide(rides[0].id);
}
async function openRide(id: string) {
  try {
    const file = await past.get(id);
    if (view === 'history' && !ride) openFile(file);
  } catch (e) { notice((e as Error).message); }
}
/** A small “i” that explains something on hover, focus or tap. */
function info(text: string) {
  const box = document.createElement('span'), b = document.createElement('button'), tip = document.createElement('span');
  box.className = 'info'; b.type = 'button'; b.textContent = 'i';
  b.setAttribute('aria-label', 'How this is calculated'); b.setAttribute('aria-describedby', 'infoTip');
  tip.id = 'infoTip'; tip.role = 'tooltip'; tip.textContent = text;
  b.onkeydown = e => { if (e.key === 'Escape') b.blur(); };
  box.append(b, tip);
  return box;
}
function openFile(r: RideFile) {
  view = 'history'; opened = r;
  $('editor').hidden = true; $('detail').hidden = false; $('exportHelp').textContent = '';
  $('rideTitle').textContent = r.name; badge('rideKind', r.kind);
  $('rideDate').textContent = `${date(r.start, { dateStyle: 'full', timeStyle: 'short' })}${simulate ? ' · simulated' : ''}`;
  const stats: [string, string | null][] = [
    ['Time', time(r.seconds)],
    ['Distance', r.distance === undefined ? null : km(r.distance)],
    ['Climbed', r.climbed === undefined ? null : `${r.climbed} m`],
    ['Average power', `${r.power} W`], ['Highest power', `${r.maxPower} W`],
    ['Mechanical work', `${r.work} kJ`], ['Burned (active)', `${burned(r.work)} kcal`],
    ['Average cadence', r.cadence === null ? null : `${r.cadence} rpm`],
    ['Average heart rate', r.heart === null ? null : `${r.heart} bpm`],
    ['Highest heart rate', r.maxHeart === null ? null : `${r.maxHeart} bpm`],
  ];
  $('stats').replaceChildren(...stats.filter(([, v]) => v !== null).map(([k, v]) => {
    const div = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k; dd.textContent = v;
    if (k.startsWith('Burned')) dt.append(' ', info(`An estimate. Your body turns only about 24% of the energy it burns into pedalling; the rest becomes heat. So ${r.work} kJ of mechanical work ÷ 24% ÷ 4.184 kJ per kcal ≈ ${v}. What your body burns at rest is not counted. The 24% differs between riders, usually by a few points.`));
    div.append(dt, dd);
    return div;
  }));
  renderResult(r);
  renderUpload();
  const window = powerWindow(r.seconds), watts = new Map(smooth(r.samples.map(s => s.power), window).map((w, i) => [r.samples[i], w]));
  drawCharts($('charts'), r.samples, [
    ...(r.kind === 'route' ? [{ label: 'Altitude', unit: 'm', color: 'var(--route)', value: (s: Sample) => s.altitude }] : []),
    { label: `Power (${window} s average)`, unit: 'W', color: 'var(--accent)', fromZero: true, value: s => watts.get(s), target: s => s.target },
    { label: 'Heart rate', unit: 'bpm', color: '#cf3d3d', value: s => s.heart || null },
  ], time);
  renderList();
}
function renderResult(r: RideFile) {
  const result = r.test ? rampResult(r.samples) : null;
  $('result').hidden = !result;
  if (!result) return;
  const { best, ftp } = result, change = ftp - r.ftp, valid = ftp >= 50 && ftp <= 600;
  $('resultText').textContent = `Your FTP from this test: ${ftp} W. That is 75% of your best minute, ${best} W${change ? `, and ${Math.abs(change)} W ${change > 0 ? 'more' : 'less'} than you had set` : ''}.`;
  $('useFTP').hidden = !valid || ftp === settings.ftp;
  $('useFTP').textContent = `Use ${ftp} W as FTP`;
  $('useFTP').onclick = () => { setFTP(ftp); renderResult(r); };
}
$('deleteRide').onclick = async () => {
  if (!opened || !confirm(`Delete “${opened.name}” from ${date(opened.start, { dateStyle: 'long', timeStyle: 'short' })}? This cannot be undone.${opened.intervals ? ' The copy on Intervals.icu stays.' : ''}`)) return;
  try { await past.delete(opened.id); } catch (e) { notice((e as Error).message); return; }
  opened = undefined;
  await openHistory();
};

// ---------- Intervals.icu ----------
let account: Account = { connected: false };
const uploading = new Set<string>();

function renderUpload() {
  if (!opened) return;
  const { id, intervals: there } = opened;
  $('upload').hidden = simulate || !!there;
  button('upload').disabled = uploading.has(id);
  $('upload').textContent = uploading.has(id) ? 'Uploading…' : 'Upload to Intervals.icu';
  $('uploaded').hidden = !there;
  $('uploaded').textContent = 'View on Intervals.icu';
  $<HTMLAnchorElement>('uploaded').href = typeof there === 'string' ? `https://intervals.icu/activities/${encodeURIComponent(there)}` : 'https://intervals.icu/';
}
function renderAccount() {
  $('intervals').textContent = account.connected ? 'Intervals.icu: connected' : 'Connect Intervals.icu';
  $('accountNew').hidden = $('accountGo').hidden = account.connected;
  $('disconnect').hidden = $('accountInfo').hidden = !account.connected;
  $('accountName').textContent = `Connected as ${account.name}.`;
  input('auto').checked = !!account.auto;
}
async function upload(id: string) {
  if (uploading.has(id)) return;
  uploading.add(id); renderUpload();
  try {
    const there = await intervals.upload(id);
    for (const r of [opened, ...rides]) if (r?.id === id) r.intervals = there;
  } finally { uploading.delete(id); renderUpload(); }
}
async function syncRide(r: Summary) {
  if (simulate || !isDue(r, account)) return;
  try { await upload(r.id); }
  catch (e) { if (!ride) notice(`The ride is saved, but not on Intervals.icu yet: ${(e as Error).message} The app tries again when you reload it.`); }
}
/** Sends rides that could not be uploaded earlier, one at a time. */
async function syncAll() {
  for (const r of (await past.list()).rides) if (isDue(r, account)) await upload(r.id);
}
const accountDialog = $<HTMLDialogElement>('account');
const openAccount = () => { $('accountError').textContent = ''; input('key').value = ''; renderAccount(); accountDialog.showModal(); };
$('intervals').onclick = openAccount;
$('accountClose').onclick = () => accountDialog.close();
$('accountForm').onsubmit = async e => {
  e.preventDefault();
  const key = input('key').value.trim();
  if (!key) { $('accountError').textContent = 'Paste the API key first.'; return; }
  button('accountGo').disabled = true; $('accountError').textContent = '';
  try { account = await intervals.connect(key); input('key').value = ''; renderAccount(); }
  catch (err) { $('accountError').textContent = (err as Error).message; }
  button('accountGo').disabled = false;
};
$('auto').onchange = async () => {
  $('accountError').textContent = ''; input('auto').disabled = true;
  try { account = await intervals.setAuto(input('auto').checked); }
  catch (err) { $('accountError').textContent = (err as Error).message; }
  input('auto').disabled = false; renderAccount();
};
$('disconnect').onclick = async () => {
  try { account = await intervals.disconnect(); renderAccount(); }
  catch (err) { $('accountError').textContent = (err as Error).message; }
};
$('upload').onclick = async () => {
  if (!opened) return;
  if (!account.connected) return openAccount();
  notice('');
  try { await upload(opened.id); } catch (e) { notice((e as Error).message); }
};

function saveFile(blob: Blob, extension: string) {
  const url = URL.createObjectURL(blob), name = `ride-${opened!.id}.${extension}`;
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}
const download = (extension: string, encode: (samples: Sample[]) => BlobPart) =>
  saveFile(new Blob([encode(opened!.samples)], { type: 'application/octet-stream' }), extension);
$('saveTCX').onclick = () => { download('tcx', exportTCX); };
// Files, because direct uploads need a paid Strava API app, and Garmin's personal API is reported to be read-only.
function exportTo(site: string, page: string) {
  const name = download('fit', exportFIT);
  open(page, '_blank', 'noopener');
  return `Saved ${name} to your downloads. Choose it on the ${site} page that just opened.`;
}
$('toGarmin').onclick = () => { $('exportHelp').textContent = exportTo('Garmin Connect', 'https://connect.garmin.com/modern/import-data'); };

// Two buttons, because browsers stop a second download from the same click.
const strava = $<HTMLDialogElement>('strava'), picture = $<HTMLCanvasElement>('picture');
$('toStrava').onclick = () => {
  if (!opened) return;
  drawPicture(picture, opened, date(opened.start, { dateStyle: 'long' }), time);
  $('stravaHelp').textContent = '';
  strava.showModal();
};
$('savePicture').onclick = () => picture.toBlob(blob => {
  $('stravaHelp').textContent = blob ? `Saved ${saveFile(blob, 'png')} to your downloads.` : 'The picture could not be saved.';
}, 'image/png');
$('saveRide').onclick = () => { $('stravaHelp').textContent = exportTo('Strava', 'https://www.strava.com/upload/select'); };
$('stravaClose').onclick = () => strava.close();

const act = (f: (ride: Ride) => void) => () => { if (ride) { f(ride); if (ride.engine.finished) finish(); else tick(); } };
/** A new gear should be felt at once, so it skips the wait between commands. */
const shift = (r: Ride, by: number) => { if (r.engine instanceof RouteRide) { r.engine.shift(by); r.sentAt = 0; } };
const controls = {
  pause: act(ride => { notice(''); setPaused(!ride.paused); }),
  skip: act(ride => {
    if (ride.engine instanceof Engine && ride.test) ride.engine.skipToLast();
    else if (ride.engine instanceof Engine) ride.engine.skip(); else shift(ride, 1);
  }),
  back: act(ride => {
    const { engine } = ride;
    if (engine instanceof RouteRide) return shift(ride, -1);
    engine.back(); ride.trace = ride.trace.filter(([x]) => x <= engine.elapsed);
  }),
  easier: act(ride => { if (ride.engine instanceof Engine) ride.engine.bias -= 0.05; else shift(ride, -1); }),
  harder: act(ride => { if (ride.engine instanceof Engine) ride.engine.bias += 0.05; else shift(ride, 1); }),
};
for (const [id, f] of Object.entries(controls)) $(id).onclick = f;
$('end').onclick = () => { if (confirm('End this ride?') && ride) finish(); };
const keys: Record<string, keyof typeof controls> = { ' ': 'pause', ArrowRight: 'skip', ArrowLeft: 'back', ArrowDown: 'easier', ArrowUp: 'harder' };
addEventListener('keydown', e => {
  if (!ride || !keys[e.key] || e.metaKey || e.ctrlKey || e.altKey) return;
  e.preventDefault();
  if (!e.repeat) controls[keys[e.key]]();
});
addEventListener('beforeunload', e => { if (ride) { if (ride.samples.length) keep(ride); e.preventDefault(); } });

new Worker(new URL('./ticker.ts', import.meta.url), { type: 'module' }).onmessage = () => { rest(); tick(); };
await loadPlans();
if (chosen) { show('plan'); refreshHistory(); } else show('route'); // the history shows what is done

for (const key of simulate ? ['lastSimulatedRide'] : ['lastRide']) { // from before there was a history
  const samples = load<Sample[]>(key, []);
  if (!samples.length || past.keep(rideFile('Ride', settings.ftp, samples))) localStorage.removeItem(key);
}
const flushed = past.flush().catch(() => {}); // they still show in the history, and are tried again next time
renderAccount();
if (!simulate) (async () => {
  account = await intervals.status(); renderAccount();
  await flushed;
  if (account.connected) await syncAll();
})().catch(e => { if (account.connected && !ride) notice(`Not all rides are on Intervals.icu yet: ${e.message}`); });

const added = load<string[]>('includedRoutes', []); // each is added once, so deleting it sticks
const withoutPath = (via: string) => workouts.filter(w => w.route && !w.route.path && w.via === via); // from before the map showed streets
const missing = LIBRARY.filter(r => !added.includes(r.id) || withoutPath(r.via).length);
if (missing.length) {
  const loaded = await Promise.allSettled(missing.map(({ id }) => included(id)));
  loaded.forEach((file, i) => {
    if (file.status === 'rejected') return; // tried again next time
    const { id, via } = missing[i], { name, route } = file.value;
    for (const w of withoutPath(via)) w.route = route;
    if (added.includes(id)) return;
    added.push(id);
    if (id === 'sella-ronda' && load('hasSellaRonda', false)) { // added by an older version, with other heights
      const old = workouts.find(w => w.route && w.via?.startsWith('Corvara → Passo Gardena'));
      if (old) Object.assign(old, { route, via });
      return;
    }
    workouts.push({ id: newId(), name, text: '', route, via });
  });
  if (saveWorkouts()) save('includedRoutes', added);
  if (view === 'route' && !current) show('route'); // the first visit starts without any
  else { renderList(); renderEditor(); }
}
