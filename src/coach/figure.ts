// The coach himself: a drill sergeant on a road bike, built from primitives. All poses are solved in
// the space of `rig`: origin on the road under the bike, he rides towards -Z, his right hand is at +X.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Gesture, Mood } from './types.ts';

export interface Figure {
  object: THREE.Group;
  update(dt: number, cadence: number, camera: THREE.Vector3): void;
  perform(gesture: Gesture, mood: Mood, seconds: number): void;
  dispose(): void;
}

type Point = [number, number, number];
interface Arm {
  side: number; upper: THREE.Group; lower: THREE.Group; hand: THREE.Group; index: THREE.Group; fingers: THREE.Group;
}

const GESTURES: Gesture[] = ['ride', 'point', 'shout', 'clap', 'beckon', 'facepalm'];
const LEAN = [0.75, 0.2, 0.3, 0.08, 0.12, 0.28]; // of the torso, by gesture
const MOODS: Record<Mood, { brow: number; lift: number; red: number; energy: number; smile: number }> = {
  calm: { brow: 0.05, lift: 0, red: 0, energy: 0.75, smile: 0.2 },
  pushing: { brow: 0.4, lift: -0.004, red: 0.2, energy: 1.05, smile: 0 },
  furious: { brow: 0.68, lift: -0.01, red: 1, energy: 1.5, smile: -0.35 },
  proud: { brow: -0.35, lift: 0.022, red: 0, energy: 1, smile: 0.7 },
};

const WHEEL = 0.34, CRANK = 0.17, GEAR = 2.6;
const BRACKET: Point = [0, 0.29, 0], SEAT: Point = [0, 0.9, 0.17], REAR: Point = [0, WHEEL, 0.5], FRONT: Point = [0, WHEEL, -0.5];
const STEER: Point = [0, 0.86, -0.36], CROWN: Point = [0, 0.71, -0.4], BAR: Point = [0, 1.02, -0.46];
const HIPS: Point = [0, 1, 0.18];
const THIGH = 0.41, SHIN = 0.4, UPPER = 0.3, FOREARM = 0.29;
const SHOULDER = 0.37; // up the torso
const FACE = new THREE.Color('#e8a878'), RED = new THREE.Color('#e3200f');
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);

// Scratch values, so that a frame allocates nothing.
const eye = new THREE.Vector3(), look = new THREE.Vector3(), root = new THREE.Vector3(), goal = new THREE.Vector3();
const joint = new THREE.Vector3(), end = new THREE.Vector3(), pole = new THREE.Vector3(), dir = new THREE.Vector3();
const spot = new THREE.Vector3(), fingers = new THREE.Vector3(), palm = new THREE.Vector3(), across = new THREE.Vector3();
const basis = new THREE.Matrix4(), turnTo = new THREE.Quaternion();

/** Moves towards a target at the same speed for any frame rate. */
const damp = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);

const place = (g: THREE.BufferGeometry, [x, y, z]: Point, [rx, ry, rz]: Point = [0, 0, 0]) =>
  g.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
const box = (size: Point, at: Point, turn?: Point) => place(new THREE.BoxGeometry(...size), at, turn);
const ball = (r: number, at: Point, scale: Point = [1, 1, 1]) => place(new THREE.SphereGeometry(r, 12, 8).scale(...scale), at);
const pill = (r: number, length: number, at: Point, turn?: Point) => place(new THREE.CapsuleGeometry(r, length, 3, 8), at, turn);
const rod = (a: Point, b: Point, ra: number, rb = ra) => {
  const from = new THREE.Vector3(...a), along = new THREE.Vector3(...b).sub(from), length = along.length();
  return new THREE.CylinderGeometry(rb, ra, length, 7).translate(0, length / 2, 0)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, along.normalize())).translate(...a);
};
/** One slice of the jersey: radius and height, from bottom to top. */
const slice = (...profile: [number, number][]) =>
  new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 12).scale(1, 1, 0.75);

