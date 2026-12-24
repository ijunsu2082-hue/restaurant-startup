import * as THREE from 'three';
import type { Built } from './work';
import { TABLES } from '../sim/layout';
import type { Person, SimState } from '../sim/types';
import { box, Builder, cyl, ellipsoid, lathe, rbox, rng, rod, slab } from './geo';
import { BOTTOMS, HAIR, SKIN, TOPS } from './palette';

const MAX = 72;

/** Joint values. Angles are radians; positive leg and arm angles swing forward. */
const J = {
  hipY: 0, hipZ: 1, lean: 2, twist: 3, roll: 4, nod: 5, turn: 6,
  armL: 7, armR: 8, outL: 9, outR: 10, elbL: 11, elbR: 12,
  legL: 13, legR: 14, kneeL: 15, kneeR: 16, inL: 17, inR: 18, spread: 19,
} as const;
const JN = 20;

const STAND_HIP = 0.86;
const DETECT_POINTS = 14;

interface Outfit {
  skin: THREE.Color; hair: THREE.Color; top: THREE.Color; sleeve: THREE.Color; bottom: THREE.Color; shoe: THREE.Color; layer: THREE.Color;
  hairKind: number; height: number; width: number; shortSleeves: boolean; layerKind: 'none' | 'apron' | 'suit' | 'skirt' | 'jacket' | 'tunic';
}

interface Body {
  id: string;
  person: Person;
  outfit: Outfit;
  seed: number;
  x: number; z: number; heading: number;
  j: Float32Array;
  target: Float32Array;
  phase: number;
  speed: number;
  scale: number;
  gone: boolean;
  tray: number; pad: number; cloth: number;
  /** xyz + radius for each detector point, in world space. */
  points: Float32Array;
  /** Distance to the nearest table, refreshed when the pose changes. */
  tableId: string | null;
}

export type DetectedPerson = Pick<Body, 'id' | 'person' | 'points' | 'x' | 'z' | 'scale'>;

const frac = (n: number) => n - Math.floor(n);
const pick = <X,>(a: readonly X[], f: number) => a[Math.floor(frac(f) * a.length)]!;

function outfitFor(p: Person): Outfit {
  const s = p.look;
  const c = (x: string) => new THREE.Color(x);
  const base = {
    skin: c(pick(SKIN, s * 7.13)),
    hair: c(pick(HAIR, s * 13.7)),
    hairKind: Math.floor(frac(s * 23.3) * 6),
    height: 0.93 + frac(s * 31.7) * 0.15,
    width: 0.94 + frac(s * 41.9) * 0.16,
  };
  if (p.role === 'waiter') return { ...base, height: 0.97 + frac(s * 31.7) * 0.1, top: c('#f6f5f1'), sleeve: c('#f6f5f1'), bottom: c('#23262f'), shoe: c('#17181c'), layer: c('#1f47a6'), shortSleeves: false, layerKind: 'apron' };
  if (p.role === 'busser') return { ...base, top: c('#8b9099'), sleeve: c('#8b9099'), bottom: c('#33363f'), shoe: c('#17181c'), layer: c('#8b9099'), shortSleeves: true, layerKind: 'tunic' };
  if (p.role === 'host') return { ...base, height: 1.02, top: c('#1c2030'), sleeve: c('#1c2030'), bottom: c('#1c2030'), shoe: c('#111216'), layer: c('#f4f3ee'), shortSleeves: false, layerKind: 'suit' };
  const kind = frac(s * 53.1);
  const top = c(pick(TOPS, s * 17.9));
  const bottom = c(pick(BOTTOMS, s * 29.3));
  const layerKind = kind < 0.24 && base.hairKind >= 2 ? 'skirt' : kind < 0.55 ? 'jacket' : 'none';
  const jacket = c(pick(['#2f3850', '#6d7486', '#b7a58a', '#4a4f5d', '#7387ad'], s * 61.7));
  return {
    ...base, top, bottom: layerKind === 'skirt' ? base.skin.clone() : bottom, shoe: c(frac(s * 71) < 0.5 ? '#26221f' : '#e6e2d9'),
    sleeve: layerKind === 'jacket' ? jacket : top, layer: layerKind === 'skirt' ? (frac(s * 5.3) < 0.5 ? top.clone() : bottom) : jacket,
    shortSleeves: layerKind !== 'jacket' && frac(s * 83.3) < 0.5, layerKind,
  };
}

const W = '#ffffff';

