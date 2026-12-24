import * as THREE from 'three';
import { BAR, DOOR, HOST_STAND, PASS, ROOM, TABLES } from '../sim/layout';
import { ball, box, Builder, cyl, ellipsoid, lathe, place, rbox, rng, rod, slab, tube } from './geo';
import { Kit, type KitGeometry } from './kit';
import { fromDoor, INTRO, landAt } from './motion';
import { C } from './palette';
import { LAMPS } from './textures';
import type { Work } from './work';

const HW = ROOM.width / 2;
const HD = ROOM.depth / 2;
const T = 0.2; // wall thickness
const H = ROOM.height;
const RAIL = 1.05; // height of the darker lower band
export const LOW = 0.46; // height of the cut walls
const DOOR_L = DOOR.x - DOOR.width / 2;
const DOOR_R = DOOR.x + DOOR.width / 2;
export const LAMP_Y = 2.12;

/** A wall along x (axis 'x', at z = at) or along z (axis 'z', at x = at), painted in two blues. */
function wall(k: Kit, axis: 'x' | 'z', at: number, from: number, to: number, y0: number, y1: number, thick = T) {
  const len = to - from;
  const mid = (from + to) / 2;
  const put = (a: number, b: number, color: string) => {
    if (b - a < 0.01) return;
    const y = (a + b) / 2;
    k.matte.add(axis === 'x' ? box(len, b - a, thick) : box(thick, b - a, len), color, axis === 'x' ? [mid, y, at] : [at, y, mid]);
  };
  put(y0, Math.min(y1, RAIL), C.paintDeep);
  put(Math.max(y0, RAIL), y1, C.paint);
}

function trim(k: Kit, axis: 'x' | 'z', at: number, from: number, to: number, y: number, h: number, d: number, color: string, wood = false) {
  const b = wood ? k.wood : k.satin;
  b.add(axis === 'x' ? box(to - from, h, d) : box(d, h, to - from), color, axis === 'x' ? [(from + to) / 2, y, at] : [at, y, (from + to) / 2]);
}

/** A leafy plant in a pot: blades on a few stems, muted sage. */
function plant(k: Kit, x: number, z: number, scale: number, seed: number, pot: string = C.pot) {
  const r = rng(seed);
  k.stage(1, landAt(x, z) + 0.05, x, z);
  const pr = 0.2 * scale, ph = 0.38 * scale;
  k.satin.add(lathe([[0, 0], [pr * 0.72, 0], [pr, ph], [pr * 0.88, ph], [pr * 0.84, ph * 0.86], [0, ph * 0.86]], 18), pot, [x, 0, z]);
  k.matte.add(cyl(pr * 0.84, pr * 0.84, 0.02, 14), C.soil, [x, ph * 0.88, z]);
  const stems = 5;
  for (let s = 0; s < stems; s++) {
    const a = (s / stems) * 6.28 + r();
    const lean = 0.12 + r() * 0.24;
    const top: [number, number, number] = [x + Math.cos(a) * lean * scale, ph + (0.75 + r() * 0.65) * scale, z + Math.sin(a) * lean * scale];
    rod(k.matte, [x + Math.cos(a) * 0.03, ph * 0.85, z + Math.sin(a) * 0.03], top, 0.012 * scale, 0.007 * scale, '#6b5a47', 5);
    const n = 8;
    for (let i = 0; i < n; i++) {
      const f = 0.3 + (i / (n - 1)) * 0.72;
      const la = a + i * 2.4 + r() * 0.5;
      const len = (0.27 + r() * 0.13) * scale * (1.1 - f * 0.25);
      const leaf = ellipsoid(len * 0.27, 0.007, len * 0.5, 8);
      leaf.translate(0, 0, len * 0.5);
      const p = new THREE.Vector3(x + (top[0] - x) * f, ph * 0.85 + (top[1] - ph * 0.85) * Math.min(1, f), z + (top[2] - z) * f);
      const m = new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.55 + r() * 0.75, la, (r() - 0.5) * 0.7, 'YXZ')), new THREE.Vector3(1, 1, 1));
      k.leaf.add(leaf, r() < 0.5 ? C.sage : r() < 0.6 ? C.sageDark : '#7b8671', m);
    }
  }
}

function frame(k: Kit, w: number, h: number, at: THREE.Matrix4) {
  k.wood.add(rbox(w, h, 0.04, 0.01, 1), C.oakPale, at);
}

