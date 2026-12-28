// The road and the landscape. Everything stands still in course space; only the ground group moves past the rider.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { slopeColor } from '../chart.ts';
import type { Course } from './types.ts';

export interface World {
  object: THREE.Group;
  place(d: number, offset: number, out: THREE.Object3D): void;
  update(distance: number, dt: number): void;
  setCourse(course: Course): void;
  cheer(seconds: number): void;
  dispose(): void;
}

export const FOG = { color: 0xcfe0e8, near: 90, far: 620 };

const HALF = 3, KERB = 3.4;             // m from the centre line
const STEP = 2, ROWS = 20, CHUNK = STEP * ROWS; // m between cross-sections; the 8 m road texture fits a chunk exactly
const BEHIND = 30, CHUNKS = Math.ceil((BEHIND + FOG.far) / CHUNK) + 1, SPAN = CHUNKS * CHUNK;
const SIDE = [KERB, 5, 8, 12, 18, 27, 40, 60, 90, 140, 220, 400]; // m, terrain columns
const COLUMNS = [...SIDE.map(o => -o).reverse(), -KERB, -HALF, HALF, KERB, ...SIDE];
const isKerb = (c: number) => Math.abs(c - (COLUMNS.length - 1) / 2) < 2;
const TREE_STEP = 4, TREES = SPAN / TREE_STEP * 6, ROCK_STEP = 10, ROCKS = SPAN / ROCK_STEP * 2;
const FAN_STEP = 1.5, FANS = Math.ceil(SPAN / FAN_STEP) * 2, SIGN_STEP = 100, SIGNS = Math.ceil(SPAN / SIGN_STEP);
const SUN = new THREE.Vector3(-.62, .72, .3).normalize(); // from behind the rider, so that the coach is well lit

const mod = (a: number, n: number) => (a % n + n) % n;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (v: number, low: number, high: number) => { const t = Math.min(Math.max((v - low) / (high - low), 0), 1); return t * t * (3 - 2 * t); };

/** 0 to 1, always the same for the same whole numbers. */
function hash(a: number, b: number) {
  let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1);
  h = Math.imul(h ^ h >>> 15, 0x85ebca6b); h = Math.imul(h ^ h >>> 13, 0xc2b2ae35);
  return ((h ^ h >>> 16) >>> 0) / 4294967296;
}
function noise(x: number, y: number) {
  const i = Math.floor(x), j = Math.floor(y), u = smoothstep(x - i, 0, 1), v = smoothstep(y - j, 0, 1);
  return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v);
}

/** Height of the terrain above the road at the same course distance. */
function rise(d: number, offset: number) {
  const away = Math.abs(offset) - KERB;
  if (away <= 0) return 0;
  return Math.min(away / 1.6, 1) * -.12 + Math.min(away / 6, 1) * .5 * (noise(d / 9, offset / 6) - .5)
    + smoothstep(away, 4, 70) * (noise(d / 85, offset / 60) * 24 - 5);
}
/** The same between the columns, as the mesh draws it. */
function lift(d: number, offset: number) {
  const o = Math.abs(offset), sign = Math.sign(offset);
  let i = 1;
  while (i < SIDE.length - 1 && SIDE[i]! < o) i++;
  const a = SIDE[i - 1]!, b = SIDE[i]!;
  return mix(rise(d, a * sign), rise(d, b * sign), Math.min(Math.max((o - a) / (b - a), 0), 1));
}

/** 8 m of tarmac: grain, edge lines and one dash of the centre line. */
function roadTexture() {
  const n = 512, data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const across = Math.abs((x + .5) / n - .5) * 2 * HALF, along = (y + .5) / n * 8;
    const line = across > 2.72 && across < 2.86 || across < .07 && along < 3;
    const track = Math.exp(-(((across - 1.4) / .45) ** 2)) * 8; // worn smooth by tyres
    const v = (line ? 236 : 128 - track) + (hash(x, y) - .5) * 26 + (hash(x >> 3, y >> 3) - .5) * 8, i = (y * n + x) * 4;
    data[i] = data[i + 1] = v; data[i + 2] = Math.min(255, v + 3); data[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, n, n);
  texture.colorSpace = THREE.SRGBColorSpace; texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true; texture.anisotropy = 16; texture.needsUpdate = true;
  return texture;
}

