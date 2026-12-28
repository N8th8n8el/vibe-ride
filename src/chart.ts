import type { Sample } from './core.ts';

interface Chart {
  label: string; unit: string; color: string; fromZero?: boolean;
  value: (s: Sample) => number | null | undefined;
  target?: (s: Sample) => number | null | undefined;
}
type Values = (number | null)[];

/** Averages into at most n steps, so that long rides stay readable. */
export function bin(values: (number | null | undefined)[], n: number): Values {
  const count = Math.min(n, values.length);
  return Array.from({ length: count }, (_, i) => {
    const part = values.slice(Math.floor(i * values.length / count), Math.floor((i + 1) * values.length / count)).filter(v => v != null);
    return part.length ? part.reduce((a, b) => a + b) / part.length : null;
  });
}

/** At most three round values from low to high. */
export function ticks(low: number, high: number): number[] {
  for (let power = 1; ; power *= 10) for (const factor of [1, 2, 2.5, 5]) {
    const step = power * factor, first = Math.ceil(low / step), count = Math.floor(high / step) - first + 1;
    if (Number.isInteger(step) && count <= 3) return Array.from({ length: Math.max(0, count) }, (_, i) => (first + i) * step);
  }
}
/** Labelled horizontal lines, given the scale from values to percent of the height. */
export const gridLines = (low: number, high: number, y: (v: number) => number) =>
  ticks(low, high).map(v => `<b style="--y:${y(v).toFixed(1)}%"></b><span style="--y:${y(v).toFixed(1)}%">${v}</span>`).join('');

/** Charts below each other on one time axis, with a shared crosshair. */
export function drawCharts(box: HTMLElement, samples: Sample[], charts: Chart[], time: (s: number) => string) {
  const parts = charts.map(({ label, unit, color, fromZero, value, target }) => {
    const values = bin(samples.map(value), 400), targets: Values = target ? bin(samples.map(target), 400) : [];
    const known = [...values, ...targets].filter(v => v !== null);
    if (!known.length) return null;
    const n = values.length, top = Math.max(...known), low = fromZero ? 0 : Math.min(...known);
    const high = Math.max(top, low + (fromZero ? 1 : 20));
    const x = (i: number) => n > 1 ? i / (n - 1) * 100 : 50, y = (v: number) => 97 - (v - low) / (high - low) * 92;
    const path = (vs: Values) => vs.map((v, i) => v === null ? '' : `${i && vs[i - 1] !== null ? 'L' : 'M'}${x(i).toFixed(2)},${y(v).toFixed(2)}`).join('');
    const hasTarget = targets.some(v => v !== null);

    const figure = document.createElement('figure');
    figure.innerHTML = `<figcaption><span class="title"></span><span class="readout"></span></figcaption>
      <div class="plot"><div class="grid"></div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img"><path class="goal"/><path class="value"/></svg><i hidden></i></div>`;
    const $ = (s: string) => figure.querySelector<HTMLElement>(s)!;
    $('.title').textContent = `${label}, ${unit}`;
    if (hasTarget) $('.title').insertAdjacentHTML('beforeend', ' <span class="legend"><b></b> ridden <b class="goal"></b> target</span>');
    figure.style.setProperty('--series', color);
    $('.grid').innerHTML = gridLines(low, high, y);
    $('svg').setAttribute('aria-label', `${label} over the ride, from ${Math.round(Math.min(...known))} to ${Math.round(top)} ${unit}`);
    $('path.goal').setAttribute('d', path(targets)); $('path.value').setAttribute('d', path(values));
    return { figure, line: $('i'), readout: $('.readout'), show(at: number) {
      const i = Math.round(at * (n - 1)), v = values[i], t = targets[i];
      return `${v === null ? '–' : Math.round(v)} ${unit}${t != null ? ` · target ${Math.round(t)}` : ''} at ${time(at * samples.length)}`;
    } };
  }).filter(p => p !== null);
  box.replaceChildren(...parts.map(p => p.figure));
  box.onpointermove = e => {
    const area = box.querySelector('.plot')?.getBoundingClientRect();
    if (!area) return;
    const at = Math.min(Math.max((e.clientX - area.left) / area.width, 0), 1);
    for (const p of parts) { p.line.hidden = false; p.line.style.left = `${at * 100}%`; p.readout.textContent = p.show(at); }
  };
  box.onpointerleave = () => { for (const p of parts) { p.line.hidden = true; p.readout.textContent = ''; } };
}

/** An SVG path through values by position, on a scale of 0 to 100 from high to low. Gaps in the readings stay gaps. */
export function linePath(trace: [x: number, value: number | null][], fromZero = false) {
  let low = Infinity, high = -Infinity;
  for (const [, v] of trace) if (v !== null) { low = Math.min(low, v); high = Math.max(high, v); }
  if (low > high) return null;
  if (fromZero) low = 0;
  high = Math.max(high, low + 20); // so that small changes don't look dramatic
  const y = (v: number) => 95 - (v - low) / (high - low) * 90;
  const d = trace.map(([x, v], i) => v === null ? '' : `${i && trace[i - 1]![1] !== null ? 'L' : 'M'}${x.toFixed(1)},${y(v).toFixed(1)}`).join('');
  return { d, low, high, y };
}

/** Averages every value with its neighbours, looking equally far back and ahead so that nothing shifts in time. */
export function smooth(values: (number | null | undefined)[], width: number): Values {
  const reach = Math.floor(width / 2);
  return values.map((v, i) => {
    if (v == null) return null; // gaps stay gaps
    let sum = 0, count = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(values.length - 1, i + reach); j++) if (values[j] != null) { sum += values[j]!; count++; }
    return sum / count;
  });
}
/** Seconds to average power over in graphs. Trainers swing every 8 to 10 s; short tests have blocks that long. */
export const powerWindow = (seconds: number) => seconds < 300 ? 5 : 15;

export const zoneColor = (f: number) => f < .6 ? '#8a939b' : f < .76 ? '#3d86d8' : f < .91 ? '#35a162' : f < 1.06 ? '#d9a51d' : f < 1.21 ? '#e0762a' : '#cf3d3d';
export const slopeColor = (s: number) => s < -.01 ? '#6fa8dc' : s < .02 ? '#8a939b' : s < .04 ? '#35a162' : s < .06 ? '#d9a51d' : s < .09 ? '#e0762a' : '#cf3d3d';
