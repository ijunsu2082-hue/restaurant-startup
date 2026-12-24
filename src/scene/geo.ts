import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

type Place = THREE.Matrix4 | [x: number, y: number, z: number, rx?: number, ry?: number, rz?: number];

const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);

export function place(p: Place): THREE.Matrix4 {
  if (p instanceof THREE.Matrix4) return p;
  const [x, y, z, rx = 0, ry = 0, rz = 0] = p;
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _one);
}

/** kind (0 still, 1 drops in, 2 rises, 3 lowers from above), delay in seconds, pivot x, pivot z. */
export type BuildStage = [kind: number, delay: number, x: number, z: number];

/** Collects many small shapes into one vertex-coloured geometry, so a whole kit of furniture is one draw call. */
export class Builder {
  private parts: Array<{ g: THREE.BufferGeometry; c: THREE.Color; b: BuildStage }> = [];
  /** How the next shapes arrive in the opening. */
  stage: BuildStage = [0, 0, 0, 0];

  add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, at: Place = [0, 0, 0]): this {
    const own = g.clone();
    own.applyMatrix4(place(at));
    this.parts.push({ g: own, c: new THREE.Color(color), b: this.stage });
    g.dispose();
    return this;
  }

  get empty() {
    return this.parts.length === 0;
  }

  /** UVs are box-projected in metres, with u along the grain. */
  build(): THREE.BufferGeometry {
    let verts = 0;
    let idx = 0;
    for (const { g } of this.parts) {
      const n = g.attributes.position!.count;
      verts += n;
      idx += g.index ? g.index.count : n;
    }
    const pos = new Float32Array(verts * 3);
    const nor = new Float32Array(verts * 3);
    const col = new Float32Array(verts * 3);
    const uv = new Float32Array(verts * 2);
    const build = new Float32Array(verts * 4);
    const index = new Uint32Array(idx);
    let v = 0;
    let k = 0;
    for (const { g, c, b } of this.parts) {
      const p = g.attributes.position!;
      const nn = g.attributes.normal!;
      const tint = g.attributes.color; // optional shading painted on the shape itself
      for (let i = 0; i < p.count; i++) {
        const o = (v + i) * 3;
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const nx = nn.getX(i), ny = nn.getY(i), nz = nn.getZ(i);
        pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
        nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz;
        const f = tint ? tint.getX(i) : 1;
        col[o] = c.r * f; col[o + 1] = c.g * f; col[o + 2] = c.b * f;
        build.set(b, (v + i) * 4);
        const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
        const u2 = (v + i) * 2;
        if (ay >= ax && ay >= az) { uv[u2] = x; uv[u2 + 1] = z; }
        else if (ax >= az) { uv[u2] = z; uv[u2 + 1] = y; }
        else { uv[u2] = x; uv[u2 + 1] = y; }
      }
      if (g.index) for (let i = 0; i < g.index.count; i++) index[k++] = g.index.getX(i) + v;
      else for (let i = 0; i < p.count; i++) index[k++] = v + i;
      v += p.count;
      g.dispose();
    }
    this.parts = [];
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (build.some((x) => x !== 0)) out.setAttribute('aBuild', new THREE.BufferAttribute(build, 4));
    out.setIndex(new THREE.BufferAttribute(index, 1));
    return out;
  }
}

export const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
export const rbox = (w: number, h: number, d: number, r = 0.02, seg = 2) =>
  new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
export const cyl = (rt: number, rb: number, h: number, seg = 14, open = false) =>
  new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
export const ball = (r: number, seg = 12) => new THREE.SphereGeometry(r, seg, Math.max(6, Math.round(seg * 0.7)));
export const ellipsoid = (rx: number, ry: number, rz: number, seg = 12) => {
  const g = ball(1, seg);
  g.scale(rx, ry, rz);
  g.computeVertexNormals();
  return g;
};
export const lathe = (pts: Array<[r: number, y: number]>, seg = 16) =>
  new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
export const tube = (pts: Array<[number, number, number]>, r: number, seg = 10, radial = 6) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), seg, r, radial);
/** Rod between two points. */
export function rod(b: Builder, a: [number, number, number], c: [number, number, number], ra: number, rc: number, color: THREE.ColorRepresentation, seg = 8) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...c);
  const dir = to.clone().sub(from);
  const len = dir.length();
  const m = new THREE.Matrix4().compose(
    from.add(to).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
    _one.clone(),
  );
  b.add(cyl(rc, ra, len, seg), color, m);
}
/** Flat slab with rounded corners in plan and a small bevel, top at y = 0. */
export function slab(w: number, d: number, t: number, corner: number, bevel = 0.008) {
  const s = new THREE.Shape();
  const x = w / 2 - bevel, y = d / 2 - bevel, r = Math.max(0.001, Math.min(corner, x, y));
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y); s.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x, y - r); s.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  s.lineTo(-x + r, y); s.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, -y + r); s.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  const g = new THREE.ExtrudeGeometry(s, { depth: t - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 6 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -t + bevel, 0);
  return g;
}

/** Small deterministic random source, so both canvases build the same room. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