/** One part of a low-poly figure in one colour. */
function part(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry, c = new THREE.Color(color);
  flat.computeVertexNormals(); flat.deleteAttribute('uv');
  const colors = new Float32Array(flat.getAttribute('position').count * 3);
  for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
  flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return flat;
}
const pine = () => mergeGeometries([
  part(new THREE.CylinderGeometry(.14, .2, 1.2, 5, 1, true).translate(0, .5, 0), 0x6b4a32),
  part(new THREE.ConeGeometry(1.5, 2.3, 7).translate(0, 2, 0), 0x2f6b45),
  part(new THREE.ConeGeometry(1.15, 2, 7).rotateY(.4).translate(0, 3.2, 0), 0x387a4e),
  part(new THREE.ConeGeometry(.75, 1.8, 7).rotateY(.8).translate(0, 4.4, 0), 0x448a59),
]);
const arm = (side: number, from: number, length: number, width: number) =>
  new THREE.BoxGeometry(width, length, width).translate(0, from + length / 2, 0).rotateZ(-.45 * side).translate(.2 * side, 1.32, 0);
/** White where the shirt colour goes. */
const shirt = () => mergeGeometries([
  part(new THREE.CylinderGeometry(.21, .17, .62, 6).translate(0, 1.1, 0), 0xffffff),
  part(arm(-1, 0, .4, .1), 0xffffff), part(arm(1, 0, .4, .1), 0xffffff),
  part(new THREE.BoxGeometry(.13, .82, .15).translate(-.1, .41, 0), 0x39424e),
  part(new THREE.BoxGeometry(.13, .82, .15).translate(.1, .41, 0), 0x39424e),
]);
const skin = () => mergeGeometries([
  part(new THREE.IcosahedronGeometry(.15, 1).translate(0, 1.6, 0), 0xffffff),
  part(arm(-1, .4, .26, .08), 0xffffff), part(arm(1, .4, .26, .08), 0xffffff),
]);
const SHIRTS = ['#e8483f', '#f4c22b', '#2f7fd6', '#f5f5f0', '#ef7d2d', '#8e52c4', '#25a07a', '#ee6fa5'].map(c => new THREE.Color(c));
const SKINS = ['#f0c6a4', '#dba67f', '#b67a52', '#7d4f35'].map(c => new THREE.Color(c));

/** Sky and mountains surround the camera and never get clipped, whatever its far plane. */
const backdrop = (fragment: string, uniforms: Record<string, THREE.IUniform> = {}) => new THREE.ShaderMaterial({
  uniforms, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
  vertexShader: `attribute vec3 tint; varying vec3 vTint; varying vec3 vRay;
    void main() { vTint = tint; vRay = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position.z = gl_Position.w * .9999; }`,
  // No tone mapping: fog has none either, and the two must meet in the same colour.
  fragmentShader: `varying vec3 vTint; varying vec3 vRay; ${fragment}`,
});
const skyMaterial = () => backdrop(`uniform vec3 haze; uniform vec3 mid; uniform vec3 top; uniform vec3 sun;
  void main() {
    vec3 ray = normalize(vRay);
    vec3 c = mix(mix(haze, mid, smoothstep(.02, .3, ray.y)), top, smoothstep(.25, .9, ray.y));
    float s = max(dot(ray, sun), 0.);
    c += vec3(1., .85, .6) * (pow(s, 24.) * .22 + smoothstep(.9988, .9994, s));
    gl_FragColor = vec4(c, 1.);
    #include <colorspace_fragment>
  }`, {
  haze: { value: new THREE.Color(FOG.color) }, mid: { value: new THREE.Color(0x8fc1e6) }, top: { value: new THREE.Color(0x3f86cc) }, sun: { value: SUN },
});