/** Body parts. Each is modelled around its joint and coloured per person. */
export function* buildParts() {
  const one = (g: THREE.BufferGeometry) => new Builder().add(g, W).build();
  const limb = (r0: number, r1: number, len: number) => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 3; i++) { const a = -Math.PI / 2 + (i / 3) * (Math.PI / 2); pts.push([Math.cos(a) * r1, -len + Math.sin(a) * r1]); }
    for (let i = 0; i <= 4; i++) { const a = (i / 4) * (Math.PI / 2); pts.push([Math.cos(a) * r0, Math.sin(a) * r0]); }
    pts[0]![0] = 0; pts[pts.length - 1]![0] = 0;
    return one(lathe(pts, 10));
  };
  const torso = lathe([[0, -0.08], [0.158, -0.075], [0.156, 0.0], [0.138, 0.13], [0.15, 0.27], [0.17, 0.38], [0.158, 0.44], [0.11, 0.485], [0.055, 0.51], [0, 0.515]], 18);
  torso.scale(1, 1, 0.68);
  torso.computeVertexNormals();
  const jacket = lathe([[0.158, -0.13], [0.156, 0.0], [0.146, 0.13], [0.16, 0.27], [0.183, 0.38], [0.174, 0.45], [0.13, 0.502], [0.078, 0.522]], 32);
  // Open the jacket at the front: the first columns of vertices line up with the lapels, so the edge is clean.
  const jp = jacket.attributes.position!;
  const rows = 8, cols = 32;
  for (let i = 0; i <= cols; i++) for (let k = 0; k < rows; k++) {
    const n = i * rows + k;
    const y = jp.getY(n), r = Math.hypot(jp.getX(n), jp.getZ(n));
    const half = Math.min(i, cols - i), side = i <= cols / 2 ? 1 : -1;
    const open = Math.asin(Math.min(0.9, (0.016 + Math.max(0, y - 0.1) * 0.15) / r));
    const a = half === 0 ? 0 : half === 1 ? open : open + 0.03 + ((half - 2) / (cols / 2 - 2)) * (Math.PI - open - 0.03);
    jp.setXYZ(n, Math.sin(a) * r * side, y, Math.cos(a) * r * (half < 2 ? 0.82 : 1));
  }
  jacket.scale(1, 1, 0.73);
  jacket.computeVertexNormals();
  const hips = lathe([[0, -0.1], [0.09, -0.095], [0.14, -0.03], [0.142, 0.04], [0.12, 0.09], [0, 0.09]], 16);
  hips.scale(1, 1, 0.7);
  hips.computeVertexNormals();

  yield;
  const HY = 0.175; // head centre above the neck joint
  const head = new Builder()
    .add(cyl(0.048, 0.056, 0.13, 12), W, [0, 0.03, -0.005])
    .add(ellipsoid(0.112, 0.138, 0.124, 18), W, [0, HY, 0])
    .add(ellipsoid(0.018, 0.024, 0.024, 8), W, [0, HY - 0.012, 0.122])
    .add(ellipsoid(0.017, 0.032, 0.022, 8), W, [-0.112, HY - 0.008, -0.004])
    .add(ellipsoid(0.017, 0.032, 0.022, 8), W, [0.112, HY - 0.008, -0.004])
    .add(ellipsoid(0.0125, 0.017, 0.008, 8), '#1a1412', [-0.042, HY + 0.018, 0.113])
    .add(ellipsoid(0.0125, 0.017, 0.008, 8), '#1a1412', [0.042, HY + 0.018, 0.113])
    .build();

  // Hair is combed: shallow grooves run from the crown down, darker inside, with a ragged lower edge.
  const cap = (grow: number, theta: number, tilt: number, strands = 13, depth = 0.05) => {
    const g = new THREE.SphereGeometry(1, 52, 14, 0, Math.PI * 2, 0, theta);
    const p = g.attributes.position!;
    const shade = new Float32Array(p.count * 3).fill(1);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const ring = Math.hypot(x, z);
      const a = Math.atan2(x, z);
      const groove = 0.5 + 0.5 * Math.sin(a * strands + y * 2.2 + Math.sin(a * 3) * 1.4);
      const fade = Math.min(1, ring * 1.5);
      const edge = THREE.MathUtils.smoothstep(Math.acos(THREE.MathUtils.clamp(y, -1, 1)), theta - 0.3, theta);
      const f = 1 + depth * fade * (groove - 0.55);
      p.setXYZ(i, x * (0.112 + grow) * f, y * (0.138 + grow) * f - edge * groove * 0.02, z * (0.124 + grow) * f);
      shade[i * 3] = 1 - 0.42 * fade * (1 - groove) - edge * 0.12;
    }
    g.setAttribute('color', new THREE.BufferAttribute(shade, 3));
    g.computeVertexNormals();
    g.rotateX(tilt);
    return g;
  };
  /** A tuft or lock of hair with the same combed shading. */
  const lock = (rx: number, ry: number, rz: number, strands = 7) => {
    const g = new THREE.SphereGeometry(1, 28, 12);
    const p = g.attributes.position!;
    const shade = new Float32Array(p.count * 3).fill(1);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const groove = 0.5 + 0.5 * Math.sin(Math.atan2(x, z) * strands + y * 1.6);
      const f = 1 + 0.09 * (groove - 0.5) * Math.hypot(x, z);
      p.setXYZ(i, x * rx * f, y * ry, z * rz * f);
      shade[i * 3] = 1 - 0.4 * (1 - groove) * Math.hypot(x, z);
    }
    g.setAttribute('color', new THREE.BufferAttribute(shade, 3));
    g.computeVertexNormals();
    return g;
  };
  const at = (y: number, z: number): [number, number, number] => [0, HY + y, z];
  const styles: Array<() => THREE.BufferGeometry> = [
    // Short, with a side-swept fringe.
    () => new Builder().add(cap(0.013, 1.5, -0.36), W, at(0.008, -0.005))
      .add(lock(0.075, 0.03, 0.045), W, [0.028, HY + 0.108, 0.076, 0.5, 0.3, -0.28]).add(lock(0.05, 0.026, 0.04), W, [-0.052, HY + 0.106, 0.066, 0.4, -0.3, 0.3]).build(),
    // Quiff with short sides.
    () => new Builder().add(cap(0.009, 1.46, -0.34, 17, 0.03), W, at(0.008, -0.004))
      .add(lock(0.084, 0.048, 0.1), W, at(0.118, 0.012)).add(lock(0.07, 0.04, 0.045), W, at(0.142, 0.07)).build(),
    // Long, down the back.
    () => new Builder().add(cap(0.017, 1.62, -0.45), W, at(0.004, -0.004)).add(lock(0.122, 0.19, 0.06, 11), W, at(-0.085, -0.082)).build(),
    // Bun.
    () => new Builder().add(cap(0.014, 1.62, -0.44), W, at(0.002, -0.004)).add(lock(0.056, 0.05, 0.056), W, at(0.105, -0.115)).build(),
    // Curls.
    () => {
      const b = new Builder().add(cap(0.022, 1.56, -0.42), W, at(0.004, -0.008));
      const r = rng(9);
      for (let i = 0; i < 58; i++) {
        const y = 1 - (i / 57) * 1.5, a = i * 2.39996;
        const q = Math.sqrt(Math.max(0, 1 - y * y));
        const z = Math.sin(a) * q;
        if (z > 0.35 && y < 0.62) continue;
        b.add(new THREE.IcosahedronGeometry(0.031 + r() * 0.012, 1), r() < 0.45 ? '#c9c9c9' : W, [Math.cos(a) * q * 0.128, HY + 0.012 + y * 0.146, z * 0.134 - 0.014]);
      }
      return b.build();
    },
    // Bob to the jaw.
    () => new Builder().add(cap(0.018, 1.6, -0.42), W, at(0.004, -0.004))
      .add(lock(0.036, 0.11, 0.078), W, [-0.106, HY - 0.055, -0.022]).add(lock(0.036, 0.11, 0.078), W, [0.106, HY - 0.055, -0.022])
      .add(lock(0.118, 0.115, 0.054, 11), W, at(-0.055, -0.088)).build(),
  ];
  const hair: THREE.BufferGeometry[] = [];
  for (const style of styles) {
    yield;
    hair.push(style());
  }
  yield;

  const apron = lathe([[0.215, -0.56], [0.205, -0.3], [0.168, -0.04], [0.15, 0.075], [0.143, 0.08]], 22);
  apron.scale(1, 1, 0.78);
  apron.computeVertexNormals();
  const skirt = lathe([[0.215, -0.42], [0.19, -0.2], [0.158, -0.02], [0.14, 0.08]], 22);
  skirt.scale(1, 1, 0.8);
  skirt.computeVertexNormals();
  yield;
  const suitFront = new Builder();
  const vee = new THREE.Shape();
  vee.moveTo(0, 0.14); vee.lineTo(0.052, 0.47); vee.lineTo(-0.052, 0.47); vee.closePath();
  suitFront.add(new THREE.ExtrudeGeometry(vee, { depth: 0.006, bevelEnabled: false }), W, [0, 0, 0.112, -0.03]);
  suitFront.add(box(0.024, 0.26, 0.008), '#1f47a6', [0, 0.33, 0.117, -0.03]);
  const tray = new Builder()
    .add(lathe([[0, 0], [0.17, 0], [0.185, 0.018], [0.178, 0.02], [0.168, 0.008], [0, 0.008]], 24), '#c9ccd2')
    .add(cyl(0.034, 0.027, 0.11, 10), '#dfeaf8', [0.06, 0.065, 0.04])
    .add(cyl(0.034, 0.027, 0.11, 10), '#dfeaf8', [-0.05, 0.065, 0.06])
    .add(lathe([[0, 0], [0.03, 0], [0.034, 0.12], [0.013, 0.17], [0.013, 0.22], [0, 0.22]], 10), '#3c4d74', [0.0, 0.01, -0.07]);
  const pad = new Builder().add(rbox(0.1, 0.012, 0.15, 0.004, 1), '#1a1f30').add(box(0.088, 0.004, 0.125), '#fbfaf5', [0, 0.008, -0.006]);
  rod(pad, [0.03, 0.02, 0.0], [0.07, 0.13, -0.03], 0.005, 0.005, '#23262d', 6);
  return {
    torso: one(torso), hips: one(hips), head, jacket: one(jacket),
    hair0: hair[0]!, hair1: hair[1]!, hair2: hair[2]!, hair3: hair[3]!, hair4: hair[4]!, hair5: hair[5]!,
    upper: limb(0.054, 0.043, 0.27), sleeve: limb(0.0445, 0.036, 0.215), fore: limb(0.04, 0.031, 0.215),
    hand: one(ellipsoid(0.034, 0.05, 0.028, 9)),
    thigh: limb(0.08, 0.06, 0.41), shin: limb(0.06, 0.043, 0.36),
    shoe: new Builder().add(rbox(0.088, 0.075, 0.24, 0.032, 2), W, [0, -0.005, 0.05]).build(),
    apron: new Builder().add(apron, W).add(box(0.09, 0.02, 0.05), '#dfe6f7', [0, 0.05, 0.128]).build(),
    skirt: one(skirt), suitFront: suitFront.build(),
    tray: tray.build(), pad: pad.build(),
    cloth: new Builder().add(slab(0.2, 0.16, 0.018, 0.04, 0.006), '#eef1f8').add(ellipsoid(0.07, 0.022, 0.05, 9), '#dfe6f4', [0.01, 0.0, 0.01]).build(),
  };
}

