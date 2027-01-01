// One-hour workouts that come with the app, from light to hard. Each is added once, by its id.

const bursts = '4x (2m45s 82%, 15s 130%)', overUnders = '4x (2m 95%, 1m 105%)', fast = '10x (40s 118%, 20s 50%)';

export const HOUR_WORKOUTS = [
  { id: 'recovery-hour', name: 'Recovery hour', text: '10m 40-55%\n45m 55%\n5m 50-40%\n' },
  { id: 'endurance-waves', name: 'Endurance waves 4×10', text: '10m 50-65%\n4x (5m 65%, 5m 72%)\n10m 60-40%\n' },
  { id: 'endurance-pickups', name: 'Endurance with pick-ups 8×15s', text: '10m 50-65%\n8x (4m45s 67%, 15s 110%)\n10m 60-40%\n' },
  { id: 'endurance-steps', name: 'Endurance steps 65-70-75', text: '10m 50-65%\n15m 65%\n15m 70%\n12m 75%\n8m 60-40%\n' },
  { id: 'light-tempo-4x7', name: 'Light tempo 4×7', text: '10m 50-70%\n4x (7m 78%, 4m 58%)\n6m 60-40%\n' },
  { id: 'tempo-2x20', name: 'Tempo 2×20', text: '10m 50-75%\n20m 80%\n4m 55%\n20m 83%\n6m 60-40%\n' },
  { id: 'tempo-bursts', name: 'Tempo with bursts 3×12', text: `10m 50-75%\n${bursts}\n4m 55%\n${bursts}\n4m 55%\n${bursts}\n6m 60-40%\n` },
  { id: 'threshold-4x8', name: 'Threshold 4×8', text: '10m 50-75%\n4x (8m 98%, 3m 50%)\n6m 60-40%\n' },
  { id: 'over-unders-3x12', name: 'Over-unders 3×12', text: `10m 50-75%\n${overUnders}\n4m 50%\n${overUnders}\n4m 50%\n${overUnders}\n6m 60-40%\n` },
  { id: 'vo2-40-20', name: 'VO2 40/20 3×10', text: `12m 50-80%\n${fast}\n5m 50%\n${fast}\n5m 50%\n${fast}\n8m 60-40%\n` },
];

/** One-minute steps until the rider can't go on, which is usually around 130% of FTP, then a cool-down to skip to. */
export const RAMP_TEST = {
  id: 'ramp-test', name: 'Ramp test', test: true as const,
  text: `# Finds your FTP. When you can't go on, press → to cool down.\n5m 45-55%\n${Array.from({ length: 26 }, (_, i) => `1m ${52 + i * 6}%`).join('\n')}\n5m 45%\n`,
};
