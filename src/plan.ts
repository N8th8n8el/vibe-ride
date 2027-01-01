// The training plan: about eight weeks to raise FTP, arranged around a trip. No DOM, so it all runs in tests.
//
// Two hard days a week with short intervals and threshold blocks, and everything else easy, apart from some steady
// climbs. Research behind it: 4 x 8 min (Seiler 2013), 30/15 s (Rønnestad 2015 and 2020), mostly easy riding for
// recreational riders (Rosenblat 2025).
import type { Sample } from './core.ts';
import { LIBRARY, type Terrain } from './library.ts';
import { RAMP_TEST } from './workouts.ts';

/** Dates are YYYY-MM-DD. The days of a trip are those with a ride outdoors. */
export interface PlanSettings { start: string; rides: 3 | 4 | 5; trip?: { name: string; from: string; to: string; days?: string[] } }
/** A saved plan: with the sessions ticked by hand, and the routes chosen instead, by session. */
export interface Plan extends PlanSettings { id: string; name: string; done: string[]; routes: Record<string, string> }
/** The power to hold on a route, as fractions of FTP. */
export interface Hold { low: number; high: number; minutes: number }
export interface Session {
  id: string; date: string; name: string; why: string; minutes: number;
  text?: string; test?: true;                       // a workout,
  route?: string; terrain?: Terrain; hold?: Hold;   // or a route of this kind,
  outdoors?: true;                                  // or a ride on real roads, perhaps on that route
}
export interface Week { start: string; title: string; note: string; sessions: Session[] }

// ---------- Dates ----------
const DAY = 86_400_000;
export const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const weekday = (date: string) => (new Date(date).getUTCDay() + 6) % 7; // 0 = Monday
const [TUE, WED, THU, FRI, SUN] = [1, 2, 3, 4, 6], RIDE_DAYS = [TUE, WED, FRI, SUN]; // Monday, Thursday and Saturday are free, but a fifth ride is on Thursday

// ---------- Sessions ----------
type Draft = Omit<Session, 'id' | 'date'>;

/** Sets of 30 s hard and 15 s easy, filled up with easy riding. */
function shortIntervals(sets: number, repeats: number, percent: number, minutes = 60): Draft {
  const block = `${repeats}x (30s ${percent}%, 15s 55%)`, warmUp = 12, coolDown = 6, rest = 4;
  const left = minutes * 60 - (warmUp + coolDown + rest * (sets - 1)) * 60 - sets * repeats * 45;
  return {
    name: `Short intervals ${sets}×${repeats}`, minutes,
    why: 'Raises the ceiling above your FTP. The short breaks let you spend many minutes close to your maximum. The last set should feel hard, but you should finish it.',
    text: `${warmUp}m 50-80%\n${Array(sets).fill(block).join(`\n${rest}m 50%\n`)}\n${Math.floor(left / 60)}m${left % 60 ? `${left % 60}s` : ''} 62%\n${coolDown}m 60-40%\n`,
  };
}
const threshold = (percent: number): Draft => ({
  name: `Threshold 4×8 at ${percent}%`, minutes: 60,
  why: 'Long blocks around your FTP. Of the intervals compared in one study, 4×8 minutes raised threshold power the most.',
  text: `10m 50-75%\n4x (8m ${percent}%, 3m 50%)\n6m 60-40%\n`,
});
const overUnders: Draft = {
  name: 'Over-unders 3×12', minutes: 60,
  why: 'Switches between just below and just above your FTP, so you learn to recover while still riding hard.',
  text: `10m 50-75%\n${Array(3).fill('4x (2m 95%, 1m 105%)').join('\n4m 50%\n')}\n6m 60-40%\n`,
};
const test: Draft = {
  name: 'Ramp test', minutes: 25, text: RAMP_TEST.text, test: true,
  why: 'Sets your FTP, which all other rides follow. Each minute gets harder. Keep going until you can’t, then press → to cool down.',
};
const easy = (minutes: number): Draft => ({
  name: minutes > 60 ? 'Long easy ride' : 'Easy ride', minutes, terrain: 'easy', hold: { low: .6, high: .72, minutes },
  why: 'Builds endurance without tiring you for the hard days. You should be able to talk in full sentences. Riding harder does not help here.',
});
const climb = (route: string, minutes: number, low: number, high: number): Draft => ({
  name: low > .85 ? 'Hard climb' : 'Steady climb', minutes, route, terrain: 'climb', hold: { low, high, minutes },
  why: low > .85 ? 'One long effort just below your FTP, paced by you instead of the trainer.'
    : 'A long steady effort, paced as you would on a real pass. Start at the low end and stay out of the red.',
});

