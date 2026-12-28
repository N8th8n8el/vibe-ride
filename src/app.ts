import { parseWorkout, convertZWO, totalDuration, stepWatts, formatStep, Engine, PowerMatch, exportTCX, type Sample, type Step } from './core.ts';
import { exportFIT } from './fit.ts';
import { drawCharts, gridLines, linePath, powerWindow, slopeColor, smooth, timeAxis, zoneColor } from './chart.ts';
import { routeMap } from './map.ts';
import { drawPicture } from './picture.ts';
import { averages, burned, History, intervals, isDue, rideFile, type Account, type Kind, type RideFile, type Summary } from './history.ts';
import { Trainer, PowerSensor, Shifter, HeartSensor, simulated } from './devices.ts';
import { altitudeAt, ascent, buildRoute, COG, GEARS, parseGPX, routeLength, RouteRide, powerBySlope, slopeAt, timeLeft, trainerSlope, WHEEL, type Point, type Route } from './route.ts';
import { LIBRARY } from './library.ts';
import { addElevation, planRoute } from './routing.ts';
import { createCoach } from './coach/coach.ts';
import { coachWorkout, paceFor, routeCourse, workoutCourse } from './coach/course.ts';
import './style.css';

/** A workout, or a route when `route` is set. */
interface Workout { id: string; name: string; text: string; route?: Route; via?: string }
interface Ride {
  name: string; ftp: number;
  engine: Engine | RouteRide; match: PowerMatch; paused: boolean;
  last: number; sent: number | null; sentAt: number; recordedAt: number;
  samples: Sample[]; trace: [number, number][]; heartTrace: [number, number | null][]; recent: number[];
  /** Where the coach's road is and how fast it goes by. Missing without a coach. */
  road?: () => { distance: number; speed: number };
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
const settings = { ftp: 215, match: true, mass: 87, ring: 32, coach: true, ...load('settings', {}) };
if (!load('ftp215', false)) { // moves browsers off the old default of 200 once, so a later choice of 200 sticks
  if (settings.ftp === 200) settings.ftp = 215;
  if (save('settings', settings)) save('ftp215', true);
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
let current: Workout | undefined = workouts[0];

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
const percent = (s: number) => (s * 100).toFixed(1).replace('-', '−').replace('−0.0', '0.0');

// ---------- Devices ----------
const BRAVE_HELP = 'Brave turns Web Bluetooth off by default. Open this page in Chrome, or enable brave://flags/#brave-web-bluetooth-api and restart Brave.';
const simulate = new URLSearchParams(location.search).has('simulate');
const past = new History(simulate); // simulated rides are kept apart from real ones
$('simulate').textContent = simulate ? 'Exit simulation' : 'Simulate';
$('simulate').onclick = () => { location.search = simulate ? '' : 'simulate'; };
const { trainer, powerSensor, shifter, heart } = simulate ? simulated() : { trainer: new Trainer(), powerSensor: new PowerSensor(), shifter: new Shifter(), heart: new HeartSensor() };

const sensors = [trainer, powerSensor, shifter, heart];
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

const known: Record<string, string> = load('devices', {}); // which device was last used for what
if (known.pedals) { known.powerSensor ??= known.pedals; delete known.pedals; } // its earlier name
for (const [id, label, sensor] of [['trainer', 'trainer', trainer], ['powerSensor', 'power sensor', powerSensor], ['shifter', 'Zwift Click', shifter], ['heart', 'heart rate sensor', heart]] as const) {
  const b = button(id);
  const render = () => {
    b.dataset.status = sensor.status;
    b.textContent = { off: `Connect ${label}`, waiting: `Waiting for ${sensor.name}…`, connecting: `Connecting ${sensor.name}…`, on: sensor.name, lost: `Reconnecting ${sensor.name}…`, asleep: `Reconnect ${sensor.name}` }[sensor.status];
    b.title = sensor.status === 'asleep' ? 'Disconnected to save its battery. Click to reconnect all sensors.'
      : id === 'powerSensor' && sensor.status === 'off' ? 'Optional, such as power pedals. Without one, the trainer\'s own power meter is used.' : '';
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
shifter.addEventListener('shift', e => {
  if (!ride) return;
  controls[(e as CustomEvent<number>).detail > 0 ? 'harder' : 'easier']();
});
shifter.addEventListener('locked', () => notice('This Zwift Click controller is locked by Zwift. If yours is a pair, connect the other one.'));
if (!simulate && !navigator.bluetooth) notice('brave' in navigator ? BRAVE_HELP : 'This browser has no Web Bluetooth. Open this page in Chrome or Edge.');

// Browsers only return devices from an earlier visit when this setting is on.
const canResume = !!navigator.bluetooth?.getDevices;
$('autoHelp').hidden = simulate || !navigator.bluetooth || canResume;
$('autoHelp').onclick = () => notice(`To connect automatically, open ${'brave' in navigator ? 'brave' : 'chrome'}://flags/#enable-web-bluetooth-new-permissions-backend, choose Enabled and restart the browser. Then connect each device here once more.`);
if (!simulate && canResume) navigator.bluetooth.getDevices().then(devices => {
  for (const [id, sensor] of Object.entries({ trainer, powerSensor, shifter, heart })) {
    const device = devices.find(d => d.id === known[id]);
    if (device) (sensor as Trainer).resume(device);
  }
}).catch(() => {}); // connecting by hand still works

// ---------- Library and editor ----------
type View = Kind | 'history';
const HELP: Record<Kind, string> = {
  workout: 'The trainer sets the power. The Zwift Click or ↑ ↓ change it by 5%.',
  route: 'The trainer follows the slope. You shift gears with the Zwift Click or ↑ ↓.',
};
const kindOf = (w: Workout): Kind => w.route ? 'route' : 'workout';
function badge(id: string, kind: Kind) { $(id).dataset.kind = kind; $(id).textContent = kind === 'route' ? 'Route' : 'Workout'; }
let view: View = 'workout';
let rides: Summary[] = [], opened: RideFile | undefined;

function renderList() {
  for (const b of document.querySelectorAll<HTMLElement>('#tabs button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  $('new').hidden = view !== 'workout'; $('plan').hidden = view !== 'route'; $('create').hidden = view === 'history'; $('intervals').hidden = simulate || view !== 'history'; $('decide').hidden = view !== 'workout';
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
  const items = view === 'history'
    ? rides.map(r => item(r.name, `${r.kind === 'route' ? 'Route' : 'Workout'} · ${date(r.start, { day: 'numeric', month: 'short', year: 'numeric' })}\n${time(r.seconds)} · ${r.distance === undefined ? '' : `${km(r.distance)} · `}${r.power} W`,
      r.id === opened?.id, () => openRide(r.id)))
    : workouts.filter(w => kindOf(w) === view).map(w => {
      const { steps } = w.route ? { steps: null } : tryParse(w.text);
      return item(w.name, w.route ? `${km(routeLength(w.route))}, ${Math.round(ascent(w.route))} m up` : steps ? time(totalDuration(steps)) : 'Has an error', w === current, () => select(w));
    });
  $('list').replaceChildren(...items);
  $('empty').textContent = items.length ? '' : view === 'history' ? 'No rides yet. They appear here when you finish one.' : `No ${view}s yet.`;
  $('empty').hidden = !!items.length;
}
const date = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString('en-GB', options);

const lastOpen: Partial<Record<Kind, Workout>> = {};
function show(next: View) {
  if (next === 'history') { openHistory(); return; }
  view = next;
  const last = lastOpen[next];
  select(last && workouts.includes(last) ? last : workouts.find(w => kindOf(w) === next));
}
for (const b of document.querySelectorAll<HTMLElement>('#tabs button')) b.onclick = () => { notice(''); show(b.dataset.view as View); };

function renderEditor() {
  $('editor').hidden = !current || view === 'history';
  if (!current) return;
  const { route } = current;
  badge('kind', kindOf(current)); $('kindHelp').textContent = HELP[kindOf(current)];
  $('start').textContent = `Start ${kindOf(current)}`;
  $('routeOptions').hidden = !route;
  $('previewMap').hidden = !route?.path; $('noMap').hidden = !!route?.path;
  $('text').hidden = $('error').hidden = document.querySelector<HTMLElement>('.help')!.hidden = !!route;
  button('start').disabled = trainer.status !== 'on';
  $('start').title = trainer.status === 'on' ? '' : 'Connect the trainer first';
  if (route) {
    drawRoute(graph('preview'), route);
    if (route.path) { mapIn('previewMap').show(route.path); mapIn('previewMap').move((+input('startAt').value || 0) * 1000); }
    let steepest = 0;
    for (let d = 0; d < routeLength(route); d += 50) steepest = Math.max(steepest, slopeAt(route, d, 100));
    $('summary').textContent = `${km(routeLength(route))} · ${Math.round(ascent(route))} m of climbing · steepest 100 m: ${percent(steepest)}%`;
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
  if (w) lastOpen[view = kindOf(w)] = w;
  $('detail').hidden = true;
  input('name').value = w?.name ?? '';
  $<HTMLTextAreaElement>('text').value = w?.text ?? '';
  renderList(); renderEditor();
}
function add(name: string, text: string, extra: Partial<Workout> = {}) {
  const w: Workout = { id: newId(), name, text, ...extra };
  workouts.push(w); saveWorkouts(); select(w);
}

$('name').oninput = () => { if (!current) return; current.name = input('name').value; saveWorkouts(); renderList(); };
$('text').oninput = () => { if (!current) return; current.text = $<HTMLTextAreaElement>('text').value; saveWorkouts(); renderList(); renderEditor(); };
$('new').onclick = () => { add('New workout', '10m 50-75%\n20m 85%\n5m 60-40%\n'); input('name').select(); };
$('coachPlan').onclick = () => {
  const minutes = Math.min(Math.max(Math.round(+input('minutes').value) || 20, 1), 90);
  input('minutes').value = String(minutes);
  const { name, text } = coachWorkout(minutes);
  add(name, text);
};
$('delete').onclick = () => {
  if (!current || !confirm(`Delete “${current.name}”?`)) return;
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
$('ftp').onchange = () => {
  settings.ftp = Math.min(Math.max(Math.round(+input('ftp').value) || 215, 50), 600);
  input('ftp').value = String(settings.ftp);
  save('settings', settings); renderEditor();
};
$('startAt').oninput = renderEditor;
for (const [id, key] of [['mass', 'mass'], ['ring', 'ring']] as const) {
  const el = input(id);
  el.value = String(settings[key]);
  el.onchange = () => {
    const v = Math.round(+el.value);
    if (v >= +el.min && v <= +el.max) { settings[key] = v; save('settings', settings); }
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

// ---------- Coach ----------
const coach = createCoach($('stage'), notice);
input('coachOn').checked = settings.coach;
$('coachOn').onchange = () => { settings.coach = input('coachOn').checked; save('settings', settings); if (ride) callCoach(ride); };
$('mute').onclick = () => {
  coach.muted = !coach.muted;
  $('mute').setAttribute('aria-pressed', String(coach.muted)); $('mute').textContent = coach.muted ? 'Unmute coach' : 'Mute coach';
};
function slackOff(on: boolean) {
  if ('effort' in trainer) trainer.effort = on ? 0.35 : 1;
  $('slack').setAttribute('aria-pressed', String(on)); $('slack').textContent = on ? 'Try again' : 'Slack off';
}
$('slack').onclick = () => slackOff($('slack').getAttribute('aria-pressed') !== 'true');

/** Brings the coach into a ride, or sends him away, as the switch says. */
function callCoach(r: Ride) {
  const { engine } = r;
  $('stage').hidden = $('mute').hidden = !settings.coach; $('slack').hidden = !simulate || !settings.coach; slackOff(false);
  r.road = undefined; coach.leave();
  if (!settings.coach) return;
  if (engine instanceof RouteRide) {
    r.road = () => ({ distance: engine.distance, speed: engine.speed });
    coach.start(routeCourse(engine.route));
  } else {
    const course = workoutCourse(engine.steps, r.ftp);
    r.road = () => ({ distance: course.distanceAt(engine.elapsed), speed: course.distanceAt(engine.elapsed + 1) - course.distanceAt(engine.elapsed) });
    coach.start(course);
  }
}

/** Tells the coach how it is going, and shows the pace he asks for. */
function report(r: Ride, dt: number, cadence: number | null) {
  if (!r.road) return;
  const { engine, recent } = r, route = engine instanceof RouteRide, block = route ? null : engine.position;
  const pace = route ? paceFor(engine.slope, r.ftp, engine.mass) : engine.target ?? EASY_WATTS;
  const power = recent.length ? recent.reduce((a, b) => a + b) / recent.length : null, { distance, speed } = r.road();
  $('wantedWatts').textContent = `${Math.round(pace)} W`;
  $('wanted').classList.toggle('slow', !r.paused && power !== null && power < pace * .85);
  coach.update({
    kind: route ? 'route' : 'workout', seconds: r.samples.length, paused: r.paused, power, cadence, heart: heart.heart, ftp: r.ftp, pace,
    progress: route ? (engine.distance - r.startAt) / (engine.length - r.startAt) : engine.elapsed / engine.duration, slope: route ? engine.slope : 0,
    left: route ? r.left : engine.duration - engine.elapsed,
    block: block && { index: block.index, count: (engine as Engine).steps.length, remaining: block.remaining,
      nextPace: (engine as Engine).steps[block.index + 1] ? stepWatts((engine as Engine).steps[block.index + 1], 0, r.ftp) * (engine as Engine).bias : null },
  }, distance, speed, dt);
}

// ---------- Ride ----------
let ride: Ride | null = null, wakeLock: WakeLockSentinel | null | undefined = null;

async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not essential */ }
  if (!ride) wakeLock?.release();
}
document.addEventListener('visibilitychange', () => { if (ride && !document.hidden) keepAwake(); });

$('start').onclick = () => {
  if (!current) return;
  const { route } = current;
  const steps = route ? [] : parseWorkout(current.text);
  ride = {
    name: current.name || 'Untitled', ftp: settings.ftp,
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
  $('back').hidden = $('skip').hidden = !!route;
  $('easier').textContent = route ? 'Easier gear' : '−5%';
  $('harder').textContent = route ? 'Harder gear' : '+5%';
  callCoach(ride);
  $('library').hidden = true; $('ride').hidden = false; input('ftp').disabled = true;
  $('speedBox').hidden = !route;
  $('mapBox').hidden = !route?.path;
  if (route?.path) { mapIn('map').show(route.path); mapIn('map').showAll(); }
  notice(''); setPaused(false); trainer.start(); keepAwake(); tick();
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
    renderRide(ride, power, cadence); report(ride, dt, cadence);
    return;
  }
  const target = ride.paused ? EASY_WATTS : engine.target ?? EASY_WATTS;
  const command = Math.round(!ride.paused && settings.match && powerSensor.power !== null ? ride.match.command(target) : target);
  if (command !== ride.sent && now - ride.sentAt >= 1000) send(ride, command, now, () => trainer.setTarget(command));
  renderRide(ride, power, cadence); report(ride, dt, cadence);
}

function renderRide(ride: Ride, power: number | null, cadence: number | null) {
  const { engine, recent } = ride;
  if (power === null) recent.length = 0; else recent.push(power);
  if (recent.length > 12) recent.shift(); // 3 s average
  $('power').textContent = String(recent.length ? Math.round(recent.reduce((a, b) => a + b) / recent.length) : '–');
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
    $('next').textContent = ride.paused ? 'Paused' : ahead < 100 ? 'Almost there'
      : `Next ${Math.round(ahead)} m average ${percent(slopeAt(engine.route, engine.distance + ahead / 2, ahead))}%`;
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
  const file = rideFile(r.name, r.ftp, r.samples);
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
  if (!done.samples.length) { coach.leave(); select(current); return; }
  const file = keep(done);
  coach.finish(!done.engine.finished);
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
  renderUpload();
  const window = powerWindow(r.seconds), watts = new Map(smooth(r.samples.map(s => s.power), window).map((w, i) => [r.samples[i], w]));
  drawCharts($('charts'), r.samples, [
    ...(r.kind === 'route' ? [{ label: 'Altitude', unit: 'm', color: 'var(--route)', value: (s: Sample) => s.altitude }] : []),
    { label: `Power (${window} s average)`, unit: 'W', color: 'var(--accent)', fromZero: true, value: s => watts.get(s), target: s => s.target },
    { label: 'Heart rate', unit: 'bpm', color: '#cf3d3d', value: s => s.heart || null },
  ], time);
  renderList();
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
  skip: act(ride => { if (ride.engine instanceof Engine) ride.engine.skip(); else shift(ride, 1); }),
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
select(current);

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

const included = load<string[]>('includedRoutes', []); // each is added once, so deleting it sticks
const withoutPath = (via: string) => workouts.filter(w => w.route && !w.route.path && w.via === via); // from before the map showed streets
const missing = LIBRARY.filter(r => !included.includes(r.id) || withoutPath(r.via).length);
if (missing.length) {
  const files = await Promise.allSettled(missing.map(async ({ id }) => {
    const r = await fetch(`routes/${id}.gpx`);
    if (!r.ok) throw new Error(`${id} is missing`);
    return parseGPX(await r.text());
  }));
  files.forEach((file, i) => {
    if (file.status === 'rejected') return; // tried again next time
    const { id, via } = missing[i], route = buildRoute(file.value.points);
    for (const w of withoutPath(via)) w.route = route;
    if (included.includes(id)) return;
    included.push(id);
    if (id === 'sella-ronda' && load('hasSellaRonda', false)) { // added by an older version, with other heights
      const old = workouts.find(w => w.route && w.via?.startsWith('Corvara → Passo Gardena'));
      if (old) Object.assign(old, { route, via });
      return;
    }
    workouts.push({ id: newId(), name: file.value.name, text: '', route, via });
  });
  if (saveWorkouts()) save('includedRoutes', included);
  renderList(); renderEditor();
}
