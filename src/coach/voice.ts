// The coach's shouting and his noise makers. All local: installed voices and WebAudio, no network and no files.
import type { Mood, Order, Sound } from './types.ts';

export interface Voice { unlock(): void; say(order: Order): number; stop(): void; muted: boolean; dispose(): void }

const words = (names: string) => new RegExp(`\\b(${names})\\b`, 'i');
const BRITISH_MEN = words('Daniel|George|Oliver|Arthur|Jamie|Malcolm|Ryan');
const MEN = ['Alex', 'Fred', 'Rishi', 'David', 'Mark', 'Tom', 'Evan', 'Nathan', 'Aaron', 'Lee', 'Gordon'].map(words);
const WOMEN = words('Samantha|Karen|Moira|Tessa|Kate|Serena|Stephanie|Martha|Hazel|Susan|Zira|Heera|Catherine|Ava|Allison|Victoria|Kathy');
const NOVELTY = words('Bells|Boing|Bubbles|Zarvox|Whisper|Cellos|Jester|(Pipe )?Organ|Trinoids|Superstar|Wobble|Bad News|Good News|Bahh|Albert|Junior|Ralph|Deranged|Hysterical');

function score({ name, lang }: Pick<SpeechSynthesisVoice, 'name' | 'lang'>): number {
  if (NOVELTY.test(name)) return 0;
  const british = /^en[-_]GB/i.test(lang), man = MEN.findIndex(m => m.test(name));
  const better = /enhanced|premium/i.test(name) ? 0.5 : 0;
  if (british && BRITISH_MEN.test(name)) return 50 + better;
  if (man >= 0) return 40 - man + better;
  // macOS translates the novelty names, so an unknown name ranks below every known one.
  return (WOMEN.test(name) ? 10 : 1) + (british ? 5 : 0) + better;
}

/** Index of the best voice, or -1. Never a remote one: those send the text to a server. */
export function pickVoice(voices: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>[]): number {
  let best = -1, top = -1;
  voices.forEach((v, i) => {
    if (v.localService !== true || !/^en([-_]|$)/i.test(v.lang)) return;
    const s = score(v);
    if (s > top) { top = s; best = i; }
  });
  return best;
}

const MOODS: Record<Mood, { rate: number; pitch: number }> = {
  calm: { rate: 1, pitch: 1 },
  pushing: { rate: 1.12, pitch: 1.05 },
  furious: { rate: 1.22, pitch: 1.2 },
  proud: { rate: 0.96, pitch: 0.95 },
};
// lead: when the words start, in s. The cheer fades out under them.
const SOUNDS: Record<Sound, { lead: number; length: number }> = {
  whistle: { lead: 0.95, length: 0.9 },
  airhorn: { lead: 1.25, length: 1.2 },
  cheer: { lead: 1.5, length: 2.4 },
  drum: { lead: 1.05, length: 1 },
};
const GAP = 0.08;      // s; Chrome can drop a speak() that directly follows cancel()
const TOO_LATE = 2000; // ms; a shout that waited longer for the voice list is stale

function speechSeconds(text: string, mood: Mood): number {
  const t = text.trim();
  if (!t) return 0;
  const pauses = t.match(/[.!?,;:…]+(?=\s)/g)?.length ?? 0;
  return (0.3 + t.length / 15 + pauses * 0.25) / MOODS[mood].rate;
}

