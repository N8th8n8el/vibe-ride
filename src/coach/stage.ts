import * as THREE from 'three';
import { createFigure } from './figure.ts';
import { createWorld, FOG } from './world.ts';
import type { Course, Order } from './types.ts';

/** Where the ride is, given with every tick. The stage fills in the frames between them. */
export interface Position { distance: number; speed: number; cadence: number; slope: number; lag: number } // lag: 0 on pace, 1 at a standstill

const ease = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));

/** The coach, the road and the view of the rider. Throws where WebGL is missing. */
export function createStage(box: HTMLElement, course: Course) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  box.prepend(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, 1, 0.1, 2000);
  scene.fog = new THREE.Fog(FOG.color, FOG.near, FOG.far);
  const world = createWorld(course), figure = createFigure();
  scene.add(world.object, figure.object);

  const goal: Position = { distance: 0, speed: 0, cadence: 0, slope: 0, lag: 0 };
  let distance = 0, speed = 0, gap = 4, shouting = 0, placed = false, last = performance.now(), request = 0;
  const eye = new THREE.Object3D(), ahead = new THREE.Object3D(), look = new THREE.Vector3(), steady = new THREE.Vector3();

  const size = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = box;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  });
  size.observe(box);

  function frame(now: number) {
    request = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    speed = ease(speed, goal.speed, 3, dt);
    goal.distance += goal.speed * dt; // until the next tick corrects it
    distance += speed * dt;
    distance = Math.abs(goal.distance - distance) > 30 ? goal.distance : ease(distance, goal.distance, 4, dt);
    shouting = Math.max(0, shouting - dt);
    gap = shouting ? ease(gap, 2.9, 2.5, dt) : ease(gap, 4 + goal.lag * 4, 0.8, dt); // he drops you when you are slow, and comes back to shout
    world.update(distance, dt);
    world.place(distance, 0.5, eye);
    world.place(distance + gap, 0, ahead);
    figure.object.position.copy(ahead.position); figure.object.quaternion.copy(ahead.quaternion);
    camera.position.copy(eye.position); camera.position.y += 1.65;
    look.copy(ahead.position); look.y += 1.2;
    if (placed) steady.lerp(look, 1 - Math.exp(-6 * dt)); else { steady.copy(look); placed = true; }
    camera.lookAt(steady);
    camera.updateMatrixWorld();
    figure.update(dt, goal.cadence, camera.position);
    renderer.render(scene, camera);
  }
  request = requestAnimationFrame(frame);

  return {
    move(next: Position) { Object.assign(goal, next); },
    perform(order: Order, seconds: number) {
      figure.perform(order.gesture, order.mood, seconds); shouting = seconds;
      if (order.sound === 'cheer') world.cheer(seconds);
    },
    dispose() {
      cancelAnimationFrame(request); size.disconnect();
      world.dispose(); figure.dispose(); renderer.dispose(); renderer.domElement.remove();
    },
  };
}