export type PartGeometry = Built<typeof buildParts>;
type PartName = keyof PartGeometry;

const damp = (a: number, b: number, k: number) => a + (b - a) * k;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class People {
  readonly root = new THREE.Group();
  private meshes: Record<PartName, THREE.InstancedMesh>;
  private counts: Record<PartName, number>;
  private blobs: THREE.InstancedMesh;
  private bodies = new Map<string, Body>();
  private list: Body[] = [];
  private t = 0;

  private mRoot = new THREE.Matrix4();
  private mPelvis = new THREE.Matrix4();
  private mTorso = new THREE.Matrix4();
  private mHead = new THREE.Matrix4();
  private mA = new THREE.Matrix4();
  private mB = new THREE.Matrix4();
  private mC = new THREE.Matrix4();
  private mTmp = new THREE.Matrix4();
  private e = new THREE.Euler();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();

  constructor(parts: PartGeometry, material: THREE.Material, blob: THREE.Material, blobGeometry: THREE.BufferGeometry) {
    this.meshes = {} as Record<PartName, THREE.InstancedMesh>;
    this.counts = {} as Record<PartName, number>;
    const doubles: PartName[] = ['upper', 'sleeve', 'fore', 'hand', 'thigh', 'shin', 'shoe'];
    for (const name of Object.keys(parts) as PartName[]) {
      const m = new THREE.InstancedMesh(parts[name], material, MAX * (doubles.includes(name) ? 2 : 1));
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, new THREE.Color(1, 1, 1));
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = name !== 'pad' && name !== 'hand' && name !== 'suitFront';
      m.receiveShadow = true;
      this.meshes[name] = m;
      this.root.add(m);
    }
    this.blobs = new THREE.InstancedMesh(blobGeometry, blob, MAX);
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 1;
    this.root.add(this.blobs);
  }

  get detected(): readonly DetectedPerson[] {
    return this.list;
  }

  dispose() {
    for (const m of Object.values(this.meshes)) m.dispose();
    this.blobs.dispose();
  }

  private spawn(p: Person): Body {
    const j = new Float32Array(JN);
    j[J.hipY] = p.pose === 'sit' ? 0.54 : STAND_HIP;
    const b: Body = {
      id: p.id, person: p, outfit: outfitFor(p), seed: frac(p.look * 97.31) * 100, x: p.x, z: p.z, heading: p.heading,
      j, target: new Float32Array(JN), phase: p.look * 6, speed: 0, scale: this.t < 0.5 ? 1 : 0, gone: false, tray: 0, pad: 0, cloth: 0,
      points: new Float32Array(DETECT_POINTS * 4), tableId: null,
    };
    this.setTargets(b, null);
    j.set(b.target);
    return b;
  }

  /** Opening: how far in a person at this spot has faded, 0 to 1. */
  reveal: ((x: number, z: number) => number) | null = null;

  update(state: SimState, dt: number, calm: boolean) {
    this.t += dt;
    let changed = false;
    for (const b of this.bodies.values()) b.gone = true;
    for (const p of state.people) {
      let b = this.bodies.get(p.id);
      if (!b || b.person.role !== p.role || b.person.look !== p.look) {
        b = this.spawn(p);
        this.bodies.set(p.id, b);
        changed = true;
      }
      b.gone = false;
      b.person = p;
    }
    for (const [id, b] of this.bodies) {
      b.scale = b.gone ? b.scale - dt / 0.3 : Math.min(1, b.scale + dt / 0.35);
      if (b.gone && b.scale <= 0) { this.bodies.delete(id); changed = true; }
    }
    if (changed || this.list.length !== this.bodies.size) this.list = [...this.bodies.values()].slice(0, MAX);

    for (const k of Object.keys(this.meshes) as PartName[]) this.counts[k] = 0;

    const move = 1 - Math.exp(-dt * 11);
    const ease = 1 - Math.exp(-dt * 7);
    let bi = 0;
    for (const b of this.list) {
      const p = b.person;
      const dx = p.x - b.x, dz = p.z - b.z;
      const jump = dx * dx + dz * dz > 4;
      const ox = b.x, oz = b.z;
      b.x = jump ? p.x : damp(b.x, p.x, move);
      b.z = jump ? p.z : damp(b.z, p.z, move);
      b.heading += wrap(p.heading - b.heading) * (jump ? 1 : 1 - Math.exp(-dt * 9));
      const dist = jump ? 0 : Math.hypot(b.x - ox, b.z - oz);
      if (dt > 0) b.speed = damp(b.speed, Math.min(3.5, dist / dt), 1 - Math.exp(-dt * 10));
      b.phase += (dist / (1.36 * b.outfit.height)) * Math.PI * 2;
      this.setTargets(b, state, calm);
      for (let i = 0; i < JN; i++) b.j[i] = damp(b.j[i]!, b.target[i]!, ease);
      this.write(b, bi++);
    }
    for (const k of Object.keys(this.meshes) as PartName[]) {
      const m = this.meshes[k];
      m.count = this.counts[k];
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.blobs.count = bi;
    this.blobs.instanceMatrix.needsUpdate = true;
  }

  private setTargets(b: Body, state: SimState | null, calm = false) {
    const t = b.target;
    const p = b.person;
    const time = calm ? 0 : this.t;
    const s = b.seed;
    t.fill(0);
    t[J.hipY] = STAND_HIP;
    t[J.outL] = t[J.outR] = 0.1;
    t[J.elbL] = t[J.elbR] = 0.18;
    const breathe = Math.sin(time * 1.3 + s);
    let tray = 0, pad = 0, cloth = 0;
    const moving = p.pose === 'walk' && b.speed > 0.08;
    const waiter = p.role === 'waiter';

    if (moving) {
      const amt = Math.min(1, b.speed / 1.1);
      const sn = Math.sin(b.phase), stride = (waiter ? 0.42 : 0.52) * amt;
      t[J.legL] = sn * stride + 0.06;
      t[J.legR] = -sn * stride + 0.06;
      t[J.kneeL] = (0.12 + Math.max(0, Math.cos(b.phase)) * 0.95) * amt;
      t[J.kneeR] = (0.12 + Math.max(0, -Math.cos(b.phase)) * 0.95) * amt;
      t[J.armL] = -sn * 0.5 * amt;
      t[J.armR] = sn * 0.5 * amt;
      t[J.elbL] = t[J.elbR] = 0.32;
      t[J.hipY] = STAND_HIP - 0.022 * amt + Math.abs(Math.cos(b.phase)) * 0.028 * amt;
      t[J.lean] = 0.05 * amt;
      t[J.twist] = sn * 0.09 * amt;
      if (waiter) { t[J.armL] = 0.35; t[J.elbL] = 1.5; t[J.outL] = 0.14; tray = 1; }
      if (p.role === 'busser') { cloth = 1; t[J.elbR] = 0.9; t[J.armR]! *= 0.3; }
    } else if (p.pose === 'sit') {
      const status = this.tableStatus(b, state);
      t[J.hipY] = 0.535;
      t[J.hipZ] = -0.05;
      t[J.legL] = t[J.legR] = 1.5;
      t[J.kneeL] = 1.42 + Math.sin(s) * 0.12; t[J.kneeR] = 1.42 + Math.sin(s * 2.1) * 0.12;
      t[J.spread] = 0.09;
      t[J.lean] = 0.1 + breathe * 0.012 + Math.sin(s * 3) * 0.05;
      t[J.outL] = t[J.outR] = 0.06; t[J.inL] = t[J.inR] = 0.28;
      t[J.armL] = t[J.armR] = 0.42;
      t[J.elbL] = t[J.elbR] = 1.32;
      t[J.nod] = 0.06;
      t[J.turn] = Math.sin(time * 0.37 + s) * 0.34 + Math.sin(time * 0.83 + s * 2) * 0.1;
      const beat = Math.sin(time * 0.9 + s * 1.7);
      if (status === 'served' && Math.sin(s * 5) > -0.35) {
        // Fork to mouth and back.
        const up = THREE.MathUtils.smoothstep(beat, 0.35, 0.9);
        t[J.armR] = 0.42 + up * 0.42; t[J.elbR] = 1.32 + up * 0.75;
        t[J.lean]! += 0.07; t[J.nod] = 0.2 - up * 0.1;
        t[J.turn]! *= 1 - up * 0.8;
      } else if (status === 'waiting') {
        // Reading the menu, then looking round for someone.
        const look = THREE.MathUtils.smoothstep(Math.sin(time * 0.31 + s), 0.2, 0.7);
        t[J.nod] = 0.3 * (1 - look); t[J.turn] = look * Math.sin(time * 0.6 + s) * 0.9;
        t[J.armL] = t[J.armR] = 0.5;
      } else if (beat > 0.4) {
        // Talking with a hand.
        const g = (beat - 0.4) / 0.6;
        t[J.armR] = 0.42 + g * 0.3; t[J.elbR] = 1.3 + g * 0.45 + Math.sin(time * 5 + s) * 0.12 * g;
        t[J.outR] = 0.06 + g * 0.3;
      }
    } else if (p.pose === 'serve') {
      const status = this.tableStatus(b, state);
      t[J.legL] = 0.08; t[J.legR] = -0.08; t[J.kneeL] = 0.1; t[J.kneeR] = 0.04;
      if (status === 'served' && Math.sin(s * 9) > 0) {
        tray = 1;
        t[J.lean] = 0.3; t[J.nod] = 0.12;
        t[J.armL] = 0.05; t[J.elbL] = 1.75; t[J.outL] = 0.3;
        const reach = 0.5 + 0.5 * Math.sin(time * 1.6 + s);
        t[J.armR] = 0.85 + reach * 0.4; t[J.elbR] = 0.75 - reach * 0.4;
      } else {
        pad = 1;
        t[J.lean] = 0.17; t[J.nod] = 0.2 + Math.sin(time * 0.8 + s) * 0.12;
        t[J.armL] = 0.42; t[J.elbL] = 1.5; t[J.inL] = 0.35;
        t[J.armR] = 0.4; t[J.elbR] = 1.62 + Math.sin(time * 9) * 0.05; t[J.inR] = 0.5;
        t[J.turn] = Math.sin(time * 0.6 + s) * 0.35;
      }
    } else if (p.pose === 'wipe') {
      cloth = 1;
      t[J.legL] = 0.24; t[J.legR] = -0.16; t[J.kneeL] = 0.2; t[J.kneeR] = 0.05;
      t[J.hipY] = STAND_HIP - 0.03; t[J.hipZ] = -0.08;
      t[J.lean] = 0.62; t[J.nod] = 0.1;
      t[J.armR] = 1.12 + Math.sin(time * 5.2) * 0.2; t[J.elbR] = 0.38 + Math.cos(time * 5.2) * 0.14;
      t[J.inR] = Math.cos(time * 5.2) * 0.32; t[J.outR] = 0.02;
      t[J.twist] = Math.cos(time * 5.2) * 0.07;
      t[J.armL] = 0.85; t[J.elbL] = 0.42; t[J.outL] = 0.22;
    } else {
      const shift = Math.sin(time * 0.33 + s);
      t[J.roll] = shift * 0.022;
      t[J.legL] = 0.03 + shift * 0.03; t[J.legR] = 0.03 - shift * 0.03;
      t[J.kneeL] = 0.05 + Math.max(0, shift) * 0.1; t[J.kneeR] = 0.05 + Math.max(0, -shift) * 0.1;
      t[J.lean] = breathe * 0.012;
      t[J.turn] = Math.sin(time * 0.41 + s) * 0.45; t[J.nod] = Math.sin(time * 0.27 + s) * 0.06;
      t[J.armL] = 0.04 + breathe * 0.02; t[J.armR] = 0.04 - breathe * 0.02;
      if (p.role === 'host') { t[J.armL] = t[J.armR] = 0.32; t[J.elbL] = t[J.elbR] = 1.3; t[J.inL] = t[J.inR] = 0.45; }
      else if (p.role === 'busser') { cloth = 1; t[J.elbR] = 1.1; t[J.inR] = 0.4; }
      else if (waiter) { t[J.armL] = t[J.armR] = 0.12; t[J.elbL] = t[J.elbR] = 0.95; t[J.inL] = t[J.inR] = 0.75; }
      else if (frac(s) > 0.55) {
        // Looking at a phone.
        t[J.armR] = 0.42; t[J.elbR] = 1.75; t[J.inR] = 0.3; t[J.nod] = 0.32; t[J.turn]! *= 0.3;
      }
    }
    b.tray = damp(b.tray, tray, 0.2);
    b.pad = damp(b.pad, pad, 0.2);
    b.cloth = damp(b.cloth, cloth, 0.2);
  }

  private tableStatus(b: Body, state: SimState | null) {
    if (!state) return null;
    let best = 1.7, id: string | null = null;
    for (const t of TABLES) {
      const d = Math.max(Math.abs(t.x - b.x), Math.abs(t.z - b.z));
      if (d < best) { best = d; id = t.id; }
    }
    b.tableId = id;
    return id ? (state.tables.find((t) => t.id === id)?.status ?? null) : null;
  }

  /** out = parent * T(x,y,z) * R(rx, ry, rz) */
  private joint(out: THREE.Matrix4, parent: THREE.Matrix4, x: number, y: number, z: number, rx: number, ry = 0, rz = 0) {
    this.q.setFromEuler(this.e.set(rx, ry, rz));
    this.mTmp.compose(this.p.set(x, y, z), this.q, this.s.set(1, 1, 1));
    return out.multiplyMatrices(parent, this.mTmp);
  }

  private put(name: PartName, m: THREE.Matrix4, c: THREE.Color | null, sx = 1, sy = 1, sz = 1) {
    const i = this.counts[name]++;
    const mesh = this.meshes[name];
    if (sx !== 1 || sy !== 1 || sz !== 1) mesh.setMatrixAt(i, this.mTmp.copy(m).scale(this.s.set(sx, sy, sz)));
    else mesh.setMatrixAt(i, m);
    if (c) mesh.setColorAt(i, c);
  }

  private mark(b: Body, i: number, m: THREE.Matrix4, x: number, y: number, z: number, r: number) {
    this.p.set(x, y, z).applyMatrix4(m);
    const o = i * 4;
    b.points[o] = this.p.x; b.points[o + 1] = this.p.y; b.points[o + 2] = this.p.z; b.points[o + 3] = r * b.outfit.height * b.scale;
  }

  private write(b: Body, index: number) {
    const o = b.outfit, j = b.j;
    const pop = Math.max(0.0001, b.scale * (2 - b.scale) * (this.reveal ? this.reveal(b.x, b.z) : 1));
    const h = o.height * pop;
    const sit = THREE.MathUtils.clamp((STAND_HIP - j[J.hipY]!) / 0.32, 0, 1);
    this.q.setFromEuler(this.e.set(0, b.heading, 0));
    this.mRoot.compose(this.p.set(b.x, 0, b.z), this.q, this.s.set(h, h, h));
    // On a chair the hips sit at the same height whatever the person's size.
    const hipY = j[J.hipY]! + sit * (0.535 / o.height - 0.535) * 0.9;
    this.joint(this.mPelvis, this.mRoot, 0, hipY, j[J.hipZ]!, sit * -0.05, 0, j[J.roll]!);
    this.joint(this.mTorso, this.mPelvis, 0, 0.05, 0, j[J.lean]!, j[J.twist]!, 0);
    this.joint(this.mHead, this.mTorso, 0, 0.49, 0.002, j[J.nod]! - j[J.lean]! * 0.45, j[J.turn]!, 0);
    const w = o.width;
    this.put('hips', this.mPelvis, o.layerKind === 'skirt' ? o.layer : o.bottom, w, 1, w);
    this.put('torso', this.mTorso, o.top, w, 1, w);
    this.put('head', this.mHead, o.skin);
    this.put((`hair${o.hairKind}`) as PartName, this.mHead, o.hair);
    if (o.layerKind === 'jacket' || o.layerKind === 'suit') this.put('jacket', this.mTorso, o.layerKind === 'suit' ? o.top : o.layer, w, 1 - sit * 0.05, w);
    if (o.layerKind === 'suit') this.put('suitFront', this.mTorso, o.layer, w, 1, w * 1.03);
    if (o.layerKind === 'tunic') this.put('jacket', this.mTorso, o.layer, w, 1.04, w);
    const swing = Math.max(Math.abs(j[J.legL]!), Math.abs(j[J.legR]!)) * (1 - sit);
    if (o.layerKind === 'apron' && sit < 0.5) this.put('apron', this.mPelvis, o.layer, w * 1.02, 1, w * (1.02 + swing * 1.25));
    if (o.layerKind === 'skirt' && sit < 0.6) this.put('skirt', this.mPelvis, o.layer, w * 1.02, 1 - sit * 0.5, w * (1.02 + swing * 1.1));

    this.mark(b, 0, this.mHead, 0, 0.18, 0, 0.15);
    this.mark(b, 1, this.mPelvis, 0, 0, 0, 0.13);

    for (let side = 0; side < 2; side++) {
      const k = side === 0 ? -1 : 1;
      const L = side === 0;
      const arm = L ? j[J.armL]! : j[J.armR]!, out = L ? j[J.outL]! : j[J.outR]!, inn = L ? j[J.inL]! : j[J.inR]!, elb = L ? j[J.elbL]! : j[J.elbR]!;
      this.joint(this.mA, this.mTorso, k * 0.176 * w, 0.418, 0, -arm, 0, k * out);
      this.joint(this.mB, this.mA, 0, -0.27, 0, -elb, 0, -k * inn);
      this.put('upper', this.mA, o.sleeve);
      this.put(o.shortSleeves ? 'fore' : 'sleeve', this.mB, o.shortSleeves ? o.skin : o.sleeve);
      this.joint(this.mC, this.mB, 0, -0.262, 0, 0);
      this.put('hand', this.mC, o.skin);
      this.mark(b, 2 + side * 3, this.mA, 0, 0, 0, 0.065);
      this.mark(b, 3 + side * 3, this.mB, 0, 0, 0, 0.05);
      this.mark(b, 4 + side * 3, this.mC, 0, 0, 0, 0.05);
      const prop = L ? (b.tray > b.pad ? 'tray' : 'pad') : 'cloth';
      const amount = L ? Math.max(b.tray, b.pad) : b.cloth;
      if (amount > 0.05) {
        // Trays and pads stay level whatever the arm does.
        this.p.setFromMatrixPosition(this.mC);
        const lift = prop === 'tray' ? 0.045 : prop === 'pad' ? 0.03 : -0.02;
        const fx = prop === 'tray' ? 0.06 : 0.02;
        this.p.set(this.p.x + Math.sin(b.heading) * fx, this.p.y + lift, this.p.z + Math.cos(b.heading) * fx);
        this.q.setFromEuler(this.e.set(prop === 'pad' ? 0.5 : 0, b.heading, 0, 'YXZ'));
        this.e.order = 'XYZ';
        this.mTmp.compose(this.p, this.q, this.s.setScalar(amount * pop));
        this.meshes[prop].setMatrixAt(this.counts[prop]++, this.mTmp);
      }

      const leg = L ? j[J.legL]! : j[J.legR]!, knee = L ? j[J.kneeL]! : j[J.kneeR]!;
      this.joint(this.mA, this.mPelvis, k * 0.078 * w, -0.02, 0, -leg, k * j[J.spread]!, 0);
      this.joint(this.mB, this.mA, 0, -0.41, 0, knee);
      this.put('thigh', this.mA, o.layerKind === 'skirt' && sit > 0.4 ? o.layer : o.bottom, w, 1, w);
      this.put('shin', this.mB, o.bottom);
      this.joint(this.mC, this.mB, 0, -0.392, 0.0, leg - knee);
      this.put('shoe', this.mC, o.shoe);
      this.mark(b, 8 + side * 3, this.mB, 0, 0, 0, 0.065);
      this.mark(b, 9 + side * 3, this.mC, 0, 0, 0.13, 0.045);
      this.mark(b, 10 + side * 3, this.mC, 0, 0, -0.03, 0.045);
    }
    const bs = (0.62 + sit * 0.1) * pop;
    this.mTmp.compose(this.p.set(b.x + Math.sin(b.heading) * sit * 0.2, 0.014, b.z + Math.cos(b.heading) * sit * 0.2), this.q.setFromEuler(this.e.set(0, b.heading, 0)), this.s.set(bs, 1, bs));
    this.blobs.setMatrixAt(index, this.mTmp);
  }
}
