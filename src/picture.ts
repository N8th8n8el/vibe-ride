import { bin, powerWindow, slopeColor, smooth, zoneColor } from './chart.ts';
import { burned, type RideFile } from './history.ts';

const SIZE = 1080, LEFT = 72, RIGHT = SIZE - 72, TOP = 330, BOTTOM = 800;
const TEXT = '#f2f4f5', MUTED = '#a3abb2';

/** Altitude at n + 1 evenly spaced distances. Expects distances that never fall. */
export function profile(ride: RideFile, n: number): number[] {
  const { samples } = ride, end = samples.at(-1)!.distance!;
  let j = 0;
  return Array.from({ length: n + 1 }, (_, i) => {
    const d = i / n * end;
    while (j < samples.length - 2 && samples[j + 1].distance! < d) j++;
    const a = samples[j], b = samples[j + 1] ?? a, gap = b.distance! - a.distance!;
    return a.altitude! + (gap > 0 ? Math.min(Math.max((d - a.distance!) / gap, 0), 1) * (b.altitude! - a.altitude!) : 0);
  });
}

/** A square picture to post with a ride: altitude for routes, power for workouts. */
export function drawPicture(canvas: HTMLCanvasElement, ride: RideFile, date: string, time: (s: number) => string) {
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext('2d')!;
  const font = (size: number, weight = 400) => { c.font = `${weight} ${size}px system-ui, sans-serif`; };
  const write = (text: string, x: number, y: number, color = TEXT, align: CanvasTextAlign = 'left') => { c.fillStyle = color; c.textAlign = align; c.fillText(text, x, y); };
  const fit = (text: string, width: number) => {
    if (c.measureText(text).width <= width) return text;
    const letters = [...text];
    while (letters.length && c.measureText(letters.join('') + '…').width > width) letters.pop();
    return letters.join('').trimEnd() + '…';
  };
  const line = (points: [number, number][]) => { c.beginPath(); points.forEach(([x, y]) => c.lineTo(x, y)); c.stroke(); };

  c.fillStyle = '#15181b'; c.fillRect(0, 0, SIZE, SIZE);
  c.textBaseline = 'alphabetic'; c.lineJoin = c.lineCap = 'round';
  font(60, 700); write(fit(ride.name, RIGHT - LEFT), LEFT, 136);
  font(32); write(date, LEFT, 192, MUTED);

  const width = RIGHT - LEFT, height = BOTTOM - TOP;
  /** Filled columns on whole pixels, so that no seams show. */
  const columns = (n: number, y: (i: number) => [number, number] | null, color: (i: number) => string) => {
    for (let i = 0; i < n; i++) {
      const ys = y(i);
      if (!ys) continue;
      const a = Math.floor(LEFT + i / n * width), b = Math.ceil(LEFT + (i + 1) / n * width);
      c.fillStyle = color(i);
      c.beginPath(); c.moveTo(a, BOTTOM); c.lineTo(a, ys[0]); c.lineTo(b, ys[1]); c.lineTo(b, BOTTOM); c.fill();
    }
  };
  font(28);
  if (ride.kind === 'route') {
    const n = 400, ele = profile(ride, n), length = ride.samples.at(-1)!.distance!;
    const low = Math.min(...ele), top = Math.max(...ele), high = Math.max(top, low + 60);
    const y = (m: number) => BOTTOM - 40 - (m - low) / (high - low) * (height - 40);
    const near = Math.max(1, Math.ceil(50 / (length / n || 1))); // slope over 100 m, or the whole ride if shorter
    const slope = (i: number) => {
      const a = Math.max(0, i - near), b = Math.min(n, i + near);
      return length ? (ele[b] - ele[a]) / ((b - a) * length / n) : 0;
    };
    columns(n, i => [y(ele[i]), y(ele[i + 1])], i => slopeColor(slope(i)));
    c.strokeStyle = TEXT; c.lineWidth = 4;
    line(ele.map((m, i) => [LEFT + i / n * width, y(m)]));
    write(`Altitude, ${Math.round(low)} to ${Math.round(top)} m`, LEFT, TOP - 40, MUTED);
    write('0 km', LEFT, BOTTOM + 44, MUTED); write(`${(length / 1000).toFixed(1)} km`, RIGHT, BOTTOM + 44, MUTED, 'right');
  } else {
    const n = Math.min(600, ride.samples.length), window = powerWindow(ride.seconds);
    const power = bin(smooth(ride.samples.map(s => s.power), window), n) as number[], target = bin(ride.samples.map(s => s.target), n);
    const planned = target.some(t => t !== null);
    const peak = Math.max(ride.ftp * 1.1, ...power, ...target.map(t => t ?? 0)) * 1.04;
    const y = (w: number) => BOTTOM - w / peak * height;
    // The blocks as planned with the ridden power on top, or the ridden power alone.
    columns(n, i => { const w = planned ? target[i] : power[i]; return w === null ? null : [y(w), y(w)]; }, i => zoneColor((planned ? target[i]! : power[i]) / ride.ftp));
    c.strokeStyle = MUTED; c.lineWidth = 2; c.setLineDash([8, 10]); line([[LEFT, y(ride.ftp)], [RIGHT, y(ride.ftp)]]); c.setLineDash([]);
    c.strokeStyle = '#15181b'; c.lineWidth = 9; const ridden = power.map((w, i): [number, number] => [LEFT + (i + .5) / n * width, y(w)]); line(ridden);
    c.strokeStyle = TEXT; c.lineWidth = 4; line(ridden);
    write(planned ? 'Power (line) and target (blocks)' : 'Power', LEFT, TOP - 40, MUTED);
    write(`- - FTP ${ride.ftp} W`, RIGHT, TOP - 40, MUTED, 'right');
    write('0:00', LEFT, BOTTOM + 44, MUTED); write(time(ride.seconds), RIGHT, BOTTOM + 44, MUTED, 'right');
  }

  const stats = [
    ...(ride.kind === 'route' ? [['Distance', `${(ride.distance! / 1000).toFixed(1)} km`], ['Climbed', `${ride.climbed} m`]] : []),
    ['Time', time(ride.seconds)], ['Average power', `${ride.power} W`],
    ...(ride.kind === 'route' ? [] : [['Mechanical work', `${ride.work} kJ`], ['Burned (active)', `${burned(ride.work)} kcal`], ...(ride.heart === null ? [] : [['Average heart rate', `${ride.heart} bpm`]])]),
  ];
  const small = stats.length > 4;
  stats.forEach(([label, value], i) => {
    const x = LEFT + i * width / stats.length;
    font(small ? 21 : 26); write(label, x, 926, MUTED);
    font(small ? 40 : 48, 700); write(value, x, 984);
  });
}
