import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PowerSensor, Shifter, Trainer } from '../src/devices.ts';

/** Just enough of a Bluetooth device: it answers trainer commands and drops its listeners when disconnected. */
function fakeDevice(id: string) {
  const device = new EventTarget() as any;
  const chars = new Map<number, any>();
  const send = (uuid: number, bytes: number[]) => {
    const c = chars.get(uuid);
    c.value = new DataView(Uint8Array.from(bytes).buffer);
    c.dispatchEvent(new Event('characteristicvaluechanged'));
  };
  const getCharacteristic = async (uuid: number) => {
    if (uuid === 0x2ad8 || uuid === 0x2ad5) throw new Error('not there');
    if (!chars.has(uuid)) chars.set(uuid, Object.assign(new EventTarget(), {
      startNotifications: async () => {},
      writeValueWithResponse: async (b: Uint8Array) => { queueMicrotask(() => send(uuid, [0x80, b[0], 1])); },
    }));
    return chars.get(uuid);
  };
  const gatt = {
    connected: false,
    connect: async () => { gatt.connected = true; return { getPrimaryService: async () => ({ getCharacteristic }) }; },
    disconnect() {
      if (!gatt.connected) return;
      gatt.connected = false; chars.clear();
      device.dispatchEvent(new Event('gattserverdisconnected'));
    },
  };
  return Object.assign(device, { id, name: id, gatt, sendPower: (w: number) => send(0x2a63, [0, 0, w & 255, w >> 8]) });
}

test('a trainer can be the power sensor too, on one connection', async () => {
  let chosen: any;
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { requestDevice: async () => chosen } });
  const kickr = fakeDevice('KICKR'), pedals = fakeDevice('Pedals');
  const trainer = new Trainer(), power = new PowerSensor();

  chosen = kickr;
  await trainer.connect(); await power.connect();
  assert.equal(trainer.status, 'on'); assert.equal(power.status, 'on');
  kickr.sendPower(210);
  assert.equal(power.power, 210);

  chosen = pedals; // changing the power sensor must not cut off the trainer
  await power.connect();
  assert.equal(power.name, 'Pedals'); assert.equal(power.status, 'on');
  assert.equal(trainer.status, 'on'); assert.ok(kickr.gatt.connected);

  chosen = kickr;
  await power.connect();
  assert.ok(!pedals.gatt.connected, 'the pedals are let go');

  trainer.release();
  assert.ok(kickr.gatt.connected, 'still the power sensor');
  power.release();
  assert.ok(!kickr.gatt.connected, 'nobody needs it any more');
  assert.equal(trainer.status, 'asleep'); assert.equal(power.status, 'asleep');
});

/** A Zwift Click v2 controller that answers the greeting with `reply` and keeps what else is written to it. */
function fakeClick() {
  const chars = new Map<string, any>(), written: number[][] = [], filters: any[] = [];
  const send = (n: number, bytes: number[]) => {
    const c = chars.get(`0000000${n}-19ca-4651-86e5-fa29dcdd09d1`);
    c.value = new DataView(Uint8Array.from(bytes).buffer);
    c.dispatchEvent(new Event('characteristicvaluechanged'));
  };
  const click = { reply: [] as number[], written, filters, send };
  const getCharacteristic = async (uuid: string) => {
    if (!chars.has(uuid)) chars.set(uuid, Object.assign(new EventTarget(), {
      properties: { write: true }, startNotifications: async () => {},
      writeValueWithResponse: async (b: Uint8Array) => { if (b[0] === 0x52) send(4, click.reply); else written.push([...b]); },
    }));
    return chars.get(uuid);
  };
  const device = Object.assign(new EventTarget(), { id: 'click', name: 'Zwift Click', gatt: {
    connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic }) }),
    disconnect() { chars.clear(); },
  } });
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { requestDevice: async (o: any) => { filters.push(...o.filters); return device; } } });
  return click;
}
const RIDE_ON = [...new TextEncoder().encode('RideOn')], settle = () => new Promise(r => setTimeout(r));

test('a locked Zwift Click connects but says so, until a button works', async () => {
  const click = fakeClick(), shifter = new Shifter('left'), shifts: number[] = [];
  click.reply = [0xff, 3];
  shifter.addEventListener('shift', e => shifts.push((e as CustomEvent<number>).detail));
  await shifter.connect();
  assert.equal(shifter.status, 'on'); assert.ok(shifter.locked);
  assert.equal(shifter.name, 'Left Click');
  click.send(2, [0x23, 8, 0xff, 0xff, 0xff, 0xff, 0x0f]);
  assert.ok(shifter.locked, 'no button is pressed yet');
  click.send(2, [0x23, 8, 0xff, 0xdf, 0xff, 0xff, 0x0f]);
  assert.ok(!shifter.locked); assert.deepEqual(shifts, [1]);

  click.reply = RIDE_ON;
  await shifter.connect();
  assert.equal(shifter.status, 'on'); assert.ok(!shifter.locked);
  click.send(2, [0xff, 5, 0, 0xea, 5]);
  assert.ok(shifter.locked, 'it stops reporting buttons');
});

test('the device list only offers the side that was asked for', async () => {
  const click = fakeClick(), kinds = () => click.filters.splice(0).map(f => f.manufacturerData[0].dataPrefix[0]);
  click.reply = RIDE_ON;
  await new Shifter('left').connect(); assert.deepEqual(kinds(), [0x0b]);
  await new Shifter('right').connect(); assert.deepEqual(kinds(), [0x0a, 0x09]);
});

test('unlocks a Zwift Click with the answer to its challenge', async () => {
  const click = fakeClick(), shifter = new Shifter('left'), refused: string[] = [];
  shifter.addEventListener('refused', e => refused.push((e as CustomEvent<string>).detail));
  click.reply = [0xff, 3, 0, 7, 8, 9];
  await shifter.connect(); await settle();
  assert.ok(shifter.locked, 'nobody is logged in'); assert.deepEqual(click.written, []);

  shifter.unlock = async () => { throw new Error('offline'); };
  await shifter.connect(); await settle();
  assert.ok(shifter.locked); assert.deepEqual(refused, ['offline']);

  const asked: number[][] = [];
  shifter.unlock = async c => { asked.push([...c]); return Uint8Array.of(42, 43); };
  await shifter.connect(); await settle();
  assert.deepEqual(asked, [[7, 8, 9]]); assert.deepEqual(click.written, [[0xff, 4, 0, 42, 43]]);
  assert.ok(!shifter.locked);

  let answer = (_: Uint8Array) => {};
  shifter.unlock = () => new Promise(r => { answer = r; });
  await shifter.connect();
  const late = answer;
  await shifter.connect();
  late(Uint8Array.of(1)); await settle();
  assert.equal(click.written.length, 1, 'an answer for an earlier connection is dropped'); assert.ok(shifter.locked);
});
