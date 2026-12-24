import * as THREE from 'three';
import { SEATS, TABLES } from '../sim/layout';
import type { SimState, TableStatus } from '../sim/types';
import { box, Builder, cyl, ellipsoid, lathe, rbox, rng, slab } from './geo';
import type { Mats } from './materials';
import { clamp01, outQuart } from './motion';
import { C } from './palette';
import type { Built } from './work';

const TOP = 0.761;

const plateAt = (b: Builder, y: number, r = 0.125) =>
  b.add(lathe([[0, 0], [r * 0.62, 0], [r, 0.014], [r * 0.985, 0.018], [r * 0.66, 0.006], [0, 0.006]], 24), '#fbfaf6', [0, y, 0]);

/** Things that go on tables. All are modelled at a place setting: origin on the table top, +z towards the guest. */
export function* buildItems() {
  const r = rng(77);
  const cutlery = new Builder();
  const fork = (x: number, turn = 0) => {
    cutlery.add(box(0.011, 0.005, 0.12), C.metal, [x, 0.004, 0.03, 0, turn, 0]);
    cutlery.add(box(0.024, 0.005, 0.055), C.metal, [x, 0.004, -0.055, 0, turn, 0]);
  };
  fork(-0.158);
  cutlery.add(box(0.012, 0.005, 0.1), C.metal, [0.158, 0.004, 0.045]);
  cutlery.add(box(0.02, 0.005, 0.1), C.metal, [0.158, 0.004, -0.05]);

  const food = (kind: number) => {
    const b = new Builder();
    plateAt(b, 0);
    if (kind === 0) {
      for (let i = 0; i < 13; i++) b.add(ellipsoid(0.03, 0.012, 0.018, 7), ['#e7d4a4', '#dcc48d', '#f0e3c0'][i % 3]!, [(r() - 0.5) * 0.1, 0.014 + r() * 0.022, (r() - 0.5) * 0.1, r() - 0.5, r() * 6, 0]);
    } else if (kind === 1) {
      b.add(ellipsoid(0.055, 0.022, 0.036, 10), '#8d6142', [-0.015, 0.02, 0.012, 0, 0.5, 0]);
      b.add(ellipsoid(0.038, 0.024, 0.034, 10), '#f0e6c9', [0.03, 0.018, -0.035]);
      for (let i = 0; i < 5; i++) b.add(ellipsoid(0.028, 0.006, 0.01, 6), '#6f7d5c', [-0.045 + r() * 0.03, 0.02, -0.045 + r() * 0.03, 0, r() * 3, 0]);
    } else {
      for (let i = 0; i < 16; i++) b.add(ellipsoid(0.026, 0.006, 0.015, 6), i % 4 === 0 ? '#e9dcc0' : i % 2 ? '#7f8d6c' : '#6b7a5d', [(r() - 0.5) * 0.12, 0.012 + r() * 0.03, (r() - 0.5) * 0.12, r() - 0.5, r() * 6, 0]);
    }
    return b.build();
  };

  yield;
  const plate = new Builder();
  plateAt(plate, 0);
  const crumple = (seed: number) => {
    const g = new THREE.IcosahedronGeometry(0.056, 3);
    const p = g.attributes.position!;
    const q = rng(seed);
    const a = q() * 9, b = q() * 9;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) * 18, y = p.getY(i) * 18, z = p.getZ(i) * 18;
      const f = 1 + 0.3 * Math.sin(x * 2.6 + a) * Math.sin(z * 2.9 + b) + 0.2 * Math.sin(y * 5 + x * 3);
      p.setXYZ(i, p.getX(i) * f * 1.25, Math.max(-0.018, p.getY(i) * f * 0.62) + 0.018, p.getZ(i) * f);
    }
    g.computeVertexNormals();
    return new Builder().add(g, '#fdfcf8').build();
  };

  yield;
  const used = new Builder();
  plateAt(used, 0);
  used.add(ellipsoid(0.055, 0.003, 0.03, 10), '#8f6238', [0.01, 0.009, 0.01, 0, 0.6, 0]);
  used.add(ellipsoid(0.022, 0.01, 0.015, 7), '#c9ab74', [-0.035, 0.012, -0.03]);
  used.add(box(0.012, 0.005, 0.17), C.metal, [0.02, 0.02, 0.0, 0, 0.7, 0]);
  used.add(box(0.012, 0.005, 0.17), C.metal, [0.0, 0.02, 0.02, 0, 0.45, 0]);

  const stack = new Builder();
  for (let i = 0; i < 4; i++) plateAt(stack, i * 0.02, 0.125 - (i % 2) * 0.008);
  stack.add(ellipsoid(0.06, 0.006, 0.04, 9), '#94704c', [0.0, 0.076, 0.01]);
  stack.add(box(0.012, 0.006, 0.18), C.metal, [0.015, 0.086, 0, 0, 1.1, 0]);
  stack.add(box(0.012, 0.006, 0.18), C.metal, [-0.015, 0.086, 0.01, 0, 0.7, 0]);

  yield;
  const crumbs = new Builder();
  for (let i = 0; i < 12; i++) crumbs.add(box(0.012 + r() * 0.01, 0.006, 0.01), i % 2 ? '#d9bd8d' : '#8a6540', [(r() - 0.5) * 0.3, 0.003, (r() - 0.5) * 0.24, 0, r() * 3, 0]);

  const candle = new Builder();
  candle.add(lathe([[0, 0], [0.032, 0], [0.036, 0.05], [0.032, 0.05], [0.03, 0.036], [0, 0.036]], 16), '#fff0d6');
  const flame = new Builder().add(ellipsoid(0.02, 0.034, 0.02, 8), '#ffe1a6', [0, 0.062, 0]).add(cyl(0.026, 0.026, 0.003, 14), '#ffd692', [0, 0.038, 0]);
  const vase = new Builder();
  vase.add(lathe([[0, 0], [0.022, 0], [0.03, 0.03], [0.014, 0.075], [0.018, 0.095], [0, 0.09]], 14), '#eef1f7');
  for (let i = 0; i < 6; i++) vase.add(ellipsoid(0.012, 0.03, 0.005, 6), i % 2 ? C.sage : '#8b967f', [Math.cos(i) * 0.016, 0.115 + (i % 3) * 0.018, Math.sin(i) * 0.016, 0.3 * Math.sin(i), i, 0.3 * Math.cos(i)]);

  yield;
  const menu = new Builder();
  menu.add(rbox(0.17, 0.008, 0.24, 0.003, 1), C.blue).add(box(0.09, 0.003, 0.012), '#e8edfa', [0, 0.005, -0.05]).add(box(0.06, 0.003, 0.008), '#b9c8ec', [0, 0.005, -0.025]);

  yield;
  const wine = lathe([[0.0, 0.0], [0.032, 0.002], [0.005, 0.008], [0.004, 0.08], [0.03, 0.1], [0.04, 0.14], [0.031, 0.19]], 14);
  const tumbler = lathe([[0, 0.002], [0.029, 0.002], [0.036, 0.1]], 14);
  return {
    napkin: { g: new Builder().add(slab(0.085, 0.17, 0.014, 0.01, 0.004), '#9db4ea', [0, 0.013, 0]).add(box(0.086, 0.0145, 0.022), C.blue, [0, 0.0075, 0.045]).build(), m: 'matte' },
    plate: { g: plate.build(), m: 'satin' },
    cutlery: { g: cutlery.build(), m: 'metal' },
    tumbler: { g: new Builder().add(tumbler, '#ffffff').build(), m: 'glass' },
    water: { g: new Builder().add(cyl(0.032, 0.028, 0.058, 14), '#d5e4f8', [0, 0.034, 0]).build(), m: 'glass' },
    wine: { g: new Builder().add(wine, '#ffffff').build(), m: 'glass' },
    wineFill: { g: new Builder().add(lathe([[0, 0.1], [0.029, 0.102], [0.037, 0.13], [0, 0.13]], 12), '#e9d8a0').build(), m: 'satin' },
    food0: { g: food(0), m: 'satin' }, food1: { g: food(1), m: 'satin' }, food2: { g: food(2), m: 'satin' },
    used: { g: used.build(), m: 'satin' }, stack: { g: stack.build(), m: 'satin' },
    crumple0: { g: crumple(1), m: 'matte' }, crumple1: { g: crumple(8), m: 'matte' },
    crumbs: { g: crumbs.build(), m: 'matte' },
    menu: { g: menu.build(), m: 'satin' },
    candle: { g: candle.build(), m: 'satin' }, flame: { g: flame.build(), m: 'lit' }, vase: { g: vase.build(), m: 'satin' },
  } satisfies Record<string, { g: THREE.BufferGeometry; m: keyof Mats }>;
}

