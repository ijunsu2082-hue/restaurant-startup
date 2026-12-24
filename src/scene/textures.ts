import * as THREE from 'three';
import { BAR, DOOR, HOST_STAND, PASS, ROOM, SEATS, TABLES } from '../sim/layout';
import { C } from './palette';
import { rng } from './geo';
import type { Work } from './work';

function canvas(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, srgb = true) {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  draw(el.getContext('2d')!);
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

const FONT = '"Archivo Variable", Archivo, "Helvetica Neue", Arial, sans-serif';

/** Checker of two pale terrazzos. One repeat is 4 x 4 tiles of 0.6 m. */
export function floorTexture() {
  const t = canvas(1024, 1024, (c) => {
    const r = rng(7);
    const n = 4, s = 1024 / n;
    const chips = ['#9a9488', '#b9ab95', '#7d889f', '#f2eee6', '#a49e95', '#5f6d8b'];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const alt = (i + j) % 2 === 0;
      c.save();
      c.beginPath();
      c.rect(i * s, j * s, s, s);
      c.clip();
      c.fillStyle = alt ? '#d6cfc2' : '#a9b4ca';
      c.fillRect(i * s, j * s, s, s);
      for (let k = 0; k < 150; k++) {
        const x = (i + r()) * s, y = (j + r()) * s, q = 1.5 + r() * r() * 8;
        c.globalAlpha = 0.28 + r() * 0.4;
        c.fillStyle = chips[Math.floor(r() * chips.length)]!;
        c.beginPath();
        const a0 = r() * 6.28, m = 4 + Math.floor(r() * 3);
        for (let p = 0; p < m; p++) {
          const a = a0 + (p / m) * 6.28, d = q * (0.6 + r() * 0.6);
          c.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
        }
        c.fill();
      }
      c.globalAlpha = 1;
      c.restore();
      c.strokeStyle = 'rgba(120,120,125,0.55)';
      c.lineWidth = 2.5;
      c.strokeRect(i * s, j * s, s, s);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Near-white grain that multiplies the wood colour. One repeat is 1 m. */
export function woodTexture() {
  const t = canvas(512, 512, (c) => {
    const r = rng(21);
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 230; i++) {
      const y = r() * 512, a = 1 + r() * 5, f = 0.004 + r() * 0.008, ph = r() * 6;
      c.strokeStyle = r() < 0.7 ? `rgba(105,66,34,${0.05 + r() * 0.13})` : `rgba(255,240,215,${0.1 + r() * 0.2})`;
      c.lineWidth = 0.6 + r() * 2.6;
      c.beginPath();
      for (let x = -8; x <= 520; x += 12) c.lineTo(x, y + Math.sin(x * f + ph) * a);
      c.stroke();
    }
    // Board joints.
    c.fillStyle = 'rgba(70,42,20,0.35)';
    for (let y = 0; y < 512; y += 128) c.fillRect(0, y, 512, 1.5);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** White metro tiles, one repeat 0.6 x 0.4 m (2 x 4 staggered). */
export function tileTexture() {
  const t = canvas(384, 256, (c) => {
    const r = rng(5);
    c.fillStyle = '#b9bcc2';
    c.fillRect(0, 0, 384, 256);
    for (let row = 0; row < 4; row++) for (let i = -1; i < 3; i++) {
      const x = i * 192 + (row % 2 ? 96 : 0);
      const l = 243 + Math.floor(r() * 8);
      c.fillStyle = `rgb(${l},${l},${l - 4})`;
      c.fillRect(x + 2.5, row * 64 + 2.5, 187, 59);
      c.fillStyle = 'rgba(255,255,255,0.8)';
      c.fillRect(x + 4, row * 64 + 4, 184, 5);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function menuTexture() {
  return canvas(1024, 640, (c) => {
    c.fillStyle = '#fbfaf6';
    c.fillRect(0, 0, 1024, 640);
    c.fillStyle = C.blueDeep;
    c.font = `750 92px ${FONT}`;
    c.fillText('Tonight', 60, 128);
    c.font = `500 36px ${FONT}`;
    const col = (x: number, items: Array<[string, string]>) => items.forEach(([a, b], i) => {
      c.textAlign = 'left';
      c.fillText(a, x, 232 + i * 66);
      c.textAlign = 'right';
      c.fillText(b, x + 410, 232 + i * 66);
      c.globalAlpha = 0.25;
      c.fillRect(x, 250 + i * 66, 410, 2);
      c.globalAlpha = 1;
    });
    col(60, [['Leek soup', '9'], ['Burrata, peach', '14'], ['Clams, white wine', '16'], ['Roast chicken', '24'], ['Rigatoni', '19'], ['Hake, potatoes', '26']]);
    col(554, [['Fried potatoes', '7'], ['Bitter leaves', '8'], ['Bread, butter', '5'], ['Almond tart', '9'], ['Lemon ice', '7'], ['Cheese plate', '13']]);
  });
}

/** Framed prints for the walls: plain shapes from the brand blue. */
export function printTexture(kind: number) {
  return canvas(256, 340, (c) => {
    c.fillStyle = '#f3efe6';
    c.fillRect(0, 0, 256, 340);
    if (kind === 0) {
      c.fillStyle = C.blue;
      c.beginPath(); c.arc(128, 150, 74, 0, 7); c.fill();
      c.fillStyle = '#f3efe6';
      c.beginPath(); c.arc(128, 150, 50, 0, 7); c.fill();
      c.fillStyle = '#c9b79b';
      c.beginPath(); c.arc(128, 150, 26, 0, 7); c.fill();
      c.fillStyle = C.blueDeep; c.fillRect(40, 272, 176, 8);
    } else if (kind === 1) {
      c.fillStyle = '#9db2da';
      c.fillRect(0, 210, 256, 130);
      c.fillStyle = C.blueDeep;
      c.beginPath(); c.moveTo(96, 220); c.quadraticCurveTo(84, 130, 112, 110); c.lineTo(112, 60); c.lineTo(140, 60); c.lineTo(140, 110); c.quadraticCurveTo(170, 130, 158, 220); c.fill();
      c.fillStyle = '#e3d6bd';
      c.beginPath(); c.arc(190, 200, 26, 0, 7); c.fill();
    } else {
      c.fillStyle = C.blue;
      for (let i = 0; i < 5; i++) c.fillRect(38, 48 + i * 52, 180 - (i % 2) * 60, 26);
    }
  });
}

/** Street at dusk, seen through the front windows in the security views only. */
export function streetTexture() {
  return canvas(1024, 512, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, '#16275a');
    g.addColorStop(0.55, '#4a62a0');
    g.addColorStop(0.8, '#a99fb4');
    g.addColorStop(1, '#6d6d7c');
    c.fillStyle = g;
    c.fillRect(0, 0, 1024, 512);
    const r = rng(12);
    let x = 0;
    while (x < 1024) {
      const w = 70 + r() * 110, h = 170 + r() * 190;
      c.fillStyle = `rgb(${32 + r() * 16},${38 + r() * 16},${66 + r() * 20})`;
      c.fillRect(x, 470 - h, w, h);
      for (let wy = 470 - h + 18; wy < 410; wy += 34) for (let wx = x + 12; wx < x + w - 18; wx += 26) {
        c.fillStyle = r() < 0.34 ? 'rgba(255,214,150,0.85)' : 'rgba(120,140,190,0.25)';
        c.fillRect(wx, wy, 13, 19);
      }
      x += w + 3;
    }
    c.fillStyle = '#3d4152';
    c.fillRect(0, 470, 1024, 42);
  });
}

/** Soft round blob, white in alpha. */
export function blobTexture(power = 1.6) {
  return canvas(128, 128, (c) => {
    const img = c.createImageData(128, 128);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
      const d = Math.hypot(x - 63.5, y - 63.5) / 63.5;
      const o = (y * 128 + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = 255 * Math.pow(Math.max(0, 1 - d), power);
    }
    c.putImageData(img, 0, 0);
  });
}

/** Lamps hang over every table; long tables get two. */
export const LAMPS: Array<[number, number]> = TABLES.flatMap((t): Array<[number, number]> =>
  t.shape === 'long' ? [[t.x - 0.5, t.z], [t.x + 0.5, t.z]] : [[t.x, t.z]]);

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const rectDist = (x: number, z: number, cx: number, cz: number, hw: number, hd: number) => {
  const dx = Math.abs(x - cx) - hw, dz = Math.abs(z - cz) - hd;
  return Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0);
};

/**
 * Baked light for the whole room, looked up by floor position: r is the warm light from the lamps,
 * g is contact shadow on the floor. One texture read replaces 14 real lights.
 */
export function* roomLightTexture(): Work<THREE.DataTexture> {
  const W = 576, H = 384;
  const data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) {
    if (j % 4 === 0) yield;
    const z = ((j + 0.5) / H - 0.5) * ROOM.depth;
    const tables = TABLES.filter((t) => Math.abs(z - t.z) < t.d / 2 + 0.3);
    const seats = SEATS.filter((s) => Math.abs(z - s.z) < 0.36);
    for (let i = 0; i < W; i++) {
      const x = ((i + 0.5) / W - 0.5) * ROOM.width;
      let pool = 0;
      for (const [lx, lz] of LAMPS) {
        const r2 = ((x - lx) * (x - lx) + (z - lz) * (z - lz)) / 2.6;
        const f = 1 + r2;
        pool += 0.78 / (f * f * f);
      }
      pool += 0.6 * Math.exp(-((Math.max(0, Math.abs(x - PASS.x) - 2.6)) ** 2) * 1.6) * Math.exp(-Math.max(0, z + 5.4) * 1.3);
      pool += 0.35 * Math.exp(-((Math.max(0, Math.abs(x - BAR.x) - 1.5)) ** 2) * 1.6) * Math.exp(-Math.max(0, z + 5) * 1.5);
      let ao = 0;
      for (const t of tables) {
        const d = t.shape === 'round' ? Math.hypot(x - t.x, z - t.z) - t.w / 2 : rectDist(x, z, t.x, t.z, t.w / 2, t.d / 2);
        ao = Math.max(ao, 0.6 * (1 - smooth(-0.35, 0.28, d)));
      }
      let chair = 0;
      for (const s of seats) {
        const d = Math.max(Math.abs(x - s.x), Math.abs(z - s.z));
        if (d < 0.5) chair = Math.max(chair, 0.62 * (1 - smooth(0.06, 0.36, Math.hypot(x - s.x, z - s.z))));
      }
      ao = 1 - (1 - ao) * (1 - chair);
      const solid = Math.min(
        rectDist(x, z, BAR.x, BAR.z, BAR.width / 2, BAR.depth / 2),
        rectDist(x, z, PASS.x, -5.75, 3, 0.3),
        rectDist(x, z, HOST_STAND.x - 0.42, HOST_STAND.z, 0.2, 0.28),
        rectDist(x, z, -8.72, 2.2, 0.22, 1.6),
      );
      ao = 1 - (1 - ao) * (1 - 0.55 * (1 - smooth(0, 0.4, solid)));
      const wall = Math.min(x + 9, 9 - x, z + 6, Math.abs(x - DOOR.x) < DOOR.width / 2 ? 9 : 6 - z);
      ao = 1 - (1 - ao) * (1 - 0.4 * (1 - smooth(0, 0.7, wall)));
      const o = (j * W + i) * 4;
      data[o] = Math.min(255, pool * 200);
      data[o + 1] = 255 * (1 - ao);
      data[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
