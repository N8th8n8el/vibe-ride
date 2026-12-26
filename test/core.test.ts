import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../src/core.ts';

const view = (...bytes: number[]) => new DataView(Uint8Array.from(bytes).buffer);

test('parses workout text', () => {
  const s = c.parseWorkout('# hi\n10m 50-75%\n3x (1m30s 110%, 1:00 55%)\n2x 30s 300w, 30s 100W # x');
  assert.equal(s.length, 11);
  assert.deepEqual(s[0], { duration: 600, start: 50, end: 75, unit: '%' });
  assert.deepEqual(s[1], { duration: 90, start: 110, end: 110, unit: '%' });
  assert.equal(s[2].duration, 60);
  assert.deepEqual(s[7], { duration: 30, start: 300, end: 300, unit: 'w' });
});

test('rejects bad text with the line number', () => {
  for (const s of ['5m', '5 90%', '0m 90%', '5m 900%', '5m 90', '999x (1m 50%)', '5m 90%,', 'm 50%'])
    assert.throws(() => c.parseWorkout('5m 50%\n' + s), { line: 2 }, s);
});

test('formatting round-trips', () => {
  for (const s of ['1h5m30s 80%', '10m 50-75%', '45s 220w']) assert.equal(c.formatStep(c.parseWorkout(s)[0]), s);
});

test('converts zwo', () => {
  const r = c.convertZWO(`<workout_file><name>Test &amp; Go</name><workout>
    <Warmup Duration="600" PowerLow="0.5" PowerHigh="0.75"/>
    <SteadyState Duration="300" Power="0.9"><textevent timeoffset="0" message="a > b"/></SteadyState>
    <IntervalsT Repeat="5" OnDuration="180" OffDuration="120" OnPower="1.1" OffPower="0.55"/>
    <Cooldown Duration="300" PowerLow="0.4" PowerHigh="0.6"/>
    <MaxEffort Duration="20"/></workout></workout_file>`);
  assert.equal(r.name, 'Test & Go');
  assert.equal(r.text, '10m 50-75%\n5m 90%\n5x (3m 110%, 2m 55%)\n5m 60-40%\n# skipped unsupported block: MaxEffort\n');
  assert.equal(c.parseWorkout(r.text).length, 13);
  assert.throws(() => c.convertZWO('nope'));
});

test('trainer packets', () => {
  assert.deepEqual([...c.targetPower(300)], [0x05, 0x2c, 0x01]);
  assert.deepEqual(c.parseBikeData(view(0x44, 0, 0x10, 0x0e, 0xb4, 0, 0xfa, 0)), { power: 250, cadence: 90, speed: 10 });
  assert.equal(c.parseBikeData(view(0x44, 0, 0x10)).power, null); // truncated
});

test('pedal packets and cadence across counter wrap', () => {
  assert.deepEqual(c.parsePower(view(0x21, 0, 0xc8, 0, 0x64, 5, 0, 0, 4)), { power: 200, revs: 5, time: 1024 });
  const k = new c.CadenceCounter();
  k.update(65535, 65024, 0);
  assert.equal(k.update(0, 0, 500), 120);
  assert.equal(k.update(0, 0, 1500), 120);
  assert.equal(k.update(0, 0, 3500), 0);
});

test('engine walks a workout', () => {
  const e = new c.Engine(c.parseWorkout('100s 50-100%\n60s 200w'), 200);
  assert.equal(e.target, 100);
  e.advance(50); assert.equal(e.target, 150);
  e.skip(); assert.equal(e.target, 200); assert.equal(e.position!.remaining, 60);
  e.bias = 1.1; assert.ok(Math.abs(e.target! - 220) < 0.001);
  e.back(); assert.equal(e.elapsed, 0);
  e.advance(1000); assert.ok(e.finished); assert.equal(e.target, null);
});

test('power match converges and is bounded', () => {
  const m = new c.PowerMatch();
  for (let i = 0; i < 200; i++) m.update(210, 200, 1);
  assert.ok(Math.abs(m.command(200) - 190) < 0.5);
  for (let i = 0; i < 200; i++) m.update(300, 200, 1);
  assert.equal(m.command(200), 176);
});

test('exports TCX', () => {
  const xml = c.exportTCX([0, 1000].map(t => ({ t, power: 200, cadence: 90 })));
  assert.match(xml, /<TotalTimeSeconds>2</); assert.match(xml, /<Watts>200</);
});

test('heart rate packets and export', () => {
  const v = (...b: number[]) => new DataView(Uint8Array.from(b).buffer);
  assert.equal(c.parseHeartRate(v(0x16, 142, 0x10, 2)), 142); // 8 bit, with beat intervals
  assert.equal(c.parseHeartRate(v(0x01, 142, 0)), 142);        // 16 bit
  assert.equal(c.parseHeartRate(v(0, 0)), null);
  assert.equal(c.parseHeartRate(v(0)), null);
  const xml = c.exportTCX([142, null].map((heart, i) => ({ t: i * 1000, power: 200, cadence: 90, heart })));
  assert.equal(xml.match(/<HeartRateBpm><Value>142<\/Value><\/HeartRateBpm><Cadence>/g)?.length, 1);
});