/** Everything that stays put in every view. */
export function* buildShell(): Work<KitGeometry> {
  const k = new Kit();
  const r = rng(3);

  yield;
  // Floor slab edge. The floor surface itself is a separate textured mesh.
  k.matte.add(rbox(ROOM.width + T * 2, 0.34, ROOM.depth + T * 2, 0.03), C.slab, [0, -0.175, 0]);
  k.matte.add(box(ROOM.width + T * 2 - 0.3, 0.12, ROOM.depth + T * 2 - 0.3), C.blueNight, [0, -0.4, 0]);

  k.stage(2, INTRO.backWall, 0, 0);
  yield;
  // Back wall around the pass opening, then the left wall.
  const pl = PASS.x - PASS.width / 2, pr = PASS.x + PASS.width / 2;
  const wy0 = 1.06, wy1 = 2.0;
  wall(k, 'x', -HD - T / 2, -HW - T, pl, 0, H);
  wall(k, 'x', -HD - T / 2, pr, HW + T, 0, H);
  wall(k, 'x', -HD - T / 2, pl, pr, 0, wy0);
  wall(k, 'x', -HD - T / 2, pl, pr, wy1, H);
  trim(k, 'x', -HD - T / 2, -HW - T, HW + T, H + 0.025, 0.05, T + 0.02, C.cap);
  k.stage(2, INTRO.leftWall, 0, 0);
  wall(k, 'z', -HW - T / 2, -HD, HD + T, 0, H);
  trim(k, 'z', -HW - T / 2, -HD, HD + T, H + 0.025, 0.05, T + 0.02, C.cap);
  k.stage(2, INTRO.backWall, 0, 0);
  yield;
  // Chair rail and skirting.
  for (const [a, b] of [[-HW, pl - 0.3], [pr + 0.3, 3.72], [4.78, HW]] as const) {
    trim(k, 'x', -HD + 0.015, a, b, RAIL, 0.05, 0.035, C.oakPale, true);
    trim(k, 'x', -HD + 0.012, a, b, 0.06, 0.12, 0.024, C.blueNight);
  }
  k.stage(2, INTRO.leftWall, 0, 0);
  trim(k, 'z', -HW + 0.015, -HD, HD, RAIL, 0.05, 0.035, C.oakPale, true);
  trim(k, 'z', -HW + 0.012, -HD, HD, 0.06, 0.12, 0.024, C.blueNight);

  k.stage(2, INTRO.backWall, 0, 0);
  yield;
  // Kitchen pass: tiled surround, a warm kitchen behind, a counter in front.
  const tz = -HD + 0.02;
  k.tile.add(box(0.3, H, 0.04), '#ffffff', [pl - 0.15, H / 2, tz]);
  k.tile.add(box(0.3, H, 0.04), '#ffffff', [pr + 0.15, H / 2, tz]);
  k.tile.add(box(PASS.width, H - wy1, 0.04), '#ffffff', [PASS.x, (H + wy1) / 2, tz]);
  k.tile.add(box(PASS.width, wy0, 0.04), '#ffffff', [PASS.x, wy0 / 2, tz]);
  const kz = -HD - T;
  k.lit.add(box(PASS.width, 1.5, 0.05), '#d89a5c', [PASS.x, 1.5, kz - 0.95]);
  k.lit.add(box(PASS.width, 0.05, 0.95), '#ffd6a0', [PASS.x, 2.28, kz - 0.48]);
  k.lit.add(box(PASS.width, 0.05, 0.95), '#8f633d', [PASS.x, 0.98, kz - 0.48]);
  for (const x of [pl, pr]) k.lit.add(box(0.05, 1.4, 0.95), '#a8713f', [x, 1.6, kz - 0.48]);
  k.satin.add(rbox(PASS.width + 0.3, 0.16, 1.2, 0.02), C.cap, [PASS.x, 2.42, kz - 0.55]);
  k.satin.add(rbox(PASS.width + 0.3, 1.1, 1.2, 0.02), C.slab, [PASS.x, 0.4, kz - 0.55]);
  yield;
  // Kitchen silhouettes: hood, shelf, pans, pots.
  k.lit.add(box(1.9, 0.34, 0.5), '#7a5637', [PASS.x + 1.3, 2.08, kz - 0.66]);
  k.lit.add(box(2.6, 0.03, 0.22), '#5c3f29', [PASS.x - 1.5, 1.74, kz - 0.8]);
  for (let i = 0; i < 9; i++) {
    const h = 0.1 + r() * 0.12;
    k.lit.add(cyl(0.05 + r() * 0.05, 0.05 + r() * 0.04, h, 10), i % 3 ? '#6b4a30' : '#f0c890', [PASS.x - 2.6 + i * 0.27, 1.755 + h / 2, kz - 0.78]);
  }
  for (let i = 0; i < 5; i++) {
    k.lit.add(cyl(0.11 + (i % 2) * 0.03, 0.1, 0.03, 14), '#4a3322', [PASS.x + 0.6 + i * 0.34, 1.62, kz - 0.86, Math.PI / 2]);
    k.lit.add(box(0.02, 0.2, 0.02), '#4a3322', [PASS.x + 0.6 + i * 0.34, 1.8, kz - 0.86]);
  }
  k.lit.add(box(5, 0.24, 0.4), '#4f3725', [PASS.x, 1.1, kz - 0.72]);
  for (const x of [-1.8, -1.2, 0.9, 1.7]) k.lit.add(cyl(0.14, 0.13, 0.2, 12), '#38271b', [x, 1.32, kz - 0.7]);
  yield;
  // Counter.
  k.satin.add(rbox(PASS.width, 0.06, 0.62, 0.015), C.metal, [PASS.x, wy0 + 0.02, -5.76]);
  k.wood.add(box(PASS.width - 0.1, 0.9, 0.04), C.oak, [PASS.x, 0.55, -5.48]);
  for (let i = 0; i <= 30; i++) k.wood.add(box(0.05, 0.9, 0.03), C.oakPale, [pl + 0.1 + i * ((PASS.width - 0.2) / 30), 0.55, -5.45]);
  k.satin.add(box(PASS.width - 0.1, 0.1, 0.05), C.steel, [PASS.x, 0.05, -5.48]);
  yield;
  // Heat lamps, ticket rail, plates waiting.
  k.metal.add(box(PASS.width - 0.4, 0.025, 0.03), C.metal, [PASS.x, wy1 - 0.05, -5.94]);
  for (const x of [-2.3, -1.95, -1.4, 0.2, 0.55, 1.6, 2.2]) k.satin.add(box(0.1, 0.2, 0.004), '#fbfaf5', [x, wy1 - 0.16, -5.93]);
  for (const x of [-1.9, 0, 1.9]) {
    rod(k.metal, [x, 2.6, -5.72], [x, 1.98, -5.72], 0.008, 0.008, C.brass, 6);
    rod(k.metal, [x, 2.6, -5.98], [x, 2.6, -5.72], 0.01, 0.01, C.brass, 6);
    k.metal.add(lathe([[0.025, 0.13], [0.05, 0.1], [0.12, 0]], 16), C.brass, [x, 1.86, -5.72]);
    k.lit.add(ball(0.045, 10), C.lamp, [x, 1.88, -5.72]);
  }
  for (const [x, food] of [[-2.0, '#c8b48c'], [-1.62, '#b98f6a'], [0.05, '#d9cba5'], [1.75, '#9c7a58'], [2.12, '#c8b48c']] as const) {
    k.satin.add(cyl(0.13, 0.09, 0.02, 20), C.white, [x, wy0 + 0.062, -5.68]);
    k.matte.add(ellipsoid(0.07, 0.03, 0.06, 10), food, [x, wy0 + 0.08, -5.68]);
  }
  k.satin.add(cyl(0.12, 0.12, 0.2, 18), C.white, [-2.72, wy0 + 0.15, -5.78]);
  k.satin.add(cyl(0.09, 0.09, 0.26, 18), C.white, [2.72, wy0 + 0.18, -5.78]);

  yield;
  // Kitchen door with a round window.
  k.satin.add(rbox(1.06, 2.2, 0.08, 0.01, 1), C.oakPale, [4.25, 1.1, -HD + 0.02]);
  k.satin.add(rbox(0.9, 2.08, 0.08, 0.01, 1), '#e9e6de', [4.25, 1.06, -HD + 0.04]);
  k.metal.add(new THREE.TorusGeometry(0.17, 0.02, 8, 24), C.brass, [4.25, 1.58, -HD + 0.085]);
  k.lit.add(cyl(0.165, 0.165, 0.01, 24), '#f0bf84', [4.25, 1.58, -HD + 0.082, Math.PI / 2]);
  k.metal.add(box(0.6, 0.24, 0.01), C.metal, [4.25, 0.24, -HD + 0.085]);
  k.metal.add(box(0.03, 0.26, 0.03), C.brass, [3.9, 1.12, -HD + 0.1]);

  yield;
  // Bar with stools, shelves and bottles.
  const bx = BAR.x, bz = BAR.z;
  k.stage(1, landAt(bx, bz) - 0.1, bx, bz);
  k.wood.add(box(BAR.width - 0.12, 1.0, BAR.depth - 0.16), C.oakDark, [bx, 0.5, bz]);
  for (let i = 0; i < 25; i++) k.wood.add(cyl(0.04, 0.04, 0.88, 8), C.oak, [bx - BAR.width / 2 + 0.14 + i * ((BAR.width - 0.28) / 24), 0.54, bz + BAR.depth / 2 - 0.1]);
  k.satin.add(slab(BAR.width, BAR.depth, 0.06, 0.06, 0.012), '#eceae4', [bx, 1.08, bz]);
  rod(k.metal, [bx - 1.65, 0.2, bz + 0.38], [bx + 1.65, 0.2, bz + 0.38], 0.018, 0.018, C.brass, 8);
  for (const x of [bx - 1.15, bx, bx + 1.15]) {
    k.stage(1, landAt(x, bz) + 0.08, x, bz + 0.68);
    k.satin.add(cyl(0.17, 0.16, 0.06, 20), C.blueDeep, [x, 0.76, bz + 0.68]);
    k.metal.add(new THREE.TorusGeometry(0.15, 0.01, 6, 20), C.brass, [x, 0.26, bz + 0.68, Math.PI / 2]);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      rod(k.wood, [x + Math.cos(a) * 0.1, 0.74, bz + 0.68 + Math.sin(a) * 0.1], [x + Math.cos(a) * 0.17, 0, bz + 0.68 + Math.sin(a) * 0.17], 0.017, 0.013, C.oak, 7);
    }
  }
  k.stage(2, INTRO.backWall, 0, 0);
  k.wood.add(rbox(3.3, 1.72, 0.05, 0.01, 1), C.oakDark, [bx, 2.02, -HD + 0.03]);
  k.lit.add(box(3.1, 0.02, 0.02), '#ffd9a0', [bx, 2.84, -HD + 0.07]);
  const bottles = ['#5b6b82', '#d9c79f', '#2d3a57', '#8c6a48', '#cfd8e4', '#56625a', '#b7a27a', '#e9e4d8'];
  for (const y of [1.34, 1.84, 2.34]) {
    k.wood.add(box(3.2, 0.035, 0.24), C.oakPale, [bx, y, -HD + 0.17]);
    k.lit.add(box(3.1, 0.012, 0.012), '#ffcf90', [bx, y - 0.024, -HD + 0.06]);
    let x = bx - 1.5;
    while (x < bx + 1.5) {
      const kind = r();
      if (kind < 0.7) {
        const h = 0.24 + r() * 0.1, w = 0.034 + r() * 0.012;
        const c = bottles[Math.floor(r() * bottles.length)]!;
        k.satin.add(lathe([[0, 0], [w, 0], [w, h * 0.58], [w * 0.36, h * 0.74], [w * 0.36, h], [0, h]], 10), c, [x, y + 0.018, -HD + 0.16]);
        if (r() < 0.6) k.satin.add(cyl(w * 1.04, w * 1.04, h * 0.2, 10, true), '#f1ede2', [x, y + 0.018 + h * 0.32, -HD + 0.16]);
        x += 0.1 + r() * 0.03;
      } else {
        for (let q = 0; q < 2; q++) k.glass.add(cyl(0.035, 0.028, 0.09, 10, true), '#fff', [x, y + 0.063, -HD + 0.13 + q * 0.08]);
        x += 0.11;
      }
    }
  }
  k.stage(1, landAt(bx, bz) - 0.1, bx, bz);
  yield;
  // On the bar: tap, tray of glasses, a small lamp.
  k.metal.add(tube([[0, 0, 0], [0, 0.26, 0], [0, 0.32, 0.06], [0, 0.27, 0.12]], 0.018, 12, 8), C.brass, [bx + 0.55, 1.08, bz - 0.12]);
  k.metal.add(cyl(0.04, 0.05, 0.03, 12), C.brass, [bx + 0.55, 1.095, bz - 0.12]);
  k.wood.add(slab(0.5, 0.3, 0.02, 0.05), C.oakPale, [bx - 0.7, 1.102, bz]);
  for (let i = 0; i < 6; i++) k.glass.add(cyl(0.035, 0.028, 0.1, 10, true), '#fff', [bx - 0.86 + (i % 3) * 0.16, 1.15, bz - 0.07 + Math.floor(i / 3) * 0.14]);
  k.satin.add(cyl(0.05, 0.06, 0.02, 14), C.steel, [bx + 1.45, 1.09, bz]);
  rod(k.metal, [bx + 1.45, 1.09, bz], [bx + 1.45, 1.36, bz], 0.008, 0.008, C.brass, 6);
  k.lit.add(cyl(0.06, 0.1, 0.13, 16), '#ffe0b0', [bx + 1.45, 1.4, bz]);

  yield;
  // Waiting bench along the left wall, prints above, coats on hooks.
  k.stage(1, landAt(-8.7, 2.2), -8.74, 2.2);
  k.wood.add(rbox(0.42, 0.06, 3.2, 0.02), C.oak, [-8.74, 0.44, 2.2]);
  k.satin.add(rbox(0.38, 0.07, 3.1, 0.03), C.blue, [-8.74, 0.5, 2.2]);
  k.wood.add(rbox(0.05, 0.4, 3.2, 0.02), C.oak, [-8.93, 0.78, 2.2]);
  for (const z of [0.75, 2.2, 3.65]) k.wood.add(box(0.36, 0.42, 0.06), C.oakDark, [-8.74, 0.21, z]);
  k.stage(2, INTRO.leftWall, 0, 0);
  for (const z of [0.95, 2.2, 3.45]) frame(k, 0.74, 0.96, place([-HW + 0.025, 1.95, z, 0, Math.PI / 2]));
  k.wood.add(rbox(0.04, 0.12, 1.5, 0.01), C.oakPale, [-HW + 0.03, 1.78, -2.9]);
  const coats = ['#3b465f', '#b7a184', '#5f5a66', '#8fa0bd'];
  for (let i = 0; i < 5; i++) {
    const z = -3.5 + i * 0.3;
    k.metal.add(cyl(0.012, 0.012, 0.1, 8), C.brass, [-HW + 0.09, 1.78, z, 0, 0, Math.PI / 2]);
    if (i !== 2) {
      const c = coats[i > 2 ? i - 1 : i]!;
      k.matte.add(lathe([[0.02, 0], [0.06, -0.04], [0.11, -0.2], [0.13, -0.6], [0.15, -0.86], [0, -0.84]].reverse() as Array<[number, number]>, 12), c, new THREE.Matrix4().makeScale(0.62, 1, 1).setPosition(-HW + 0.12, 1.76, z));
    }
  }
  k.stage(1, landAt(-8.7, -1.6), -8.72, -1.6);
  k.matte.add(cyl(0.12, 0.1, 0.5, 14), '#c9bfae', [-8.72, 0.25, -1.6]);
  for (const a of [-0.12, 0.1]) rod(k.matte, [-8.72 + a * 0.3, 0.1, -1.6], [-8.72 + a, 0.84, -1.58], 0.02, 0.012, a < 0 ? C.blue : C.steel, 8);

  yield;
  // Host stand: slanted top, small lamp, book.
  const hx = HOST_STAND.x - 0.42, hz = HOST_STAND.z;
  k.stage(1, landAt(hx, hz), hx, hz);
  k.wood.add(rbox(0.4, 1.0, 0.56, 0.02), C.oak, [hx, 0.5, hz]);
  k.wood.add(rbox(0.5, 0.04, 0.66, 0.015), C.oakDark, [hx, 1.05, hz, 0, 0, 0.12]);
  k.satin.add(box(0.05, 0.62, 0.4), C.blue, [hx - 0.19, 0.56, hz]);
  k.satin.add(box(0.26, 0.02, 0.36), C.white, [hx, 1.085, hz + 0.08, 0, 0, 0.12]);
  rod(k.metal, [hx - 0.12, 1.05, hz - 0.24], [hx - 0.12, 1.36, hz - 0.24], 0.008, 0.008, C.brass, 6);
  k.lit.add(cyl(0.045, 0.085, 0.11, 14), '#ffe0b0', [hx - 0.12, 1.38, hz - 0.24]);

  yield;
  // Menu board on the back wall, right.
  k.stage(2, INTRO.backWall, 0, 0);
  frame(k, 2.56, 1.62, place([6.75, 2.05, -HD + 0.03]));
  yield;
  // Side station under the menu board.
  k.stage(1, landAt(6.75, -5.7), 6.75, -5.76);
  k.wood.add(rbox(1.9, 0.86, 0.42, 0.02), C.oak, [6.75, 0.45, -5.76]);
  k.satin.add(slab(1.98, 0.48, 0.04, 0.02), '#eceae4', [6.75, 0.92, -5.75]);
  for (const x of [6.15, 6.75, 7.35]) k.metal.add(cyl(0.012, 0.012, 0.14, 8), C.brass, [x, 0.66, -5.54, 0, 0, Math.PI / 2]);
  for (const [x, n] of [[6.05, 7], [6.36, 5]] as const) for (let i = 0; i < n; i++) k.satin.add(cyl(0.12, 0.085, 0.012, 18), C.white, [x, 0.93 + i * 0.016, -5.76]);
  for (let i = 0; i < 8; i++) k.glass.add(cyl(0.035, 0.028, 0.11, 10, true), '#fff', [6.85 + (i % 4) * 0.1, 0.98, -5.84 + Math.floor(i / 4) * 0.13]);
  k.satin.add(lathe([[0, 0], [0.06, 0], [0.075, 0.12], [0.04, 0.2], [0.05, 0.25]], 14), C.blue, [7.45, 0.92, -5.76]);

  k.stage(2, INTRO.lowWall + 0.2, 0, 0);
  yield;
  // Entrance: frame, open glass door, mat.
  for (const x of [DOOR_L - 0.05, DOOR_R + 0.05]) k.satin.add(rbox(0.1, 2.36, 0.24, 0.01, 1), C.cap, [x, 1.18, HD + T / 2]);
  k.satin.add(rbox(DOOR.width + 0.3, 0.12, 0.26, 0.01, 1), C.cap, [DOOR.x, 2.38, HD + T / 2]);
  const door = place([DOOR_R - 0.02, 0, HD + T, 0, -Math.PI / 2 + 0.2, 0]);
  const onDoor = (x: number, y: number, z: number) => door.clone().multiply(place([x, y, z]));
  for (const [w, h, x, y] of [[0.09, 2.2, 0.05, 1.14], [0.09, 2.2, 0.85, 1.14], [0.9, 0.14, 0.45, 0.1], [0.9, 0.1, 0.45, 2.2]] as const) k.wood.add(rbox(w, h, 0.05, 0.01, 1), C.oakPale, onDoor(x, y, 0));
  k.pane.add(box(0.72, 2.0, 0.015), '#fff', onDoor(0.45, 1.16, 0));
  k.metal.add(cyl(0.013, 0.013, 0.5, 8), C.brass, onDoor(0.8, 1.1, 0.05));
  k.matte.add(rbox(1.5, 0.016, 0.8, 0.006, 1), '#4b5163', [DOOR.x, 0.008, HD - 0.62]);

  k.stage(0, 0, 0, 0);
  yield;
  // Pavement outside the door.
  k.matte.add(rbox(5.0, 0.26, 3.3, 0.03), '#8e9097', [-6.7, -0.15, HD + T + 1.62]);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) {
    const v = 0.93 + r() * 0.1;
    k.matte.add(rbox(0.8, 0.03, 0.78, 0.01, 1), new THREE.Color(C.pavement).multiplyScalar(v), [-9.2 + 0.42 + i * 0.832, -0.015, HD + T + 0.44 + j * 0.8]);
  }
  k.matte.add(rbox(5.0, 0.3, 0.18, 0.02), C.kerb, [-6.7, -0.15, HD + T + 3.34]);
  yield;
  // Pavement board and a planter either side of the way in.
  k.stage(1, INTRO.furniture, -4.95, HD + 1.3);
  for (const s of [-1, 1]) {
    k.wood.add(rbox(0.58, 0.95, 0.03, 0.01, 1), C.oakPale, [-4.95, 0.46, HD + 1.3 + s * 0.13, s * -0.22]);
    k.satin.add(box(0.48, 0.74, 0.01), C.blueDeep, [-4.95, 0.51, HD + 1.3 + s * 0.139, s * -0.22]);
    k.satin.add(box(0.3, 0.05, 0.004), C.white, [-4.95, 0.68, HD + 1.3 + s * 0.11 + s * 0.01, s * -0.22]);
    for (const y of [0.53, 0.44, 0.35]) k.satin.add(box(0.22, 0.02, 0.004), '#b8c6e6', [-4.95, y, HD + 1.3 + s * (0.145 + (0.51 - y) * 0.22), s * -0.22]);
  }
  yield;
  plant(k, -8.55, HD + 0.72, 0.95, 40);
  yield;
  plant(k, -4.95, HD + 0.62, 0.8, 41, C.blueTint);

  yield;
  // Plants inside, clear of the aisles.
  yield;
  plant(k, 8.5, -5.45, 1.25, 11);
  yield;
  plant(k, -8.55, 5.35, 1.1, 12);
  yield;
  plant(k, -4.35, -5.55, 1.0, 13, C.blueTint);
  yield;
  plant(k, 8.55, 5.5, 0.75, 14);

  yield;
  // Planter along the right wall.
  k.stage(1, landAt(8.76, 0.5), 8.76, 0.5);
  k.wood.add(rbox(0.34, 0.5, 3.0, 0.02), C.oak, [8.76, 0.25, 0.5]);
  k.matte.add(box(0.28, 0.02, 2.92), C.soil, [8.76, 0.5, 0.5]);
  for (let i = 0; i < 64; i++) {
    const len = 0.2 + r() * 0.2;
    const leaf = ellipsoid(0.028 + r() * 0.02, 0.006, len * 0.5, 7);
    leaf.translate(0, 0, len * 0.5);
    k.leaf.add(leaf, i % 3 ? C.sage : '#7b8671', new THREE.Matrix4().compose(
      new THREE.Vector3(8.76 + (r() - 0.5) * 0.18, 0.5, -0.9 + (i / 63) * 2.8),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.75 - r() * 0.7, r() * 6.28, 0, 'YXZ')), new THREE.Vector3(1, 1, 1)));
  }

  yield;
  // Wall lamps on the left wall. Their glow is drawn separately.
  k.stage(2, INTRO.leftWall, 0, 0);
  for (const [x, y, z] of SCONCES) {
    k.metal.add(cyl(0.05, 0.05, 0.02, 16), C.brass, [x - 0.04, y - 0.06, z, 0, 0, Math.PI / 2]);
    k.lit.add(ball(0.075, 14), '#ffe6bd', [x + 0.06, y, z]);
  }

  yield;
  // Table bases.
  for (const t of TABLES) {
    k.stage(1, landAt(t.x, t.z), t.x, t.z);
    const legs: Array<[number, number]> = t.shape === 'long' ? [[-0.62, 0], [0.62, 0]] : [[0, 0]];
    for (const [dx, dz] of legs) {
      k.satin.add(lathe([[0, 0.03], [0.04, 0.03], [0.21, 0.018], [0.225, 0], [0, 0]].reverse() as Array<[number, number]>, 24), C.steel, [t.x + dx, 0, t.z + dz]);
      k.satin.add(cyl(0.032, 0.036, 0.68, 14), C.steel, [t.x + dx, 0.37, t.z + dz]);
      k.satin.add(cyl(0.14, 0.04, 0.03, 16), C.steel, [t.x + dx, 0.705, t.z + dz]);
    }
    const top = t.shape === 'round' ? slab(t.w, t.d, 0.045, t.w / 2, 0.01) : slab(t.w, t.d, 0.045, 0.06, 0.01);
    k.wood.add(top, r() < 0.5 ? C.oak : '#bf9060', place([t.x, 0.76, t.z, 0, t.rotation, 0]));
  }
  return yield* k.build();
}