/** Three rings of ridges, the farthest first because nothing is depth-tested. */
function mountains() {
  const n = 180, position: number[] = [], tint: number[] = [], index: number[] = [];
  const haze = new THREE.Color(FOG.color), snow = new THREE.Color(0xf3f8fb), c = new THREE.Color();
  [{ low: .1, high: .2, color: 0x9fb9cd, capped: true }, { low: .06, high: .11, color: 0x86a7b4, capped: false }, { low: .025, high: .055, color: 0x83a894, capped: false }].forEach(({ low, high, color, capped }, layer) => {
    const rock = new THREE.Color(color), wide = [9, 15, 22][layer]!, start = position.length / 3;
    // Ridges between whole peaks, so that the ring closes.
    const ridge = (i: number, peaks: number, seed: number) => {
      const at = i / n * peaks, k = Math.floor(at);
      return mix(hash(k % peaks, seed), hash((k + 1) % peaks, seed), at - k);
    };
    for (let i = 0; i <= n; i++) {
      const j = i % n, a = i / n * Math.PI * 2, height = low + (high - low) * (ridge(j, wide * 2, layer) * .75 + ridge(j, n / 2, layer + 9) * .25);
      const light = .92 + hash(j, layer + 20) * .14;
      [-.01, height * .72, height].forEach((y, row) => {
        position.push(Math.sin(a) * 100, y * 100, -Math.cos(a) * 100);
        if (row === 0) c.copy(haze);
        else { c.copy(rock).multiplyScalar(light); if (capped && row === 2) c.lerp(snow, smoothstep(height, .13, .17)); }
        tint.push(c.r, c.g, c.b);
      });
      if (i < n) for (let row = 0; row < 2; row++) { const v = start + i * 3 + row; index.push(v, v + 3, v + 1, v + 1, v + 3, v + 4); }
    }
  });
  const geometry = new THREE.BufferGeometry().setIndex(index);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 3));
  return geometry;
}

const GLYPHS: Record<string, number[]> = { // rows of three pixels from the top
  0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1],
  5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7], 7: [7, 1, 2, 2, 2], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7], '.': [0, 0, 0, 0, 2],
};
const SIGN_W = 21, SIGN_H = 9;
/** Writes kilometres on a sign, white on the colour of the slope that follows. */
function writeSign(texture: THREE.DataTexture, text: string, color: string) {
  const data = texture.image.data as Uint8Array, back = parseInt(color.slice(1), 16), left = Math.floor((SIGN_W - text.length * 4 + 1) / 2);
  for (let i = 0; i < SIGN_W * SIGN_H; i++) { data[i * 4] = back >> 16; data[i * 4 + 1] = back >> 8 & 255; data[i * 4 + 2] = back & 255; data[i * 4 + 3] = 255; }
  [...text].forEach((char, k) => GLYPHS[char]?.forEach((bits, row) => {
    for (let x = 0; x < 3; x++) {
      const at = left + k * 4 + x;
      if (bits >> 2 - x & 1 && at >= 0 && at < SIGN_W) data.fill(255, ((SIGN_H - 3 - row) * SIGN_W + at) * 4, ((SIGN_H - 3 - row) * SIGN_W + at) * 4 + 4);
    }
  }));
  texture.needsUpdate = true;
}