/** Plays one effect into out. Returns a function that ends it early. */
function playSound(ctx: AudioContext, out: AudioNode, noise: AudioBuffer, sound: Sound): () => void {
  const t0 = ctx.currentTime + 0.02;
  const bus = ctx.createGain();
  bus.connect(out);
  const live = new Set<AudioScheduledSourceNode>();
  const run = (s: AudioScheduledSourceNode, from: number, to: number) => {
    live.add(s);
    s.onended = () => { s.disconnect(); live.delete(s); if (!live.size) bus.disconnect(); };
    s.start(t0 + from);
    s.stop(t0 + to);
  };
  const gain = (value: number, to: AudioNode | AudioParam) => {
    const g = ctx.createGain();
    g.gain.value = value;
    if (to instanceof AudioParam) g.connect(to); else g.connect(to);
    return g;
  };
  /** A gain that follows [time, level] points. */
  const shape = (points: [number, number][], to: AudioNode = bus) => {
    const g = gain(0, to);
    points.forEach(([t, v], i) => i ? g.gain.linearRampToValueAtTime(v, t0 + t) : g.gain.setValueAtTime(v, t0 + t));
    return g;
  };
  const filter = (type: BiquadFilterType, frequency: number, q: number, to: AudioNode) => {
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = frequency; f.Q.value = q;
    f.connect(to);
    return f;
  };
  const tone = (type: OscillatorType, frequency: number, from: number, to: number, target: AudioNode) => {
    const o = ctx.createOscillator();
    o.type = type; o.frequency.setValueAtTime(frequency, t0 + from);
    o.connect(target);
    run(o, from, to);
    return o;
  };
  const hiss = (from: number, to: number, target: AudioNode) => {
    const s = ctx.createBufferSource();
    s.buffer = noise; s.loop = true;
    s.playbackRate.value = 0.9 + Math.random() * 0.2; // hits from the same buffer must not sound identical
    s.connect(target);
    run(s, from, to);
  };

  if (sound === 'whistle') {
    for (const [from, to] of [[0, 0.24], [0.36, 0.88]]) {
      const blast = shape([[from, 0], [from + 0.015, 0.3], [to - 0.04, 0.3], [to, 0]]);
      // The pea opens and closes the slot: loudness and pitch flutter together.
      const flutter = gain(0.65, blast);
      const pea = tone('sine', 34, from, to, gain(0.35, flutter.gain));
      const bend = ctx.createGain();
      bend.gain.value = 70;
      pea.connect(bend);
      for (const f of [2680, 2890]) bend.connect(tone('sine', f, from, to, flutter).frequency);
      hiss(from, to, filter('bandpass', 2900, 3, gain(0.5, flutter)));
    }
  } else if (sound === 'airhorn') {
    for (const [from, to] of [[0, 0.2], [0.29, 0.49], [0.58, 1.18]]) {
      const blast = filter('lowpass', 3400, 1.5, shape([[from, 0], [from + 0.012, 0.13], [to - 0.05, 0.12], [to, 0]]));
      for (const f of [440, 554]) for (const cents of [-16, 0, 13]) {
        const o = tone('sawtooth', f * 0.92, from, to, blast);
        o.detune.value = cents;
        o.frequency.linearRampToValueAtTime(f, t0 + from + 0.04);
        o.frequency.setValueAtTime(f, t0 + to - 0.06);
        o.frequency.linearRampToValueAtTime(f * 0.94, t0 + to);
      }
    }
  } else if (sound === 'cheer') {
    const crowd = shape([[0, 0], [0.6, 0.55], [1.2, 0.5], [1.6, 0.18], [2.4, 0]]);
    const restless = gain(0.85, crowd);
    tone('sine', 5.5, 0, 2.4, gain(0.15, restless.gain));
    for (const [f, q] of [[650, 0.8], [1500, 1], [2700, 1.2]]) hiss(0, 2.4, filter('bandpass', f, q, restless));
    for (let i = 0; i < 6; i++) {
      const from = 0.15 + i * 0.17 + Math.random() * 0.08, to = from + 0.4, f = 380 + Math.random() * 260;
      const mouth = filter('bandpass', f * 2.2, 1.2, shape([[from, 0], [from + 0.08, 0.1], [from + 0.25, 0.08], [to, 0]]));
      const o = tone('sawtooth', f, from, to, mouth);
      o.frequency.linearRampToValueAtTime(f * 1.9, t0 + from + 0.22);
      o.frequency.linearRampToValueAtTime(f * 1.3, t0 + to);
    }
  } else {
    const hit = (at: number, level: number, ring: number) => {
      hiss(at, at + ring, filter('bandpass', 2000, 0.6, shape([[at, 0], [at + 0.003, level], [at + ring * 0.4, level * 0.25], [at + ring, 0]])));
      tone('sine', 210, at, at + ring, shape([[at, 0], [at + 0.004, level * 0.7], [at + ring, 0]]))
        .frequency.linearRampToValueAtTime(130, t0 + at + ring);
    };
    for (let i = 0; i < 16; i++) hit(i * 0.045, (0.12 + i * 0.016) * (i % 2 ? 0.8 : 1), 0.07);
    hit(0.76, 0.6, 0.24);
  }

  return () => {
    const now = ctx.currentTime;
    bus.gain.setValueAtTime(1, now);
    bus.gain.linearRampToValueAtTime(0, now + 0.02); // a hard cut clicks
    for (const s of live) s.stop(now + 0.03);
  };
}