export const SCONCES: Array<[number, number, number]> = [[-HW + 0.06, 2.2, -0.6], [-HW + 0.06, 2.2, 4.6]];

/** Lamps over the tables, hidden in the floor plan. */
export function* buildLamps(): Work<KitGeometry> {
  const k = new Kit();
  for (const [x, z] of LAMPS) {
    k.stage(3, INTRO.lamps + fromDoor(x, z) * 0.3, x, z);
    k.metal.add(lathe([[0.02, 0.17], [0.035, 0.15], [0.05, 0.13], [0.13, 0.085], [0.19, 0.0], [0.196, 0.0], [0.135, 0.095], [0.052, 0.142], [0.02, 0.18]], 24), C.brass, [x, LAMP_Y, z]);
    k.lit.add(cyl(0.165, 0.165, 0.004, 20), '#fff0d2', [x, LAMP_Y + 0.022, z]);
    k.satin.add(cyl(0.006, 0.006, H - LAMP_Y - 0.22, 5), C.steel, [x, (H + LAMP_Y + 0.1) / 2, z]);
  }
  return yield* k.build();
}

/** Low front and right walls for the cutaway. */
export function* buildCutaway(): Work<KitGeometry> {
  const k = new Kit();
  k.stage(2, INTRO.lowWall, 0, 0);
  wall(k, 'x', HD + T / 2, DOOR_R + 0.1, HW + T, 0, LOW, T - 0.006);
  wall(k, 'x', HD + T / 2, -HW - T, DOOR_L - 0.1, 0, LOW, T - 0.006);
  wall(k, 'z', HW + T / 2, -HD, HD + T, 0, LOW, T - 0.006);
  trim(k, 'x', HD + T / 2, DOOR_R + 0.1, HW + T, LOW + 0.02, 0.04, T - 0.004, C.cap);
  trim(k, 'z', HW + T / 2, -HD, HD, LOW + 0.02, 0.04, T - 0.004, C.cap);
  yield;
  // Camera 2 hangs from the front corner, which is cut away here, so it gets a pole.
  rod(k.satin, [HW + T / 2, LOW, HD + T / 2], [HW + T / 2, 3.5, HD + T / 2], 0.035, 0.03, C.cap, 12);
  rod(k.satin, [HW + T / 2, 3.48, HD + T / 2], [8.6, 3.48, 5.6], 0.025, 0.025, C.cap, 10);
  return yield* k.build();
}

