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

test('a locked Zwift Click connects but says so, until a button works', async () => {
  let reply = [0xff, 3];
  const chars = new Map<string, any>();
  const send = (n: number, bytes: number[]) => {
    const c = chars.get(`0000000${n}-19ca-4651-86e5-fa29dcdd09d1`);
    c.value = new DataView(Uint8Array.from(bytes).buffer);
    c.dispatchEvent(new Event('characteristicvaluechanged'));
  };
  const getCharacteristic = async (uuid: string) => {
    if (!chars.has(uuid)) chars.set(uuid, Object.assign(new EventTarget(), {
      properties: { write: true }, startNotifications: async () => {}, writeValueWithResponse: async () => send(4, reply),
    }));
    return chars.get(uuid);
  };
  const click = Object.assign(new EventTarget(), { id: 'click', name: 'Zwift Click', gatt: {
    connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic }) }),
    disconnect() { chars.clear(); },
  } });
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { requestDevice: async () => click } });

  const shifter = new Shifter(), shifts: number[] = [];
  shifter.addEventListener('shift', e => shifts.push((e as CustomEvent<number>).detail));
  await shifter.connect();
  assert.equal(shifter.status, 'on'); assert.ok(shifter.locked);
  send(2, [0x23, 8, 0xff, 0xff, 0xff, 0xff, 0x0f]);
  assert.ok(shifter.locked, 'no button is pressed yet');
  send(2, [0x23, 8, 0xff, 0xdf, 0xff, 0xff, 0x0f]);
  assert.ok(!shifter.locked); assert.deepEqual(shifts, [1]);

  reply = [...new TextEncoder().encode('RideOn')];
  await shifter.connect();
  assert.equal(shifter.status, 'on'); assert.ok(!shifter.locked);
});