/** A ride on a trip. Within days in a row, the first is easy, and so is every second one after it. */
function outdoors(days: string[], date: string): Draft {
  let before = 0;
  while (days.includes(addDays(date, -before - 1))) before++;
  const alone = !before && !days.includes(addDays(date, 1));
  return alone || before % 2 ? {
    name: 'Big climb', minutes: 0, outdoors: true, terrain: 'climb', hold: { low: .65, high: .76, minutes: 0 },
    why: 'A long climb takes hours, so ride it easier than on the trainer. Use your lowest gears, eat and drink from the first half hour, and take warm clothes for the descent.',
  } : {
    name: 'Easy day', minutes: 0, outdoors: true, hold: { low: .55, high: .72, minutes: 0 },
    why: 'Keep it short and relaxed, so that you are fresh for the next climb. You should be able to talk in full sentences.',
  };
}

/** What gets harder from one build week to the next: short intervals, threshold, long ride. */
const LEVELS: [Draft, Draft, Draft][] = [
  [shortIntervals(3, 9, 115), threshold(100), easy(90)],
  [shortIntervals(3, 11, 115), threshold(102), climb('puig-major', 75, .76, .84)],
  [shortIntervals(3, 11, 118), overUnders, easy(105)],
  [shortIntervals(3, 13, 118), threshold(103), climb('alpe-dhuez', 90, .76, .84)],
  [shortIntervals(3, 13, 120), threshold(105), climb('sa-calobra', 55, .88, .95)],
];

// ---------- The plan ----------
const SHORT = ['mallorca-bay-of-alcudia', 'annecy-lake', 'wachau'], LONG = ['lake-zurich', 'waterland', 'mallorca-plain']; // easy routes
const SETTLE = 3; // days without training before a trip, apart from one short ride. Two if that ride would be on a free day