/** Full front and right walls, ceiling and street, only for the security views. */
export function* buildEnclosure(): Work<KitGeometry> {
  const k = new Kit();
  const z = HD + T / 2;
  const sill = 0.85, head = 2.65;
  wall(k, 'x', z, -HW - T, DOOR_L - 0.1, 0, H);
  wall(k, 'x', z, DOOR_L - 0.1, DOOR_R + 0.1, 2.44, H);
  wall(k, 'x', z, DOOR_R + 0.1, HW + T, 0, sill);
  wall(k, 'x', z, DOOR_R + 0.1, HW + T, head, H);
  const wins: Array<[number, number]> = [[-4.4, -0.6], [0.0, 3.8], [4.4, 8.2]];
  let x = DOOR_R + 0.1;
  for (const [a, b] of [...wins, [HW + T, HW + T] as [number, number]]) {
    wall(k, 'x', z, x, a, sill, head);
    x = b;
  }
  for (const [a, b] of wins) {
    const mid = (a + b) / 2;
    k.pane.add(box(b - a, head - sill, 0.02), '#fff', [mid, (sill + head) / 2, z]);
    for (const xx of [a + 0.03, a + (b - a) / 3, a + ((b - a) * 2) / 3, b - 0.03]) k.wood.add(box(0.06, head - sill, 0.12), C.oakPale, [xx, (sill + head) / 2, z]);
    for (const y of [sill + 0.03, head - 0.03, 2.1]) k.wood.add(box(b - a, 0.06, 0.12), C.oakPale, [mid, y, z]);
    k.wood.add(box(b - a + 0.2, 0.04, 0.24), C.oak, [mid, sill - 0.01, HD - 0.04]);
  }
  wall(k, 'z', HW + T / 2, -HD, HD, 0, H);
  trim(k, 'z', HW - 0.015, -HD, HD, RAIL, 0.05, 0.035, C.oakPale, true);
  trim(k, 'x', HD - 0.012, DOOR_R + 0.1, HW, 0.06, 0.12, 0.024, C.blueNight);
  for (const zz of [-3.4, 0.5, 3.6]) frame(k, 0.98, 1.3, place([HW - 0.025, 2.0, zz, 0, -Math.PI / 2]));
  k.matte.add(box(HW * 2 + 0.4, 0.1, HD * 2 + 0.4), '#d9d5cb', [0, H + 0.05, 0]);
  for (const lz of new Set(LAMPS.map((l) => l[1]))) k.satin.add(box(HW * 2, 0.04, 0.05), C.steel, [0, H - 0.03, lz]);
  k.lit.add(box(60, 0.1, 9), '#2c3146', [0, -0.12, HD + T + 7.9]);
  k.lit.add(box(60, 0.1, 3.5), '#50566c', [0, -0.09, HD + T + 1.7]);
  return yield* k.build();
}