export function createWorld(course: Course): World {
  const object = new THREE.Group(), ground = new THREE.Group();
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T) => { trash.push(thing); return thing; };
  let distance = 0, first = NaN, anchor = 0; // first: index of the first chunk; anchor: where the ground group has its origin
  let time = 0, cheering = 0, wild = 0;

  const slopeAt = (d: number, reach = 2) => (course.altitude(d + reach) - course.altitude(d - reach)) / (2 * reach);
  const bendAt = (d: number) => (course.side(d + 2) - course.side(d - 2)) / 4;

  // Sky, mountains and light
  const sky = new THREE.Mesh(keep(new THREE.SphereGeometry(100, 32, 24)), keep(skyMaterial()));
  const range = new THREE.Mesh(keep(mountains()), keep(backdrop('void main() { gl_FragColor = vec4(vTint, 1.);\n#include <colorspace_fragment>\n}')));
  sky.renderOrder = -2; range.renderOrder = -1;
  sky.frustumCulled = range.frustumCulled = false;
  const sun = keep(new THREE.DirectionalLight(0xfff0d8, 2.7));
  sun.target.position.set(0, 0, -7); // the coach rides ahead
  sun.position.copy(SUN).multiplyScalar(50).add(sun.target.position);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0004; sun.shadow.normalBias = .03;
  Object.assign(sun.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25, near: 5, far: 100 });
  object.add(sky, range, sun, sun.target, keep(new THREE.HemisphereLight(0xcfe6ff, 0x7c8a5c, 1.5)), ground);

  // Road and terrain, in chunks that are filled again when they come into view at the far end
  const roadMaterial = keep(new THREE.MeshLambertMaterial({ map: keep(roadTexture()), vertexColors: true }));
  const landMaterial = keep(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const strip = (columns: number, skip: (c: number) => boolean) => {
    const index: number[] = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < columns - 1; c++) if (!skip(c)) {
      const v = r * columns + c;
      index.push(v, v + 1, v + columns, v + 1, v + columns + 1, v + columns);
    }
    return new THREE.BufferAttribute(new Uint16Array(index), 1);
  };
  const roadIndex = strip(2, () => false);
  // The road itself fills the gap in the middle, so terrain cannot cover it.
  const landIndex = strip(COLUMNS.length, c => COLUMNS[c] === -HALF || COLUMNS[c] === COLUMNS[c + 1]);
  const uv = new THREE.BufferAttribute(new Float32Array(Array.from({ length: ROWS + 1 }, (_, r) => [0, r * STEP / 8, 1, r * STEP / 8]).flat()), 2);
  const grid = (columns: number, index: THREE.BufferAttribute, material: THREE.Material) => {
    const geometry = keep(new THREE.BufferGeometry()).setIndex(index);
    for (const name of ['position', 'normal', 'color']) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array((ROWS + 1) * columns * 3), 3));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true; ground.add(mesh);
    return mesh;
  };
  const chunks = Array.from({ length: CHUNKS }, () => {
    const road = grid(2, roadIndex, roadMaterial), land = grid(COLUMNS.length, landIndex, landMaterial);
    road.geometry.setAttribute('uv', uv);
    return { index: NaN, road, land };
  });

  const heights = new Float32Array((ROWS + 3) * COLUMNS.length); // one more row at both ends, for the normals
  const normal = new THREE.Vector3(), kerb = new THREE.Color(), tarmac = new THREE.Color(), grass = new THREE.Color();
  const meadow = new THREE.Color(0x7fae4e), moss = new THREE.Color(0x4f8a45), hay = new THREE.Color(0xb3b765), white = new THREE.Color(0xffffff);
  function fill({ road, land }: { road: THREE.Mesh; land: THREE.Mesh }, index: number) {
    const start = index * CHUNK, x0 = course.side(start), y0 = course.altitude(start), n = COLUMNS.length;
    const attributes = (mesh: THREE.Mesh) => (['position', 'normal', 'color'] as const).map(name => mesh.geometry.getAttribute(name) as THREE.BufferAttribute);
    const [rp, rn, rc] = attributes(road) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
    const [lp, ln, lc] = attributes(land) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
    for (let r = 0; r < ROWS + 3; r++) for (let c = 0; c < n; c++) heights[r * n + c] = rise(start + (r - 1) * STEP, COLUMNS[c]!);
    for (let r = 0; r <= ROWS; r++) {
      const d = start + r * STEP, x = course.side(d) - x0, y = course.altitude(d) - y0, z = -r * STEP;
      // Cross-sections run along x, not across the road: they never cross each other, however sharp the bend.
      const slope = slopeAt(d), bend = bendAt(d), wide = Math.hypot(1, bend);
      kerb.set(slopeColor(slopeAt(d, 5))); tarmac.copy(white).lerp(kerb, .4);
      for (let k = 0; k < 2; k++) {
        const v = r * 2 + k;
        rp.setXYZ(v, x + (k ? HALF : -HALF) * wide, y, z);
        normal.set(0, 1, slope).normalize(); rn.setXYZ(v, normal.x, normal.y, normal.z);
        rc.setXYZ(v, tarmac.r, tarmac.g, tarmac.b);
      }
      for (let c = 0; c < n; c++) {
        const v = r * n + c, o = COLUMNS[c]!, at = (r + 1) * n + c, onKerb = isKerb(c);
        lp.setXYZ(v, x + o * wide, y + heights[at]!, z);
        if (onKerb) { normal.set(0, 1, slope).normalize(); lc.setXYZ(v, kerb.r, kerb.g, kerb.b); }
        else {
          const a = Math.max(c - 1, 0), b = Math.min(c + 1, n - 1), row = (r + 1) * n;
          const across = (heights[row + b]! - heights[row + a]!) / ((COLUMNS[b]! - COLUMNS[a]!) * wide || 1);
          const along = slope + (heights[at + n]! - heights[at - n]!) / (2 * STEP);
          normal.set(-across, 1, along - across * bend).normalize();
          grass.copy(meadow).lerp(moss, smoothstep(noise(d / 40, o / 25 + 50), .3, .75)).lerp(hay, smoothstep(noise(d / 23, o / 14 + 90), .6, .95) * .7);
          grass.multiplyScalar(.9 + hash(d, c) * .2);
          lc.setXYZ(v, grass.r, grass.g, grass.b);
        }
        ln.setXYZ(v, normal.x, normal.y, normal.z);
      }
    }
    for (const a of [rp, rn, rc, lp, ln, lc]) a.needsUpdate = true;
    road.geometry.computeBoundingSphere(); land.geometry.computeBoundingSphere();
  }

  // Things beside the road
  const solid = keep(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const many = (geometry: THREE.BufferGeometry, capacity: number) => {
    const mesh = keep(new THREE.InstancedMesh(keep(geometry), solid, capacity));
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.castShadow = true; mesh.count = 0;
    mesh.frustumCulled = false; // three.js would keep the bounds of the first fill
    ground.add(mesh);
    return mesh;
  };
  const trees = many(pine(), TREES), rocks = many(part(new THREE.IcosahedronGeometry(1, 0), 0xffffff), ROCKS);
  const shirts = many(shirt(), FANS), skins = many(skin(), FANS);
  skins.instanceMatrix = shirts.instanceMatrix;
  shirts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const fanBase = new Float32Array(FANS), fanSeed = new Float32Array(FANS);

  const postGeometry = keep(mergeGeometries([
    part(new THREE.CylinderGeometry(.04, .04, 1.5, 6).translate(0, .7, 0), 0xe8ecef),
    part(new THREE.BoxGeometry(1.13, .53, .04).translate(0, 1.6, -.03), 0xf6f8f9),
  ]));
  const boardGeometry = keep(new THREE.PlaneGeometry(1.05, .45).translate(0, 1.6, 0));
  const signs = Array.from({ length: SIGNS }, () => {
    const texture = keep(new THREE.DataTexture(new Uint8Array(SIGN_W * SIGN_H * 4), SIGN_W, SIGN_H));
    texture.colorSpace = THREE.SRGBColorSpace; texture.minFilter = THREE.LinearFilter;
    const post = new THREE.Mesh(postGeometry, solid);
    post.castShadow = true;
    post.add(new THREE.Mesh(boardGeometry, keep(new THREE.MeshLambertMaterial({ map: texture }))));
    ground.add(post);
    return { index: NaN, post, texture };
  });

  const matrix = new THREE.Matrix4(), position = new THREE.Vector3(), scale = new THREE.Vector3(), turn = new THREE.Quaternion(), euler = new THREE.Euler(), tone = new THREE.Color();
  const compose = (d: number, offset: number, sink: number) => {
    position.set(course.side(d) - course.side(anchor) + offset * Math.hypot(1, bendAt(d)), course.altitude(d) + lift(d, offset) - course.altitude(anchor) - sink, anchor - d);
    return matrix.compose(position, turn.setFromEuler(euler), scale);
  };
  /** Runs through the slots in view. Slots keep their number for good, so everything keeps its place. */
  const eachSlot = (step: number, visit: (slot: number, side: number) => void) => {
    const from = first * CHUNK, to = from + SPAN;
    for (let slot = Math.ceil(from / step); slot * step < to; slot++) { visit(slot, -1); visit(slot, 1); }
  };
  function scatter() {
    let n = 0;
    eachSlot(TREE_STEP, (slot, side) => {
      for (let k = 0; k < 3; k++) {
        const seed = side * (k + 1), r = (i: number) => hash(slot, seed * 16 + i);
        // On a cross-section of the mesh, so that the trunk meets the drawn ground.
        const d = slot * TREE_STEP + (r(0) < .5 ? 0 : STEP), offset = side * (9 + r(1) ** 2 * 130);
        if (r(2) > .12 + smoothstep(noise(d / 60, offset / 45 + 200), .35, .7) * .75) continue;
        const size = .8 + r(3) * .9;
        scale.set(size * (.85 + r(4) * .3), size * (.9 + r(5) * .4), size * (.85 + r(4) * .3)); euler.set(0, r(6) * 6.3, 0);
        trees.setMatrixAt(n, compose(d, offset, .15));
        trees.setColorAt(n++, tone.setRGB(.85 + r(7) * .4, .85 + r(8) * .3, .8 + r(9) * .25));
      }
    });
    trees.count = n; n = 0;
    eachSlot(ROCK_STEP, (slot, side) => {
      const r = (i: number) => hash(slot, side * 16 + i + 500);
      if (r(0) > .6) return;
      const d = slot * ROCK_STEP + Math.floor(r(1) * 5) * STEP, size = .2 + r(2) ** 3 * 1.1, offset = side * (6 + size + r(3) ** 2 * 26);
      scale.set(size * (1 + r(4) * .5), size * .75, size); euler.set(r(5), r(6) * 6.3, r(7));
      rocks.setMatrixAt(n, compose(d, offset, size * .15));
      rocks.setColorAt(n++, tone.setScalar(.3 + r(8) * .2));
    });
    rocks.count = n; n = 0;
    eachSlot(FAN_STEP, (slot, side) => {
      const r = (i: number) => hash(slot, side * 16 + i + 900), d = slot * FAN_STEP, steep = slopeAt(d, 5);
      if (steep <= .05 || r(0) > .3 + (steep - .05) * 10) return;
      if (side > 0 && Math.abs(d - Math.round(d / SIGN_STEP) * SIGN_STEP) < 1.6) return; // keeps the sign readable
      const size = .85 + r(1) * .22;
      scale.set(size, size, size);
      euler.set(0, -side * (.7 + r(2) * .7), 0); // towards the road and the riders coming up
      shirts.setMatrixAt(n, compose(d, side * (4 + r(3) * 1.5), 0));
      fanBase[n] = position.y; fanSeed[n] = r(4);
      shirts.setColorAt(n, SHIRTS[Math.floor(r(5) * SHIRTS.length)]!);
      skins.setColorAt(n++, SKINS[Math.floor(r(6) * SKINS.length)]!);
    });
    shirts.count = skins.count = n;
    for (const mesh of [trees, rocks, shirts, skins]) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor!.needsUpdate = true; }

    for (let k = 0, slot = Math.ceil(first * CHUNK / SIGN_STEP); k < SIGNS; k++, slot++) {
      const sign = signs[mod(slot, SIGNS)]!, d = slot * SIGN_STEP;
      sign.post.visible = slot >= 0;
      locate(d, HALF + 1.3, anchor, sign.post);
      sign.post.position.y += lift(d, HALF + 1.3);
      if (sign.index !== slot) { sign.index = slot; writeSign(sign.texture, (d / 1000).toFixed(1), slopeColor((course.altitude(d + SIGN_STEP) - course.altitude(d)) / SIGN_STEP)); }
    }
  }

  const right = new THREE.Vector3(), up = new THREE.Vector3(), back = new THREE.Vector3(), basis = new THREE.Matrix4();
  /** On the road at d, seen from the point `origin` on the centre line. */
  function locate(d: number, offset: number, origin: number, out: THREE.Object3D) {
    const bend = bendAt(d);
    right.set(1, 0, bend).normalize(); back.set(-bend, -slopeAt(d), 1).normalize(); up.crossVectors(back, right);
    const at = d - offset * right.z; // square to a bending road is a little further on or back
    out.position.set(course.side(d) - course.side(origin) + offset * right.x, course.altitude(at) - course.altitude(origin), origin - at);
    out.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, back));
  }

  function animate(dt: number) {
    cheering = Math.max(0, cheering - dt);
    wild += ((cheering > 0 ? 1 : 0) - wild) * Math.min(1, dt * 4);
    time += dt * (4.5 + wild * 4);
    const data = shirts.instanceMatrix.array;
    if (!shirts.count) return;
    for (let i = 0; i < shirts.count; i++) {
      const seed = fanSeed[i]!, swing = time * (.85 + seed * .3) + seed * 40;
      data[i * 16 + 13] = fanBase[i]! + Math.abs(Math.sin(swing)) * (.05 + seed * .1 + wild * (.25 + seed * .3));
      data[i * 16 + 4] = Math.sin(swing * .7) * (.05 + wild * .16); // sways by leaning the up axis, cheaper than a rotation
    }
    shirts.instanceMatrix.needsUpdate = true;
  }

  function show() {
    const now = Math.floor((distance - BEHIND) / CHUNK);
    if (now !== first) {
      first = now; anchor = first * CHUNK;
      for (let index = first; index < first + CHUNKS; index++) {
        const chunk = chunks[mod(index, CHUNKS)]!, d = index * CHUNK;
        if (chunk.index !== index) { chunk.index = index; fill(chunk, index); }
        chunk.road.position.set(course.side(d) - course.side(anchor), course.altitude(d) - course.altitude(anchor), anchor - d);
        chunk.land.position.copy(chunk.road.position);
      }
      scatter();
    }
    ground.position.set(course.side(anchor) - course.side(distance), course.altitude(anchor) - course.altitude(distance), distance - anchor);
  }
  show();

  return {
    object,
    place: (d, offset, out) => locate(d, offset, distance, out),
    update(at, dt) { distance = at; show(); animate(dt); },
    setCourse(next) {
      course = next; first = NaN;
      for (const thing of [...chunks, ...signs]) thing.index = NaN;
      show();
    },
    cheer(seconds) { cheering = Math.max(cheering, seconds); },
    dispose() { for (const thing of trash) thing.dispose(); object.clear(); object.removeFromParent(); },
  };
}