/** Two bones from root to goal, bent towards pole. Fills joint and end; end stops where the limb is stretched. */
function bend(l1: number, l2: number) {
  dir.subVectors(goal, root);
  const reach = THREE.MathUtils.clamp(dir.length(), Math.abs(l1 - l2) + 0.02, l1 + l2 - 0.001);
  dir.normalize();
  const along = (l1 * l1 - l2 * l2 + reach * reach) / (2 * reach);
  pole.addScaledVector(dir, -pole.dot(dir)).normalize();
  joint.copy(root).addScaledVector(dir, along).addScaledVector(pole, Math.sqrt(Math.max(0, l1 * l1 - along * along)));
  end.copy(root).addScaledVector(dir, reach);
}
/** Bones hang along -Y, because legs mostly do: the turn from there is never ambiguous. */
function stretch(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) {
  bone.position.copy(from);
  bone.quaternion.setFromUnitVectors(DOWN, across.subVectors(to, from).normalize());
}

export function createFigure(): Figure {
  const object = new THREE.Group(), rig = new THREE.Group();
  object.add(rig);
  const materials = new Map<string, THREE.MeshLambertMaterial>();
  const paint = (color: string) => {
    let m = materials.get(color);
    if (!m) materials.set(color, m = new THREE.MeshLambertMaterial({ color, flatShading: true }));
    return m;
  };
  /** Everything of one colour in one part is a single mesh, to save draw calls. */
  const mesh = (parent: THREE.Object3D, color: string | THREE.Material, ...parts: THREE.BufferGeometry[]) => {
    const m = new THREE.Mesh(mergeGeometries(parts), typeof color === 'string' ? paint(color) : color);
    for (const p of parts) p.dispose();
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  const group = (parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };

  const skin = '#e8a878', pink = '#ff2d87', yellow = '#ffe11a', teal = '#00c2b2', black = '#1b1b22', white = '#fafafa', steel = '#c9d0d8';
  const face = new THREE.MeshLambertMaterial({ color: FACE, flatShading: true });
  materials.set('face', face);

  // Bike
  mesh(rig, '#19c4ff', rod(BRACKET, SEAT, 0.022), rod(BRACKET, CROWN, 0.026), rod([0, 0.83, 0.155], STEER, 0.022), rod(STEER, CROWN, 0.026),
    ...[-0.05, 0.05].flatMap((x) => [rod(BRACKET, [x, REAR[1], REAR[2]], 0.012), rod([0, 0.8, 0.15], [x, REAR[1], REAR[2]], 0.011),
      rod(CROWN, [x, FRONT[1], FRONT[2]], 0.015)]));
  mesh(rig, black, rod(STEER, BAR, 0.018), rod([-0.25, BAR[1], BAR[2]], [0.25, BAR[1], BAR[2]], 0.017),
    ball(0.1, [0, 0.92, 0.19], [0.8, 0.25, 1.4]), box([0.04, 0.03, 0.12], [0, 0.915, 0.04]));
  const wheels = [REAR, FRONT].map((hub) => {
    const wheel = group(rig, ...hub);
    mesh(wheel, black, new THREE.TorusGeometry(WHEEL - 0.022, 0.022, 6, 28).rotateY(Math.PI / 2));
    mesh(wheel, yellow, new THREE.TorusGeometry(WHEEL - 0.052, 0.014, 4, 28).rotateY(Math.PI / 2));
    mesh(wheel, steel, rod([-0.05, 0, 0], [0.05, 0, 0], 0.022), ...Array.from({ length: 10 }, (_, i) => {
      const a = i / 10 * Math.PI * 2;
      return rod([0, 0, 0], [0, Math.cos(a) * 0.29, Math.sin(a) * 0.29], 0.004);
    }));
    return wheel;
  });
  const cranks = group(rig, ...BRACKET);
  mesh(cranks, steel, rod([-0.08, 0, 0], [0.08, 0, 0], 0.018), rod([0.08, 0, 0], [0.08, CRANK, 0], 0.014), rod([-0.08, 0, 0], [-0.08, -CRANK, 0], 0.014),
    new THREE.TorusGeometry(0.085, 0.009, 4, 20).rotateY(Math.PI / 2).translate(0.055, 0, 0),
    rod([0.055, -0.085, 0], [0.055, 0.085, 0], 0.008), rod([0.055, 0, -0.085], [0.055, 0, 0.085], 0.008));

  // Legs
  mesh(rig, black, ball(0.17, [0, 1.01, 0.19], [1, 0.75, 0.9]));
  const legs = [-1, 1].map((side) => {
    const thigh = group(rig), shin = group(rig), foot = group(rig);
    mesh(thigh, black, rod([0, 0, 0], [0, -THIGH * 0.8, 0], 0.088, 0.066), ball(0.088, [0, 0, 0]));
    mesh(thigh, yellow, rod([0, -THIGH * 0.74, 0], [0, -THIGH * 0.84, 0], 0.072));
    mesh(thigh, skin, rod([0, -THIGH * 0.8, 0], [0, -THIGH, 0], 0.062, 0.055), ball(0.06, [0, -THIGH, 0]));
    mesh(shin, skin, rod([0, 0, 0], [0, -SHIN, 0], 0.054, 0.034), ball(0.056, [0, -0.13, 0.018], [0.9, 1.6, 1]));
    mesh(shin, white, rod([0, -SHIN * 0.6, 0], [0, -SHIN, 0], 0.05, 0.043));
    // The origin of the foot is the pedal.
    mesh(foot, pink, box([0.085, 0.06, 0.2], [0, 0.045, 0.02]), ball(0.045, [0, 0.045, -0.08], [0.95, 0.7, 1.2]), box([0.075, 0.06, 0.08], [0, 0.085, 0.08]));
    mesh(foot, black, box([0.09, 0.02, 0.08], [0, 0, 0]));
    return { side, thigh, shin, foot };
  });

  // Torso: turns and leans about the hips
  const torso = group(rig, ...HIPS);
  torso.rotation.order = 'YXZ';
  mesh(torso, pink, slice([0, -0.05], [0.15, -0.04], [0.18, 0.05]), slice([0.186, 0.13], [0.2, 0.3], [0.19, 0.38], [0.1, 0.43], [0, 0.44]),
    ball(0.13, [0, 0.12, -0.07], [1.1, 0.95, 1])); // a man of some experience
  mesh(torso, teal, slice([0.18, 0.05], [0.188, 0.13]), box([0.24, 0.09, 0.03], [0, 0.06, 0.135]));
  // The rider mostly sees his back, so that is where the rank goes.
  mesh(torso, yellow, ...[0.17, 0.235, 0.3].flatMap((y) => [-1, 1].map((s) => box([0.125, 0.032, 0.04], [s * 0.052, y, 0.142], [0, s * 0.3, -s * 0.5]))));
  mesh(torso, skin, rod([0, 0.4, 0], [0, 0.54, 0], 0.075, 0.07));
  mesh(torso, black, rod([-0.09, 0.42, -0.04], [0, 0.23, -0.2], 0.007), rod([0.09, 0.42, -0.04], [0, 0.23, -0.2], 0.007));
  mesh(torso, yellow, rod([-0.022, 0.205, -0.215], [0.022, 0.205, -0.215], 0.032), box([0.03, 0.022, 0.07], [0, 0.225, -0.245]));

  // Head: the origin is the top of the neck, he looks along -Z
  const head = group(rig);
  head.rotation.order = 'YXZ';
  mesh(head, face, ball(0.18, [0, 0.2, 0], [1, 1.1, 1]), ball(0.042, [0, 0.165, -0.19], [1, 0.9, 1]),
    ball(0.042, [-0.18, 0.19, 0], [0.5, 1, 0.8]), ball(0.042, [0.18, 0.19, 0], [0.5, 1, 0.8]));
  mesh(head, black, box([0.115, 0.066, 0.03], [-0.063, 0.215, -0.172], [0, 0.2, 0.06]), box([0.115, 0.066, 0.03], [0.063, 0.215, -0.172], [0, -0.2, -0.06]),
    box([0.04, 0.016, 0.02], [0, 0.23, -0.185]), rod([-0.12, 0.225, -0.15], [-0.18, 0.215, 0], 0.009), rod([0.12, 0.225, -0.15], [0.18, 0.215, 0], 0.009));
  mesh(head, yellow, new THREE.SphereGeometry(0.187, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.8, 1).translate(0, 0.275, 0));
  mesh(head, teal, place(new THREE.CylinderGeometry(0.13, 0.13, 0.014, 12), [0, 0.315, -0.14], [0.45, 0, 0]), // brim up: the brows must show
    new THREE.TorusGeometry(0.182, 0.014, 4, 16).rotateX(Math.PI / 2).translate(0, 0.283, 0));
  const jaw = mesh(head, face, ball(0.075, [0, 0.02, -0.062], [1.15, 0.85, 1]));
  const mouth = group(head, 0, 0.092, -0.148);
  mesh(mouth, '#4a0710', ball(0.056, [0, -0.045, 0], [1.1, 0.85, 0.5]));
  mesh(mouth, white, box([0.075, 0.016, 0.02], [0, -0.012, -0.018]));
  mesh(mouth, '#ff6b7d', ball(0.03, [0, -0.072, -0.012], [1.1, 0.5, 0.7]));
  const brown = '#5a2a0c';
  mesh(head, brown, ball(0.178, [0, 0.215, 0.024], [1, 0.7, 1])); // hair, only at the back
  const brows = [-1, 1].map((s) => {
    const b = group(head, s * 0.072, 0.268, -0.186);
    mesh(b, brown, box([0.108, 0.032, 0.035], [0, 0, 0], [0, -s * 0.25, 0]));
    return b;
  });
  const whiskers = [-1, 1].map((s) => {
    const w = group(head, s * 0.012, 0.128, -0.188);
    mesh(w, brown, pill(0.034, 0.055, [s * 0.045, -0.006, 0], [0, 0, s * 1.35]), rod([s * 0.075, -0.012, 0], [s * 0.155, 0.032, 0.012], 0.028, 0.006));
    return w;
  });
  const puffs = [-1, 1, -1, 1].map(() => mesh(head, white, ball(0.045, [0, 0, 0])));
  const horn = group(head);
  mesh(horn, '#ff3b1f', place(new THREE.CylinderGeometry(0.03, 0.115, 0.27, 12, 1, true), [0, 0, -0.18], [Math.PI / 2, 0, 0]),
    new THREE.TorusGeometry(0.115, 0.012, 5, 16).translate(0, 0, -0.315));
  mesh(horn, white, rod([0, 0, 0], [0, 0, -0.06], 0.035), rod([0, -0.02, -0.13], [0, -0.13, -0.13], 0.016));
  // Without this the open cone shows nothing from the front.
  paint('#ff3b1f').side = THREE.DoubleSide;

  // Arms. A hand has its origin at the wrist, the fingers along +Y and the palm towards +Z.
  const arms: Arm[] = [-1, 1].map((side) => {
    const upper = group(rig), lower = group(rig), hand = group(rig);
    mesh(upper, pink, ball(0.078, [0, 0, 0]), rod([0, 0, 0], [0, -UPPER * 0.62, 0], 0.074, 0.062));
    mesh(upper, teal, rod([0, -UPPER * 0.52, 0], [0, -UPPER * 0.68, 0], 0.068));
    mesh(upper, skin, rod([0, -UPPER * 0.6, 0], [0, -UPPER, 0], 0.05, 0.044), ball(0.046, [0, -UPPER, 0]));
    mesh(lower, skin, rod([0, 0, 0], [0, -FOREARM, 0], 0.05, 0.036));
    mesh(hand, white, box([0.125, 0.115, 0.06], [0, 0.06, 0]), rod([0, -0.03, 0], [0, 0.02, 0], 0.05), pill(0.023, 0.05, [side * 0.075, 0.06, 0.018], [0, 0, -side * 0.6]));
    const index = group(hand, side * 0.036, 0.11, 0), rest = group(hand, 0, 0.11, 0);
    mesh(index, white, pill(0.027, 0.12, [0, 0.055, 0]));
    mesh(index, '#ff3b1f', pill(0.031, 0.02, [0, 0.125, 0])); // seen head-on, the tip is all there is
    mesh(rest, white, ...[0.004, -0.028, -0.054].map((x) => pill(0.019, 0.065, [side * x, 0.035, 0])));
    return { side, upper, lower, hand, index, fingers: rest };
  });

  const weight: number[] = GESTURES.map((g) => g === 'ride' ? 1 : 0), speed: number[] = GESTURES.map(() => 0);
  const now = { ...MOODS.calm };
  let active = 0, mood: Mood = 'calm', left = 0, fresh = false;
  let clock = 0, beat = 0, crank = 0, wheel = 0, rpm = 0;
  let side = 1, yaw = Math.PI, lead = -1; // side 1: he turns over his left shoulder, and that arm leads
  let glance = 0, glancing = false, wait = 4;
  let curl = 0, straight = 0;

  /** Where one hand goes in a gesture: fills spot, fingers and palm, and how far the fingers are bent. */
  function pose(gesture: Gesture, s: number, leads: boolean) {
    curl = 1; straight = 0;
    const inTorso = () => { spot.applyMatrix4(torso.matrix); fingers.transformDirection(torso.matrix); palm.transformDirection(torso.matrix); };
    const inHead = () => { spot.applyMatrix4(head.matrix); fingers.transformDirection(head.matrix); palm.transformDirection(head.matrix); };
    if (gesture === 'ride') {
      spot.set(s * 0.2, 1.07, -0.39); fingers.set(0, -0.35, -1); palm.set(0, -1, 0.35);
    } else if (gesture === 'clap') {
      const open = Math.abs(Math.sin(beat * 8.5));
      spot.set(s * (0.036 + 0.17 * open), 0.36 - 0.03 * open, -0.36); fingers.set(-s * 0.1 + s * 0.4 * open, 1, -0.45); palm.set(-s, 0, 0);
      inTorso(); curl = 0.05;
    } else if (gesture === 'shout') {
      if (leads) { spot.set(s * 0.155, -0.075, -0.29); fingers.set(0, 1, -0.15); palm.set(-s, 0, 0.4); inHead(); }
      else { spot.set(s * 0.4, 0.5 + 0.07 * Math.sin(beat * 13), -0.12); fingers.set(-s * 0.15, 1, -0.2); palm.set(0, 0, -1); inTorso(); }
    } else if (!leads) {
      spot.set(s * 0.225, 0.03, -0.03); fingers.set(-s * 0.5, -0.6, -0.6); palm.set(-s, 0.3, 0.3); inTorso(); // fist on the hip
    } else if (gesture === 'point') {
      look.subVectors(eye, root).normalize();
      const pull = (0.5 + 0.5 * Math.cos(beat * 10)) ** 2;
      spot.copy(root).addScaledVector(look, (UPPER + FOREARM) * (0.985 - 0.17 * pull));
      fingers.copy(look); palm.copy(DOWN); straight = 1;
    } else if (gesture === 'beckon') {
      look.subVectors(eye, root).setY(0).normalize();
      const a = 0.85 - 0.8 * Math.cos(beat * 6), r = 0.53 - 0.13 * a;
      fingers.copy(look).multiplyScalar(Math.cos(a)).addScaledVector(UP, Math.sin(a));
      palm.copy(look).multiplyScalar(-Math.sin(a)).addScaledVector(UP, Math.cos(a));
      // Out to the side, so that the sweep does not hide his face
      spot.set(s * 0.13, 0, 0).transformDirection(torso.matrix).multiplyScalar(0.13).add(root).addScaledVector(fingers, r);
      curl = 0.45 * Math.max(0, Math.sin(a - 0.4));
    } else {
      spot.set(s * 0.065, 0.045, -0.262); fingers.set(-s * 0.3, 1, 0.12); palm.set(0, 0, 1); inHead(); curl = 0.12;
    }
  }

  function moveArm(arm: Arm, dt: number) {
    const s = arm.side, share = (1 + s * lead) / 2;
    root.set(s * 0.19, SHOULDER, 0).applyMatrix4(torso.matrix);
    goal.set(0, 0, 0);
    let bent = 0, index = 0;
    for (let i = 0; i < GESTURES.length; i++) for (const leads of [true, false]) {
      const w = weight[i] * (leads ? share : 1 - share);
      if (Math.abs(w) < 1e-5) continue;
      pose(GESTURES[i], s, leads);
      goal.addScaledVector(spot, w); bent += w * curl; index += w * (straight ? 0 : curl);
    }
    // On the way between bar and gesture the hand goes round the body, not through it.
    goal.addScaledVector(spot.set(s, 0, 0).transformDirection(torso.matrix), Math.max(0, weight[0] * (1 - weight[0])));
    pole.set(s, -0.7, 0.25).transformDirection(torso.matrix);
    bend(UPPER, FOREARM);
    stretch(arm.upper, root, joint);
    stretch(arm.lower, joint, end);
    arm.hand.position.copy(end);
    pose(GESTURES[active], s, share > 0.5);
    fingers.normalize();
    across.crossVectors(fingers, palm).normalize();
    basis.makeBasis(across, fingers, palm.crossVectors(across, fingers));
    arm.hand.quaternion.slerp(turnTo.setFromRotationMatrix(basis), 1 - Math.exp(-13 * dt));
    const big = weight[1] * share;
    arm.hand.scale.setScalar(1 + 0.45 * big);
    arm.index.scale.setScalar(1 + 0.25 * big);
    arm.index.position.x = s * 0.036 * (1 - big); // onto the line from shoulder to camera
    arm.index.rotation.x = index * 1.9;
    arm.fingers.rotation.x = bent * 1.9;
  }

  function moveLeg(leg: typeof legs[number]) {
    const a = leg.side > 0 ? crank : crank + Math.PI;
    leg.foot.position.set(leg.side * 0.125, BRACKET[1] + Math.cos(a) * CRANK, BRACKET[2] + Math.sin(a) * CRANK);
    leg.foot.rotation.x = -0.22 + 0.16 * Math.sin(a); // the heel comes up on the way back
    leg.foot.updateMatrix();
    root.set(leg.side * 0.09, 0.98, HIPS[2]);
    goal.set(0, 0.1, 0.09).applyMatrix4(leg.foot.matrix);
    pole.set(leg.side * 0.12, 0.2, -1);
    bend(THIGH, SHIN);
    stretch(leg.thigh, root, joint);
    stretch(leg.shin, joint, end);
  }

  function update(dt: number, cadence: number, camera: THREE.Vector3) {
    if (left > 0 && (left -= dt) <= 0) active = 0;
    for (let i = 0; i < weight.length; i++) {
      // A critically damped spring, solved exactly: soft at both ends, and the weights always add up to 1.
      const to = i === active ? 1 : 0, off = weight[i] - to, k = 8.5, step = (speed[i] + k * off) * dt, fade = Math.exp(-k * dt);
      weight[i] = to + (off + step) * fade;
      speed[i] = (speed[i] - k * step) * fade;
    }
    const aim = MOODS[mood];
    for (const key of ['brow', 'lift', 'red', 'energy', 'smile'] as const) now[key] = damp(now[key], aim[key], 6, dt);
    const ride = weight[0], turned = 1 - ride, talk = Math.max(0, turned - weight[5]);
    clock += dt;
    beat += dt * now.energy; // summed up, so that a new mood changes the pace without a jump
    rpm = damp(rpm, cadence, 4, dt);
    crank = (crank - rpm / 60 * Math.PI * 2 * dt) % (Math.PI * 2);
    wheel = (wheel - rpm / 60 * Math.PI * 2 * GEAR * dt) % (Math.PI * 2);
    cranks.rotation.x = crank;
    for (const w of wheels) w.rotation.x = wheel;
    rig.rotation.z = Math.sin(crank) * 0.022 * Math.min(1, rpm / 60);

    rig.updateWorldMatrix(true, false);
    eye.copy(camera).applyMatrix4(basis.copy(rig.matrixWorld).invert());

    // Which way round? Right behind him both are fine, so he keeps his side until the other is clearly shorter.
    let angle = Math.atan2(-eye.x, HIPS[2] - eye.z);
    if (fresh && ride > 0.97) side = Math.abs(angle) > 2.8 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(angle) || 1;
    fresh = false;
    if (angle * side < 0) {
      if (Math.abs(angle) > Math.PI - 0.6) angle += side * Math.PI * 2;
      else side = -side;
    }
    yaw = damp(yaw, angle, 14, dt);
    lead = damp(lead, -side, 12, dt);

    if ((wait -= dt) <= 0) {
      glancing = !glancing && active === 0;
      wait = glancing ? 1.3 : 5 + Math.random() * 6;
    }
    glance = damp(glance, glancing && active === 0 ? side : 0, 7, dt);
    const peek = glance * ride;

    let lean = 0;
    for (let i = 0; i < weight.length; i++) lean += weight[i] * LEAN[i];
    const fury = now.red * now.red * turned;
    torso.rotation.set(
      -lean + 0.05 * talk * now.energy * Math.sin(beat * 10) - 0.012 * ride * Math.sin(crank * 2),
      yaw * (0.7 + 0.15 * weight[3]) * turned + peek * 0.4,
      0.035 * ride * Math.sin(crank) + 0.05 * talk * Math.sin(beat * 4.3));
    torso.position.set(0, HIPS[1] + 0.012 * talk * Math.abs(Math.sin(beat * 5)), HIPS[2]);
    torso.updateMatrix();

    head.position.set(0, 0.47, 0).applyMatrix4(torso.matrix);
    look.copy(eye).sub(head.position).setY(eye.y - head.position.y - 0.2).normalize();
    head.rotation.set(
      Math.asin(THREE.MathUtils.clamp(look.y, -1, 1)) * turned - 0.08 * ride - 0.32 * weight[5] + 0.05 * talk * now.energy * Math.sin(beat * 11 + 1),
      yaw * turned + peek * 2.1 + 0.26 * weight[5] * Math.sin(clock * 6.5) + 0.035 * fury * Math.sin(clock * 61),
      0.09 * talk * Math.sin(beat * 5.2) + 0.03 * fury * Math.sin(clock * 53));
    head.position.x += 0.005 * fury * Math.sin(clock * 71);
    head.updateMatrix();

    // Two waves out of step look like syllables; the slow one leaves a breath between sentences.
    const flap = Math.abs(0.6 * Math.sin(clock * 13) + 0.45 * Math.sin(clock * 20.7)) * (0.65 + 0.35 * Math.sin(clock * 2.9));
    const open = talk * Math.min(1, flap * (0.75 + 0.35 * now.energy) + 0.3 * weight[2]);
    mouth.scale.set(1 + 0.25 * now.smile - 0.2 * open, 0.16 + 1.05 * open, 1);
    jaw.position.y = -0.05 * open;
    for (const [i, s] of [-1, 1].entries()) {
      brows[i].position.y = 0.268 + now.lift + 0.012 * open + 0.02 * weight[5];
      brows[i].rotation.z = s * (now.brow - 0.7 * weight[5]);
      whiskers[i].rotation.z = s * (0.35 * now.smile + 0.22 * open - 0.1);
    }
    face.color.lerpColors(FACE, RED, now.red * (0.72 + 0.12 * Math.sin(clock * 9)));
    for (const [i, puff] of puffs.entries()) {
      const age = (clock * 1.6 + (i >> 1) * 0.5) % 1, s = i % 2 ? 1 : -1, size = fury * Math.sin(age * Math.PI);
      puff.visible = size > 0.01;
      puff.position.set(s * (0.21 + 0.16 * age), 0.21 + 0.2 * age, 0);
      puff.scale.setScalar(Math.max(0.01, size));
    }
    horn.visible = weight[2] > 0.02;
    horn.position.set(lead * 0.085, 0.05, -0.17);
    horn.rotation.y = -lead * 0.32;
    horn.scale.setScalar(Math.max(0.01, weight[2]));

    for (const arm of arms) moveArm(arm, dt);
    for (const leg of legs) moveLeg(leg);
  }

  return {
    object, update,
    perform(gesture, nextMood, seconds) {
      active = GESTURES.indexOf(gesture);
      mood = nextMood;
      left = seconds;
      fresh = true;
    },
    dispose() {
      object.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
      for (const m of materials.values()) m.dispose();
    },
  };
}