/** One chair: seat at 0.46 m, facing +z. */
export function buildChair() {
  const k = new Builder();
  const wood = C.oak;
  k.add(slab(0.41, 0.41, 0.035, 0.12, 0.01), wood, [0, 0.445, 0]);
  for (const [x, z] of [[-0.16, 0.16], [0.16, 0.16]] as const) rod(k, [x, 0.43, z], [x * 1.16, 0, z * 1.16], 0.018, 0.012, wood, 7);
  for (const s of [-1, 1]) {
    k.add(tube([[s * 0.2, 0, -0.215], [s * 0.172, 0.43, -0.17], [s * 0.178, 0.64, -0.195], [s * 0.17, 0.8, -0.235]], 0.0155, 9, 6), wood);
  }
  k.add(tube([[-0.178, 0.79, -0.232], [-0.09, 0.8, -0.268], [0.09, 0.8, -0.268], [0.178, 0.79, -0.232]], 0.026, 10, 7), C.oakPale);
  k.add(tube([[-0.175, 0.63, -0.194], [0, 0.63, -0.226], [0.175, 0.63, -0.194]], 0.013, 8, 6), wood);
  for (const x of [-0.07, 0, 0.07]) rod(k, [x, 0.63, -0.222], [x, 0.79, -0.262], 0.008, 0.008, wood, 5);
  for (const s of [-1, 1]) rod(k, [s * 0.178, 0.2, 0.175], [s * 0.188, 0.2, -0.195], 0.009, 0.009, wood, 5);
  return k.build();
}

export const buildCushion = () => new Builder().add(slab(0.36, 0.36, 0.03, 0.11, 0.012), '#2a4fa8', [0, 0.468, 0.005]).build();

/** White dome camera, mounted at the origin and looking along -z (like a three.js camera). */
export function* buildCameraBody(): Work<KitGeometry> {
  const k = new Kit();
  k.satin.add(rbox(0.15, 0.15, 0.3, 0.045, 3), '#f4f4f1', [0, 0, 0.02]);
  k.satin.add(rbox(0.19, 0.03, 0.36, 0.014, 2), '#ffffff', [0, 0.088, -0.01]);
  k.satin.add(cyl(0.062, 0.062, 0.02, 20), '#16181d', [0, 0, -0.135, Math.PI / 2]);
  k.satin.add(ball(0.04, 14), '#2a3550', [0, 0, -0.125]);
  rod(k.satin, [0, 0.06, 0.1], [0, 0.26, 0.16], 0.022, 0.022, '#e4e4e0', 10);
  k.satin.add(cyl(0.07, 0.07, 0.025, 18), '#f4f4f1', [0, 0.27, 0.16]);
  return yield* k.build();
}