export type ItemGeometry = Built<typeof buildItems>;
type Item = keyof ItemGeometry;
const MAX = 96;

interface Spot { x: number; z: number; ry: number; seat: number; sx: number; sz: number }

/** Where each guest's plate goes, per table. */
const SPOTS: Record<string, Spot[]> = Object.fromEntries(TABLES.map((t) => [t.id, SEATS.filter((s) => s.tableId === t.id).map((s) => {
  const dx = s.x - t.x, dz = s.z - t.z;
  const along = t.shape === 'long' ? dx : 0;
  const ox = t.shape === 'long' ? 0 : dx, oz = dz;
  const len = Math.hypot(ox, oz) || 1;
  const reach = (Math.abs(oz) > Math.abs(ox) ? t.d : t.w) / 2 - (t.w < 0.9 ? 0.16 : 0.185);
  return { x: t.x + along + (ox / len) * reach, z: t.z + (oz / len) * reach, ry: Math.atan2(ox, oz), seat: s.index, sx: s.x, sz: s.z };
})]));

interface Laid { sig: string; status: TableStatus; taken: number[]; next: { sig: string; status: TableStatus; taken: number[] } | null; t: number }
const CLEAR = 0.24, SET = 0.62, DONE_LAYING = 9;

/** Keeps every table's top in step with its status. Things are cleared, then laid one after another. */
export class Settings {
  readonly root = new THREE.Group();
  private meshes = {} as Record<Item, THREE.InstancedMesh>;
  private counts = {} as Record<Item, number>;
  private laid: Laid[] = [];
  private seats: Record<string, number[]> = {};
  private wait = 0;
  private grow = 1;
  private n = 0;
  private phase: Laid | null = null;
  private dirty = true;
  /** Opening: 0 to 1 per table. */
  reveal: ((table: number) => number) | null = null;
  private revealing = false;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);

  constructor(items: ItemGeometry, mats: Mats) {
    for (const k of Object.keys(items) as Item[]) {
      const { g, m } = items[k];
      const mesh = new THREE.InstancedMesh(g, mats[m], MAX);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.receiveShadow = m !== 'glass' && m !== 'lit';
      mesh.castShadow = k === 'stack' || k === 'crumple0' || k === 'crumple1' || k === 'candle' || k === 'vase';
      if (m === 'glass') mesh.renderOrder = 3;
      this.meshes[k] = mesh;
      this.root.add(mesh);
    }
  }

  dispose() {
    for (const m of Object.values(this.meshes)) m.dispose();
  }

  private put(k: Item, x: number, z: number, ry = 0, y = 0, rx = 0, rz = 0) {
    const i = this.counts[k];
    if (i >= MAX) return;
    let size = this.grow, lift = 0;
    const l = this.phase;
    if (l && l.next) size *= 1 - clamp01((l.t - (this.n % 9) * 0.008) / (CLEAR - 0.07)) ** 2;
    else if (l && l.t < SET) {
      const g = outQuart(clamp01((l.t - this.n * 0.007) / 0.3));
      size *= g;
      lift = (1 - g) * 0.12;
    }
    this.n++;
    if (size < 0.01) return;
    this.counts[k]++;
    this.q.setFromEuler(this.e.set(rx, ry, rz, 'YXZ'));
    this.meshes[k].setMatrixAt(i, this.m.compose(this.p.set(x, TOP + y * size + lift, z), this.q, this.s.setScalar(size)));
  }

  update(state: SimState, dt: number, calm: boolean) {
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = 0.15;
      TABLES.forEach((def, i) => {
        const t = state.tables.find((x) => x.id === def.id);
        if (!t) return;
        if (t.status === 'waiting' || t.status === 'served') {
          const seated = SPOTS[def.id]!.filter((s) => state.people.some((p) => p.role === 'guest' && p.pose === 'sit' && Math.abs(p.x - s.sx) + Math.abs(p.z - s.sz) < 0.5)).map((s) => s.seat);
          if (seated.length >= (this.seats[def.id]?.length ?? 0)) this.seats[def.id] = seated;
        } else if (t.status === 'free') this.seats[def.id] = [];
        const taken = this.seats[def.id] ?? [];
        const sig = `${t.status}${taken.join('')}`;
        const l = this.laid[i];
        if (!l) this.laid[i] = { sig, status: t.status, taken, next: null, t: DONE_LAYING };
        else if (calm && l.sig !== sig) Object.assign(l, { sig, status: t.status, taken, next: null, t: DONE_LAYING });
        else if (l.next ? l.next.sig !== sig : l.sig !== sig) {
          if (!l.next) l.t = 0;
          l.next = { sig, status: t.status, taken };
        } else return;
        this.dirty = true;
      });
    }
    for (const l of this.laid) {
      if (!l || (!l.next && l.t >= SET)) continue;
      l.t += dt;
      this.dirty = true;
      if (l.next && l.t >= CLEAR) Object.assign(l, { ...l.next, next: null, t: 0 });
    }
    if (this.reveal) this.revealing = true;
    if (!this.dirty && !this.revealing) return;
    this.revealing = this.reveal !== null;
    this.dirty = false;
    for (const k of Object.keys(this.meshes) as Item[]) this.counts[k] = 0;
    TABLES.forEach((t, ti) => {
      const l = this.laid[ti];
      if (!l) return;
      this.grow = this.reveal ? this.reveal(ti) : 1;
      this.phase = l;
      this.n = 0;
      if (this.grow > 0) this.lay(t, ti, l.status, l.taken);
    });
    for (const k of Object.keys(this.meshes) as Item[]) {
      const m = this.meshes[k];
      m.count = this.counts[k];
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
    }
  }

  private lay(t: (typeof TABLES)[number], ti: number, status: TableStatus, taken: number[]) {
    const spots = SPOTS[t.id]!;
    const r = rng(ti * 31 + 5);
    const small = t.w < 0.9;
    const cx = t.x + (t.shape === 'long' ? 0.31 : 0), cz = t.z;
    const messy = status === 'dirty';
    // Centrepiece.
    const oz = small ? 0.12 : 0.06;
    this.put('candle', cx, cz - oz);
    if (!messy) this.put('flame', cx, cz - oz);
    this.put('vase', cx + (small ? 0.03 : 0.07), cz + (small ? 0.12 : 0.05));
    // Every place at a used table is out of order, also the ones nobody sat at.
    const who = messy ? spots.map((s) => s.seat) : taken;
    if (messy) {
      this.put('stack', t.x - (t.shape === 'long' ? 0.35 : 0.02), t.z + 0.01, r() * 6);
      this.put('crumbs', t.x + (r() - 0.5) * 0.2, t.z + 0.1, r() * 6);
    }
    for (const s of spots) {
      const sin = Math.sin(s.ry), cos = Math.cos(s.ry);
      const at = (dx: number, dz: number): [number, number] => [s.x + dx * cos + dz * sin, s.z - dx * sin + dz * cos];
      const here = who.includes(s.seat);
      const glass = at(small ? 0.13 : 0.15, small ? -0.1 : -0.13);
      const second = at(small ? 0.06 : 0.07, small ? -0.17 : -0.18);
      if (messy && here) {
        const k = Math.floor(r() * 3);
        if (k !== 0) this.put('used', ...at((r() - 0.5) * 0.08, (r() - 0.5) * 0.05), s.ry + (r() - 0.5));
        this.put(r() < 0.5 ? 'crumple0' : 'crumple1', ...at(k === 0 ? 0 : -0.15, k === 0 ? 0 : 0.02 + r() * 0.05), r() * 6, k === 0 ? 0 : 0.004);
        if (r() < 0.25) this.put('tumbler', glass[0], glass[1], r() * 6, 0.034, Math.PI / 2);
        else this.put('tumbler', glass[0] + (r() - 0.5) * 0.06, glass[1] + (r() - 0.5) * 0.06);
        if (r() < 0.6) this.put('wine', ...second);
        continue;
      }
      this.put('tumbler', ...glass);
      if (status === 'served' && here) {
        this.put((`food${(ti + s.seat) % 3}`) as Item, s.x, s.z, s.ry);
        this.put('cutlery', s.x, s.z, s.ry);
        this.put('water', ...glass);
        this.put('wine', ...second);
        this.put('wineFill', ...second);
      } else if (status === 'waiting' && here) {
        // Just sat down: the menu lies on the plate.
        this.put('plate', s.x, s.z, s.ry);
        this.put('cutlery', s.x, s.z, s.ry);
        this.put('wine', ...second);
        this.put('menu', ...at((r() - 0.5) * 0.04, 0.01), s.ry + (r() - 0.5) * 0.3, 0.018);
      } else {
        // Laid and ready: plate, folded napkin, cutlery and both glasses at every seat.
        this.put('plate', s.x, s.z, s.ry);
        this.put('napkin', s.x, s.z, s.ry, 0.006);
        this.put('cutlery', s.x, s.z, s.ry);
        this.put('wine', ...second);
      }
    }
  }
}
