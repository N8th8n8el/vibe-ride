// What the parts of the coach agree on. The brain decides, the voice speaks, the stage shows it.

export type Mood = 'calm' | 'pushing' | 'furious' | 'proud';
export type Gesture = 'ride' | 'point' | 'shout' | 'clap' | 'beckon' | 'facepalm';
export type Sound = 'whistle' | 'airhorn' | 'cheer' | 'drum';

/** What the coach sees of the ride, four times a second. */
export interface RideState {
  kind: 'workout' | 'route';
  seconds: number;         // ridden so far, without pauses
  progress: number;        // 0 to 1, of what this ride set out to do
  left: number | null;     // s to the end, null when unknown
  paused: boolean;
  power: number | null;    // W, 3 s average
  cadence: number | null;  // rpm
  heart: number | null;    // bpm
  ftp: number;             // W
  pace: number;            // W the coach asks for right now
  slope: number;           // fraction, 0.08 = 8%
  /** Only in workouts: the current block. nextPace is null in the last one. */
  block: { index: number; count: number; remaining: number; nextPace: number | null } | null;
}

/** One thing the coach does. */
export interface Order { say: string; mood: Mood; gesture: Gesture; sound?: Sound }

/** The road ahead, by distance in metres. */
export interface Course {
  altitude(d: number): number; // m
  side(d: number): number;     // m to the right of a straight line; gentle bends
}

/** What the stage draws in one frame. */
export interface Frame {
  dt: number;       // s since the last frame, at most 0.1
  distance: number; // m along the course
  speed: number;    // m/s, 0 while paused
  cadence: number;  // rpm of the coach's legs
  slope: number;
  gap: number;      // m the coach is ahead of the rider, about 5 to 12
}