export function createVoice(): Voice {
  const synth = globalThis.speechSynthesis as SpeechSynthesis | undefined;
  let ctx: AudioContext | null = null, out: AudioNode, noise: AudioBuffer;
  let endSound: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting: { order: Order; since: number } | null = null; // for the voice list
  let speaking: SpeechSynthesisUtterance | null = null;       // Chrome loses utterances nobody refers to
  let muted = false, disposed = false;

  function halt() {
    clearTimeout(timer);
    waiting = null;
    speaking = null;
    synth?.cancel();
    endSound?.();
    endSound = null;
  }

  function speak(order: Order) {
    if (!synth) return;
    const voices = synth.getVoices();
    if (!voices.length) { waiting ??= { order, since: Date.now() }; return; }
    waiting = null;
    const voice = voices[pickVoice(voices)];
    if (!voice) return; // without a voice of our own the browser could choose a remote one
    const u = new SpeechSynthesisUtterance(order.say);
    u.voice = voice;
    u.lang = voice.lang;
    u.volume = 1;
    u.rate = MOODS[order.mood].rate;
    u.pitch = MOODS[order.mood].pitch;
    u.onend = u.onerror = () => { if (speaking === u) speaking = null; }; // 'interrupted' and 'canceled' are normal
    speaking = u;
    synth.resume(); // a synth left paused would queue without a sound
    synth.speak(u);
  }

  function voicesChanged() {
    if (!waiting) return;
    if (Date.now() - waiting.since > TOO_LATE) waiting = null;
    else speak(waiting.order);
  }
  synth?.addEventListener('voiceschanged', voicesChanged);
  synth?.getVoices(); // the first call makes Chrome load the list

  return {
    unlock() {
      if (disposed || typeof AudioContext === 'undefined') return;
      try {
        if (!ctx) {
          const c = new AudioContext();
          const compressor = c.createDynamicsCompressor(), master = c.createGain();
          compressor.threshold.value = -14;
          compressor.ratio.value = 8;
          compressor.attack.value = 0.002;
          compressor.release.value = 0.15;
          master.gain.value = 0.5; // after the compressor, which adds make-up gain
          compressor.connect(master).connect(c.destination);
          noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
          const data = noise.getChannelData(0);
          for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
          out = compressor;
          ctx = c;
        }
        ctx.resume().catch(() => {});
      } catch { /* no audio device: the coach only speaks */ }
    },
    say(order) {
      halt();
      const sound = order.sound && SOUNDS[order.sound], text = order.say.trim();
      const lead = sound ? sound.lead : GAP;
      if (!muted && !disposed) {
        if (order.sound && ctx) {
          if (ctx.state !== 'running') ctx.resume().catch(() => {});
          endSound = playSound(ctx, out, noise, order.sound);
        }
        if (synth && text) timer = setTimeout(() => speak(order), lead * 1000);
      }
      return Math.max(sound?.length ?? 0, text ? lead + speechSeconds(text, order.mood) : 0);
    },
    stop: halt,
    get muted() { return muted; },
    set muted(on) { muted = on; if (on) halt(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      halt();
      synth?.removeEventListener('voiceschanged', voicesChanged);
      ctx?.close().catch(() => {});
      ctx = null;
    },
  };
}