export function buildPlan({ start, rides, trip }: PlanSettings): Week[] {
  const weeks: Week[] = [];
  const place = trip?.name.trim().toLowerCase(), there = place ? LIBRARY.filter(r => r.terrain === 'climb' && r.name.toLowerCase().includes(place)) : [];
  const used = { short: 0, long: 0, there: 0 };
  const next = (ids: string[], kind: keyof typeof used) => ids[used[kind]++ % ids.length]!;
  /** Another easy route each time. Before a trip, the climbs are ones from there. */
  const pick = (draft: Draft, date: string) => draft.terrain === 'easy' ? draft.minutes > 60 ? next(LONG, 'long') : next(SHORT, 'short')
    : trip && date <= trip.to && there.length ? next(there.map(r => r.id), 'there') : draft.route;
  let monday = addDays(start, -weekday(start)), level = 0, loaded = 0, lights = 0, trips = 0, back = false;
  const add = (tag: string, title: string, note: string, days: [day: number, slot: string, draft: Draft][] = []) => {
    const week: Week = { start: monday, title, note, sessions: [] };
    weeks.push(week);
    if (trip) { // arrive rested, and recover afterwards
      const opener = addDays(trip.from, -2), opens = RIDE_DAYS.includes(weekday(opener)), last = addDays(trip.from, opens ? -SETTLE - 1 : -SETTLE);
      days = days.filter(([day]) => { const date = addDays(monday, day); return date <= last || date > addDays(trip.to, 1); });
      const day = daysBetween(monday, opener);
      if (opens && day >= 0 && day < 7 && opener > addDays(start, 1)) days.push([day, 'opener', { ...shortIntervals(2, 6, 115, 40), name: 'Short opener',
        why: 'A little intensity keeps your legs awake while the rest of the week lets you recover.' }]);
    }
    const planned = days.map(([day, slot, draft]) => ({ date: addDays(monday, day), id: `${tag}-${slot}`, draft }));
    const ridden = trip?.days?.filter(d => d >= trip.from && d <= trip.to) ?? [];
    for (const date of ridden) if (date >= monday && date <= addDays(monday, 6)) planned.push({ date, id: `out-${date}`, draft: outdoors(ridden, date) });
    for (const { date, id, draft } of planned.sort((a, b) => a.date.localeCompare(b.date)))
      if (date >= start) week.sessions.push({ ...draft, id, date, ...(draft.terrain && { route: pick(draft, date) }) });
    monday = addDays(monday, 7);
  };
  const fill = (drafts: [number, string, Draft][]) => drafts.filter(([, slot]) => slot !== 'easy' || rides > 3).filter(([, slot]) => slot !== 'extra' || rides > 4);

  // The first week begins with the test, whatever day that is, and leaves two days before anything hard.
  const first = weekday(start), rest: [number, string, Draft][] = [[FRI, 'threshold', threshold(98)], [SUN, 'long', easy(75)], [THU, 'extra', easy(60)]];
  add('start', 'Start', 'Find out where you are.', [[first, 'test', test], ...RIDE_DAYS.filter(d => d > first).slice(0, 1).map((d): [number, string, Draft] => [d, 'after', easy(60)]),
    ...fill(rest.filter(([day]) => day > first + 2 && day !== RIDE_DAYS.find(d => d > first)))]);
  loaded = 1;

  const away = 'Alternate long climbs with easier days, and eat and drink early.';
  for (let n = 0; n < 60 && level < LEVELS.length; n++) {
    const sunday = addDays(monday, 6);
    if (trip && monday <= trip.to && sunday >= trip.from) {
      const [intervals, block, long] = LEVELS[level]!;
      add(`trip${++trips}`, trip.name.trim() || 'Trip', away,
        fill([[TUE, 'intervals', intervals], [WED, 'easy', easy(60)], [FRI, 'threshold', block], [SUN, 'long', monday > trip.from ? easy(60) : long]])
          .filter(([day, slot]) => addDays(monday, day) < trip.from || slot === 'easy' || slot === 'long').map(([day, slot, d]) => [day, slot, addDays(monday, day) > trip.to ? easy(60) : d]));
      back = true; loaded = 0;
    } else if (back) {
      add('back', 'Back home', 'Recover, then test again. The plan goes on with your new FTP.',
        fill([[TUE, 'easy', easy(45)], [FRI, 'test', test], [SUN, 'long', easy(75)]]));
      back = false; loaded = 0;
    } else if (loaded >= 3) {
      add(`light${++lights}`, 'Lighter week', 'Less riding, so that your body can catch up. This is when you get fitter.',
        fill([[TUE, 'intervals', shortIntervals(2, 9, 115, 45)], [WED, 'easy', easy(45)], [SUN, 'long', easy(60)]]));
      loaded = 0;
    } else {
      const [intervals, block, long] = LEVELS[level++]!;
      add(String(level), `Build ${level}`, level === LEVELS.length ? 'The hardest week. Sleep and eat well.' : 'Two hard days. Keep the others easy.',
        fill([[TUE, 'intervals', intervals], [WED, 'easy', easy(60)], [FRI, 'threshold', block], [SUN, 'long', long], [THU, 'extra', easy(60)]]));
      loaded++;
    }
  }
  if (trip && monday <= addDays(trip.to, 1) && addDays(monday, SUN) >= addDays(trip.from, -SETTLE)) { // no time to test before the trip
    if (monday < trip.from) add('rest', 'Before the trip', 'Arrive rested. The final test comes after the trip.', fill([[TUE, 'intervals', shortIntervals(2, 9, 115, 45)], [WED, 'easy', easy(45)]]));
    while (monday <= trip.to) add(`trip${++trips}`, trip.name.trim() || 'Trip', away);
  }
  add('final', 'Final test', 'An easy week, then see what you gained.', fill([[TUE, 'intervals', shortIntervals(2, 9, 118, 45)], [WED, 'easy', easy(45)], [SUN, 'test', test]]));
  return weeks;
}

/** Marks the rides that belong to a session of a plan. */
export const sessionKey = (plan: Plan, session: Session) => `${plan.id} ${session.id}`;
/** Whether a ride was long enough to count for its session. Tests end when the rider can't go on. */
export const isDone = (session: Session, seconds: number) => !session.outdoors && seconds >= (session.test ? 8 * 60 : session.minutes * 60 * .7);
/** What a session is about, for its colour in the calendar. */
export const kindOfSession = (s: Session) => s.outdoors ? 'trip' : s.test ? 'test' : s.text ? 'hard' : s.terrain!;
/** The first open session from today on. */
export const nextSession = (weeks: Week[], today: string, done: (s: Session) => boolean) =>
  weeks.flatMap(w => w.sessions).find(s => s.date >= today && !done(s));

/** FTP from a ramp test: 75% of the best minute. Expects one sample per second. */
export function rampResult(samples: Sample[]): { best: number; ftp: number } | null {
  if (samples.length < 60) return null;
  let sum = 0, best = 0;
  samples.forEach((s, i) => { sum += s.power - (i >= 60 ? samples[i - 60]!.power : 0); if (i >= 59) best = Math.max(best, sum / 60); });
  return { best: Math.round(best), ftp: Math.round(best * .75) };
}
