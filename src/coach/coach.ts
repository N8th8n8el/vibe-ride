import { Brain } from './brain.ts';
import { createVoice } from './voice.ts';
import type { Course, Order, RideState } from './types.ts';

type Stage = ReturnType<typeof import('./stage.ts').createStage>;

const GOODBYE = ['Done. You survived. I am almost impressed.', 'Finished. Now go and brag to someone who cares.', 'That is it. Same time tomorrow, no excuses.'];
// Kind on purpose: someone may stop because they feel unwell.
const QUIT = ['Off already? Fine. The mountain will wait.', 'That will do. Drink something.', 'Stopping here? Fair enough. The gnome will finish for you.'];
const pick = (lines: string[]) => lines[Math.floor(Math.random() * lines.length)];

/** Joins the coach's brain, voice and stage. The ride itself never waits for any of them. */
export function createCoach(box: HTMLElement, onError: (message: string) => void) {
  const voice = createVoice(), bubble = box.querySelector<HTMLElement>('#bubble')!;
  let brain: Brain | null = null, stage: Stage | null = null, ride = 0, hide = 0;

  function act(order: Order) {
    const seconds = voice.say(order);
    stage?.perform(order, seconds);
    bubble.textContent = order.say; bubble.dataset.mood = order.mood; bubble.hidden = false;
    clearTimeout(hide);
    hide = window.setTimeout(() => { bubble.hidden = true; }, Math.max(seconds, 2.5) * 1000);
  }
  function leave() {
    ride++; brain = null;
    stage?.dispose(); stage = null;
    clearTimeout(hide); bubble.hidden = true; voice.stop();
  }
  return {
    /** Must run from a click, or the browser allows no sound. */
    async start(course: Course) {
      const mine = ++ride;
      brain = new Brain(); voice.unlock(); bubble.hidden = true;
      try {
        const { createStage } = await import('./stage.ts'); // loaded late, as Three.js is large
        if (mine === ride) stage = createStage(box, course);
      } catch (e) { console.error(e); if (mine === ride) onError('The coach could not be drawn, but you can still hear him.'); }
    },
    update(state: RideState, distance: number, speed: number, dt: number) {
      const slack = state.paused || state.power === null || !state.pace ? 0 : 1 - state.power / state.pace;
      stage?.move({ distance, speed: state.paused ? 0 : speed, cadence: state.paused ? 0 : Math.max(70, state.cadence ?? 0), slope: state.slope, lag: Math.min(Math.max(slack, 0), 1) });
      const order = brain?.update(state, dt);
      if (order) act(order);
    },
    leave,
    finish(early: boolean) {
      if (!brain) return;
      leave();
      voice.say(early ? { say: pick(QUIT), mood: 'calm', gesture: 'ride' } : { say: pick(GOODBYE), mood: 'proud', gesture: 'clap', sound: 'cheer' });
    },
    get muted() { return voice.muted; },
    set muted(muted: boolean) { voice.muted = muted; },
  };
}
