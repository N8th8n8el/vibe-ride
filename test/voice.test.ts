import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createVoice, pickVoice } from '../src/coach/voice.ts';
import type { Order, Sound } from '../src/coach/types.ts';

const v = (name: string, lang = 'en-US', localService = true) => ({ name, lang, localService });
const best = (...voices: ReturnType<typeof v>[]) => voices[pickVoice(voices)]?.name;
const order = (say: string, more: Partial<Order> = {}): Order => ({ say, mood: 'calm', gesture: 'shout', ...more });

test('the coach is British, else a normal English voice', () => {
  assert.equal(best(v('Samantha'), v('Alex'), v('Kate', 'en-GB'), v('Daniel', 'en-GB'), v('Fred')), 'Daniel');
  assert.equal(best(v('Microsoft Zira - English (United States)'), v('Microsoft David - English (United States)')), 'Microsoft David - English (United States)');
  assert.equal(best(v('Kate', 'en-GB'), v('Rishi', 'en-IN')), 'Rishi');
  assert.equal(best(v('Daniel', 'en_GB'), v('Daniel (Enhanced)', 'en_GB')), 'Daniel (Enhanced)');
  assert.equal(best(v('Thomas', 'fr-FR'), v('Samantha')), 'Samantha');
});
test('novelty voices only when nothing else exists, also with translated names', () => {
  assert.equal(best(v('Albert'), v('Bad News'), v('Zarvox'), v('Someone')), 'Someone');
  assert.equal(best(v('Glocken'), v('Samantha')), 'Samantha');
  assert.equal(best(v('Boing')), 'Boing');
});
test('never a remote or foreign voice', () => {
  const google = v('Google UK English Male', 'en-GB', false);
  assert.equal(best(google, v('Boing')), 'Boing');
  assert.equal(pickVoice([google, v('Daniel', 'en-GB', false), v('Anna', 'de-DE')]), -1);
  assert.equal(pickVoice([]), -1);
});
test('without browser APIs nothing throws and the durations are sensible', () => {
  const voice = createVoice();
  voice.unlock();
  const short = voice.say(order('Go!')), long = voice.say(order('Come on, my grandmother climbs faster than you, and she rides a shopping bike!'));
  assert.ok(short > 0.3 && short < 1.5, `${short}`);
  assert.ok(long > 3.5 && long < 8, `${long}`);
  assert.ok(voice.say(order('Go!', { mood: 'furious', sound: 'airhorn' })) > short + 0.8);
  assert.ok(voice.say(order('', { sound: 'cheer' })) > 1);
  assert.equal(voice.say(order('')), 0);
  voice.muted = true;
  assert.equal(voice.muted, true);
  assert.equal(voice.say(order('Go!')), short);
  voice.stop();
  voice.dispose();
  voice.dispose();
  voice.unlock();
});

function fakeSpeech(t: TestContext, voices: ReturnType<typeof v>[]) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const said: { text: string; voice: { name: string } }[] = [];
  const synth = Object.assign(new EventTarget(), {
    getVoices: () => voices, speak: (u: typeof said[0]) => said.push(u), cancel() {}, resume() {},
  });
  Object.assign(globalThis, { speechSynthesis: synth, SpeechSynthesisUtterance: class { text: string; constructor(text: string) { this.text = text; } } });
  t.after(() => { for (const key of ['speechSynthesis', 'SpeechSynthesisUtterance']) Reflect.deleteProperty(globalThis, key); });
  return { said, texts: () => said.map(u => u.text), arrive(...more: typeof voices) { voices = more; synth.dispatchEvent(new Event('voiceschanged')); } };
}

