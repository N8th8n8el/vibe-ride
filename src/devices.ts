import { REQUEST_CONTROL, START, targetPower, parseBikeData, parsePower, parseClick, parseHeartRate, simulateSlope, CadenceCounter } from './core.ts';
import { TRAINER_CRR, TRAINER_DRAG, WHEEL, COG } from './route.ts';

const FITNESS = 0x1826, POWER = 0x1818, HEART = 0x180d;
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Latest values from a sensor; anything older than 3 s reads as null. */
// waiting: known, not seen yet. asleep: known, but left alone so that it can sleep.
type Status = 'off' | 'waiting' | 'connecting' | 'on' | 'lost' | 'asleep';
type Values = { power?: number; cadence?: number; speed?: number; heart?: number };

export class Sensor extends EventTarget {
  status: Status = 'off';
  name = '';
  title = ''; // shown instead of the device's own name
  error = '';
  locked = false; // connected, but it refuses to work
  #values: Values = {}; #at = 0;
  get power() { return this.#read('power'); }
  get speed() { return this.#read('speed'); } // wheel speed, m/s
  get cadence() { return this.#read('cadence'); }
  get heart() { return this.#read('heart'); } // bpm
  #read(key: keyof Values): number | null { return Date.now() - this.#at < 3000 ? this.#values[key] ?? null : null; }
  report(values: Values) { this.#values = { ...this.#values, ...values }; this.#at = Date.now(); }
  /** Whether a lost connection is worth chasing. Otherwise the device probably went to sleep, and calling it back would drain it. */
  needed = () => false;
  release() {}
  wake() {}
  setStatus(status: Status, error = '') {
    this.status = status; this.error = error;
    this.dispatchEvent(new Event('change'));
  }
}

abstract class BluetoothSensor extends Sensor {
  static #all = new Set<BluetoothSensor>();
  #device: BluetoothDevice | null = null;
  #attempt = 0; // a newer attempt to connect ends the older ones
  #connectedAt = 0; #failures = 0; // connections in a row that did not last
  abstract setup(server: BluetoothRemoteGATTServer): Promise<void>;
  constructor() { super(); BluetoothSensor.#all.add(this); }
  get deviceId() { return this.#device?.id ?? null; }

  async pair(options: RequestDeviceOptions) {
    const device = await navigator.bluetooth.requestDevice(options); // must run from a click
    const old = this.#device, attempt = this.#adopt(device);
    this.setStatus('connecting');
    if (old) this.#hangUp(old); // even the same one, so that it is not set up twice
    try {
      await this.setup(await device.gatt!.connect());
      if (attempt !== this.#attempt) return;
      this.#failures = 0; this.#connectedAt = Date.now();
      this.setStatus('on');
    } catch (e) {
      if (attempt !== this.#attempt) return;
      this.#hangUp(device);
      this.setStatus('off', (e as Error).message);
    }
  }

  /** Connects to a device chosen on an earlier visit, whenever it turns up. */
  resume(device: BluetoothDevice) {
    if (this.#device) return;
    this.#adopt(device);
    this.#reconnect(device, 'waiting');
  }

  /** Disconnects and stops trying, until wake() or a click. */
  release() {
    if (!this.#device || this.status === 'off' || this.status === 'asleep') return;
    this.#attempt++;
    this.setStatus('asleep'); // first, so that the disconnection is not taken for a loss
    this.#hangUp(this.#device);
  }
  wake() {
    if (this.status !== 'asleep') return;
    this.#failures = 0;
    this.#reconnect(this.#device!, 'waiting');
  }

  /** One device can serve several sensors, such as a trainer that is also the power sensor. They share its connection. */
  #hangUp(device: BluetoothDevice) {
    const shared = [...BluetoothSensor.#all].some(s => s !== this && s.#device === device && (s.status === 'on' || s.status === 'connecting'));
    if (!shared) device.gatt!.disconnect();
  }

  #adopt(device: BluetoothDevice) {
    if (this.#device !== device) {
      this.#device = device;
      device.addEventListener('gattserverdisconnected', () => {
        if (this.#device !== device || this.status !== 'on') return;
        if (Date.now() - this.#connectedAt > 30_000) this.#failures = 0; else this.#failures++;
        if (this.needed()) this.#reconnect(device, 'lost'); else this.release();
      });
    }
    this.name = this.title || device.name || 'Unnamed device';
    return ++this.#attempt;
  }

  async #reconnect(device: BluetoothDevice, status: Status) {
    const attempt = ++this.#attempt;
    this.setStatus(status);
    while (attempt === this.#attempt) {
      // A device that connects but does not stay gets longer and longer breaks, up to a minute.
      if (this.#failures) await wait(Math.min(2 ** this.#failures, 60) * 1000);
      if (attempt !== this.#attempt) return;
      try {
        const server = await device.gatt!.connect();
        if (attempt !== this.#attempt) return;
        this.#failures++; // until it proves to work
        await this.setup(server);
        if (attempt !== this.#attempt) return;
        this.#failures--;
        this.#connectedAt = Date.now();
        this.setStatus('on');
        return;
      } catch {
        if (attempt !== this.#attempt) return;
        this.#hangUp(device);
        await Promise.all([wait(1000), this.#seen(device)]);
      }
    }
  }

  /** Waits a few seconds at most for a sign of the device. After a page load Chrome must see it before it can connect. */
  async #seen(device: BluetoothDevice) {
    if (!device.watchAdvertisements) return wait(1000);
    const stop = new AbortController();
    try {
      const advertised = new Promise(r => device.addEventListener('advertisementreceived', r, { once: true, signal: stop.signal }));
      await device.watchAdvertisements({ signal: stop.signal });
      await Promise.race([advertised, wait(10_000)]);
    } catch { await wait(1000); }
    finally { stop.abort(); }
  }

  async listen(service: BluetoothRemoteGATTService, uuid: number | string, handler: (d: DataView) => void) {
    const c = await service.getCharacteristic(uuid);
    c.addEventListener('characteristicvaluechanged', () => { if (c.value) handler(c.value); });
    await c.startNotifications();
    return c;
  }
}

export class Trainer extends BluetoothSensor {
  #control: BluetoothRemoteGATTCharacteristic | null = null;
  #reply: ((op: number, code: number) => void) | null = null;
  #queue: Promise<void> = Promise.resolve();
  #wanted: Uint8Array<ArrayBuffer> | null = null; #sending = false;
  range = [0, 2000];
  slopes = [-0.1, 0.2];

  connect() { return this.pair({ filters: [{ services: [FITNESS] }] }); }

  async setup(server: BluetoothRemoteGATTServer) {
    const service = await server.getPrimaryService(FITNESS);
    this.#queue = Promise.resolve();
    try {
      const r = await (await service.getCharacteristic(0x2ad8)).readValue();
      if (r.getInt16(2, true) > 0) this.range = [r.getInt16(0, true), r.getInt16(2, true)];
    } catch { /* optional characteristic */ }
    try {
      const r = await (await service.getCharacteristic(0x2ad5)).readValue(); // 0.1% units
      if (r.getInt16(2, true) > 0) this.slopes = [r.getInt16(0, true) / 1000, r.getInt16(2, true) / 1000];
    } catch { /* optional characteristic */ }
    await this.listen(service, 0x2ad2, d => {
      const v = parseBikeData(d);
      // Trainers may split one update over several packets.
      this.report({ ...(v.power !== null && { power: v.power }), ...(v.cadence !== null && { cadence: v.cadence }), ...(v.speed !== null && { speed: v.speed }) });
    });
    this.#control = await this.listen(service, 0x2ad9, d => {
      if (d.byteLength >= 3 && d.getUint8(0) === 0x80) this.#reply?.(d.getUint8(1), d.getUint8(2));
    });
    await this.#command(REQUEST_CONTROL);
  }

  /** Sends one command and waits for the trainer to confirm it. One at a time, as the protocol requires. */
  #command(bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    const run = async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const result = new Promise<number>((resolve, reject) => {
        this.#reply = (op, code) => { if (op === bytes[0]) resolve(code); };
        timer = setTimeout(() => reject(new Error('The trainer did not answer')), 3000);
      });
      result.catch(() => {}); // the write itself may fail first
      try {
        await this.#control!.writeValueWithResponse(bytes);
        const code = await result;
        if (code !== 1) throw Object.assign(new Error(`The trainer refused a command (code ${code})`), { code });
      } finally { clearTimeout(timer); this.#reply = null; }
    };
    const p = this.#queue.then(run);
    this.#queue = p.catch(() => {});
    return p;
  }

  async start() { try { await this.#command(START); } catch { /* not all trainers need it */ } }

  setTarget(watts: number) {
    return this.#send(targetPower(Math.min(Math.max(watts, this.range[0]), this.range[1])));
  }
  setSlope(slope: number) {
    return this.#send(simulateSlope(Math.min(Math.max(slope, this.slopes[0]), this.slopes[1]), TRAINER_CRR, TRAINER_DRAG));
  }

  /** Only the newest setting matters, so pending ones are replaced rather than queued. */
  async #send(bytes: Uint8Array<ArrayBuffer>) {
    this.#wanted = bytes;
    if (this.#sending) return;
    this.#sending = true;
    try {
      while (this.#wanted !== null) {
        const next = this.#wanted;
        this.#wanted = null;
        try { await this.#command(next); }
        catch (e) {
          if ((e as { code?: number }).code !== 5) throw e; // 5 = control not permitted: ask again, retry once
          await this.#command(REQUEST_CONTROL);
          await this.#command(next);
        }
      }
    } finally { this.#sending = false; }
  }
}

/** Power pedals, a crank or hub meter, or the trainer's own meter, which most trainers also offer this way. */
export class PowerSensor extends BluetoothSensor {
  connect() { return this.pair({ filters: [{ services: [POWER] }] }); }
  async setup(server: BluetoothRemoteGATTServer) {
    const counter = new CadenceCounter();
    await this.listen(await server.getPrimaryService(POWER), 0x2a63, d => {
      const m = parsePower(d);
      if (!m) return;
      this.report(m.revs === null || m.time === null ? { power: m.power }
        : { power: m.power, cadence: counter.update(m.revs, m.time, Date.now()) });
    });
  }
}

export class HeartSensor extends BluetoothSensor {
  connect() {
    // Some cheap straps do not advertise the service, so also go by the names CooSpo uses.
    return this.pair({
      filters: [{ services: [HEART] }, ...['CooSpo', 'COOSPO', 'Coospo', 'H6', 'H7', 'H8', 'H9', 'HW'].map(namePrefix => ({ namePrefix }))],
      optionalServices: [HEART],
    });
  }
  async setup(server: BluetoothRemoteGATTServer) {
    await this.listen(await server.getPrimaryService(HEART), 0x2a37, d => this.report({ heart: parseHeartRate(d) ?? undefined }));
  }
}

const CLICK = '00000001-19ca-4651-86e5-fa29dcdd09d1', CLICK_NEW = 0xfc82, ZWIFT = 0x094a;
// What a controller advertises itself as: the two of a v2 pair, and the original Click, which is a single one with both buttons.
const KINDS = { left: [0x0b], right: [0x0a, 0x09] };
const HELLO = new TextEncoder().encode('RideOn');
const bytes = (d: DataView) => new Uint8Array(d.buffer, d.byteOffset, d.byteLength);

/**
 * One Zwift Click controller as a shifter. Fires 'shift' with detail +1 or -1. The left one of a v2 pair is `locked`
 * unless Zwift has signed an answer to its challenge within about a day. It connects as usual, but reports no buttons.
 * Fires 'lock' when that changes, and 'refused' with the reason if `unlock` fails.
 */
export class Shifter extends BluetoothSensor {
  /** Gets Zwift's answer to a challenge, or null without a login. */
  unlock: (challenge: Uint8Array) => Promise<Uint8Array | null> = async () => null;
  #side: keyof typeof KINDS;
  #challenges = 0; // only the newest one is answered
  constructor(side: keyof typeof KINDS) { super(); this.#side = side; this.title = side === 'left' ? 'Left Click' : 'Right Click'; }

  connect() {
    return this.pair({
      filters: KINDS[this.#side].map(kind => ({ manufacturerData: [{ companyIdentifier: ZWIFT, dataPrefix: Uint8Array.of(kind) }] })),
      optionalServices: [CLICK_NEW, CLICK],
    });
  }
  async setup(server: BluetoothRemoteGATTServer) {
    let v2 = true;
    const service = await server.getPrimaryService(CLICK_NEW).catch(() => { v2 = false; return server.getPrimaryService(CLICK); });
    const c = await service.getCharacteristic('00000003-19ca-4651-86e5-fa29dcdd09d1');
    const send = (b: Uint8Array<ArrayBuffer>) => c.properties.write ? c.writeValueWithResponse(b) : c.writeValueWithoutResponse(b);
    let held = { up: false, down: false }, greeted = false;
    this.#challenges++; // answers to an earlier connection come too late
    this.#setLocked(false);

    // Firmwares differ in which of the two characteristics they use for this.
    const status = (d: DataView) => {
      const b = bytes(d);
      if (b[0] === 0x52) { greeted = true; this.#setLocked(false); } // it repeats the greeting
      else if (b[0] === 0xff && b[1] === 3) {
        if (!greeted) this.#setLocked(true);
        if (b.length > 3) this.#answer(b.slice(3), send);
      } else if (b[0] === 0xff && b[1] === 5 && (b[3] === 0xea || b[3] === 0xfa) && b[4] === 5) this.#setLocked(true); // it stops reporting buttons
    };
    await this.listen(service, '00000002-19ca-4651-86e5-fa29dcdd09d1', d => {
      const now = parseClick(d);
      if (!now) return status(d);
      if (now.up || now.down) this.#setLocked(false); // it works after all
      // The state repeats while a button is held; only a new press counts.
      if (now.up && !held.up) this.dispatchEvent(new CustomEvent('shift', { detail: 1 }));
      if (now.down && !held.down) this.dispatchEvent(new CustomEvent('shift', { detail: -1 }));
      held = now;
    });
    await this.listen(service, '00000004-19ca-4651-86e5-fa29dcdd09d1', status);
    await send(v2 ? Uint8Array.of(...HELLO, 2, 3) : HELLO);
  }
  async #answer(challenge: Uint8Array, send: (b: Uint8Array<ArrayBuffer>) => Promise<void>) {
    const n = ++this.#challenges;
    try {
      const answer = await this.unlock(challenge);
      if (!answer || n !== this.#challenges) return;
      await send(Uint8Array.of(0xff, 4, 0, ...answer));
      if (n === this.#challenges) this.#setLocked(false);
    } catch (e) {
      if (n === this.#challenges && this.locked) this.dispatchEvent(new CustomEvent('refused', { detail: (e as Error).message }));
    }
  }
  #setLocked(locked: boolean) {
    if (this.locked === locked) return;
    this.locked = locked;
    this.dispatchEvent(new Event('change'));
    this.dispatchEvent(new Event('lock'));
  }
}

class SimulatedTrainer extends Sensor {
  target = 0; slope: number | null = null;
  async connect() {}
  async start() {}
  async setTarget(watts: number) { this.target = watts; this.slope = null; }
  async setSlope(slope: number) { this.slope = slope; }
}
class SimulatedSensor extends Sensor { async connect() {} }

/** Stand-ins for trying the app without hardware. The power sensor reads 4% above the trainer. */
export function simulated() {
  const trainer = new SimulatedTrainer(), powerSensor = new SimulatedSensor();
  const left = new SimulatedSensor(), right = new SimulatedSensor();
  left.name = 'Simulated left Click'; right.name = 'Simulated right Click'; left.status = right.status = 'on';
  const heart = new SimulatedSensor();
  heart.name = 'Simulated heart rate'; heart.status = 'on';
  let power = 0, speed = 5, bpm = 80;
  trainer.name = 'Simulated trainer'; powerSensor.name = 'Simulated power sensor';
  setInterval(() => {
    const noise = (Math.random() - 0.5) * 8;
    let cadence = 88 + (Math.random() - 0.5) * 4;
    if (trainer.slope === null) power += (trainer.target - power) * 0.25;
    else { // a rider holding 200 W on an 87 kg bike and body, 32-tooth chainring
      power += (200 - power) * 0.25;
      for (let i = 0; i < 10; i++) {
        const resist = 87 * 9.81 * (trainer.slope + TRAINER_CRR) + TRAINER_DRAG / 2 * speed ** 2;
        speed = Math.min(Math.max(speed + (power / Math.max(speed, 0.5) - resist) / 87 * 0.05, 0.3), 30);
      }
      cadence = speed / WHEEL / (32 / COG) * 60;
    }
    trainer.report({ power: Math.max(0, power + noise / 2), cadence, speed });
    bpm += (80 + power * 0.35 - bpm) * 0.02; // follows the effort slowly, as a heart does
    heart.report({ heart: Math.round(bpm) });
    powerSensor.report({ power: Math.max(0, power * 1.04 + noise), cadence });
  }, 500);
  trainer.status = powerSensor.status = 'on';
  return { trainer, powerSensor, left, right, heart };
}