test('a new order replaces the old one; stop, mute and dispose leave no late shout', t => {
  const { said, texts } = fakeSpeech(t, [v('Google US English', 'en-US', false), v('Daniel', 'en-GB')]);
  const voice = createVoice();
  voice.say(order('old', { sound: 'drum' }));
  voice.say(order('new'));
  t.mock.timers.tick(5000);
  assert.deepEqual([texts(), said[0].voice.name], [['new'], 'Daniel']);
  voice.say(order('stopped')); voice.stop();
  voice.say(order('muted')); voice.muted = true; voice.muted = false;
  voice.say(order('disposed')); voice.dispose();
  voice.say(order('after'));
  t.mock.timers.tick(5000);
  assert.deepEqual(texts(), ['new']);
});
test('silent with only remote voices', t => {
  const { said } = fakeSpeech(t, [v('Google US English', 'en-US', false)]);
  createVoice().say(order('Go!'));
  t.mock.timers.tick(5000);
  assert.equal(said.length, 0);
});
test('waits a moment for a late voice list, but does not shout stale orders', t => {
  const { texts, arrive } = fakeSpeech(t, []);
  const voice = createVoice();
  voice.say(order('fresh'));
  t.mock.timers.tick(500);
  arrive(v('Daniel', 'en-GB'));
  arrive(v('Daniel', 'en-GB'));
  assert.deepEqual(texts(), ['fresh']);
  arrive();
  voice.say(order('stale'));
  t.mock.timers.tick(100); // the mocked date jumps before the callbacks run, so not in one go
  t.mock.timers.tick(5000);
  arrive(v('Daniel', 'en-GB'));
  assert.deepEqual(texts(), ['fresh']);
});
test('every effect is scheduled with valid values and lets go of its nodes', t => {
  const sources = new Set<FakeNode>(), links = new Map<FakeNode, number>();
  const finite = (...values: number[]) => assert.ok(values.every(x => Number.isFinite(x) && x >= -100), `${values}`);
  class FakeParam {
    #value = 1; last = 0;
    get value() { return this.#value; }
    set value(x) { finite(x); this.#value = x; }
    setValueAtTime(x: number, at: number) { finite(x, at); assert.ok(at >= this.last, 'points in order'); this.last = at; }
    linearRampToValueAtTime(x: number, at: number) { this.setValueAtTime(x, at); }
  }
  class FakeNode {
    gain = new FakeParam(); frequency = new FakeParam(); Q = new FakeParam(); detune = new FakeParam(); playbackRate = new FakeParam();
    threshold = new FakeParam(); ratio = new FakeParam(); attack = new FakeParam(); release = new FakeParam();
    onended?: () => void; from = 0; to = 0;
    connect(to: unknown) { links.set(this, 1); return to; }
    disconnect() { links.delete(this); }
    start(at: number) { finite(at); this.from = at; sources.add(this); }
    stop(at: number) { finite(at); assert.ok(sources.has(this)); this.to = at; }
  }
  const make = () => new FakeNode();
  let closed = 0;
  class FakeContext {
    currentTime = 3; sampleRate = 100; state = 'running'; destination = make();
    createGain = make; createOscillator = make; createBufferSource = make; createBiquadFilter = make; createDynamicsCompressor = make;
    createBuffer = (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) });
    resume = async () => {}; close = async () => { closed++; };
  }
  Object.assign(globalThis, { AudioContext: FakeContext, AudioParam: FakeParam });
  t.after(() => { for (const key of ['AudioContext', 'AudioParam']) Reflect.deleteProperty(globalThis, key); });
  const voice = createVoice();
  voice.unlock();
  for (const sound of ['whistle', 'airhorn', 'cheer', 'drum'] as Sound[]) {
    sources.clear();
    const length = voice.say(order('', { sound }));
    assert.ok(sources.size > 3);
    for (const s of sources) assert.ok(s.from < s.to && s.to <= 3 + length + 0.05, `${sound} ${s.to}`);
    voice.stop();
    for (const s of sources) { assert.ok(s.to < 3.05); s.onended!(); }
    for (const s of sources) assert.ok(!links.has(s));
  }
  sources.clear();
  voice.muted = true;
  voice.say(order('', { sound: 'drum' }));
  assert.equal(sources.size, 0);
  voice.dispose();
  assert.equal(closed, 1);
});
