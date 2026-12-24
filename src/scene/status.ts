import * as THREE from 'three';
import { CAMERAS, ROOM, TABLES, type CameraDef } from '../sim/layout';
import { DIRTY_ALERT_SECONDS, WAITER_ALERT_SECONDS, type SimState, type TableDef, type TableStatus } from '../sim/types';
import { STATE } from './palette';

export const stateColor = (s: TableStatus) => (s === 'free' ? STATE.free : s === 'dirty' ? STATE.dirty : STATE.seated);
export const overdue = (t: { status: TableStatus; timer: number }) => t.status === 'waiting' && t.timer >= WAITER_ALERT_SECONDS;

const PLANE = 3.6;

/** Half width, half depth and corner radius of the pad under a table. */
export function padShape(t: TableDef): [number, number, number] {
  const hw = t.w / 2 + (t.shape === 'long' ? 0.2 : 0.66), hd = t.d / 2 + (t.seats === 2 ? 0.26 : 0.66);
  return [hw, hd, t.shape === 'round' && t.seats === 4 ? hw : Math.min(0.42, hd)];
}

/**
 * Tinted pads with a crisp edge under each table, drawn in one call. A new state sweeps round the ring, an alert
 * sends out a ripple, and the selected and hovered tables get a white outline.
 */
export class Pads {
  readonly mesh: THREE.InstancedMesh;
  private a: Record<'aColor' | 'aPrev' | 'aFlags' | 'aMove', THREE.InstancedBufferAttribute>;
  private c = new THREE.Color();
  private mat: THREE.ShaderMaterial;
  private seen: Array<{ status: string; mix: number; alert: boolean; ripple: number }> = [];

  constructor() {
    const g = new THREE.PlaneGeometry(PLANE, PLANE);
    g.rotateX(-Math.PI / 2);
    const n = TABLES.length;
    const shape = new Float32Array(n * 3);
    TABLES.forEach((t, i) => shape.set(padShape(t), i * 3));
    g.setAttribute('aShape', new THREE.InstancedBufferAttribute(shape, 3));
    const attr = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.a = { aColor: attr(3), aPrev: attr(3), aFlags: attr(4), aMove: attr(3) };
    for (const [k, v] of Object.entries(this.a)) g.setAttribute(k, v);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: `
        attribute vec3 aShape; attribute vec3 aColor; attribute vec3 aPrev; attribute vec4 aFlags; attribute vec3 aMove;
        varying vec2 vP; varying vec3 vShape; varying vec3 vColor; varying vec3 vPrev; varying vec4 vFlags; varying vec3 vMove;
        void main() {
          vP = position.xz; vShape = aShape; vColor = aColor; vPrev = aPrev; vFlags = aFlags; vMove = aMove;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec2 vP; varying vec3 vShape; varying vec3 vColor; varying vec3 vPrev; varying vec4 vFlags; varying vec3 vMove;
        void main() {
          vec2 q = abs(vP) - vShape.xy + vShape.z;
          float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - vShape.z;
          float px = fwidth(d);
          float pulse = vFlags.y, sel = vFlags.z, hov = vFlags.w;
          // Once round the table, clockwise from the front.
          float turn = atan(-vP.x, vP.y) / 6.2831853 + 0.5;
          float drawn = vFlags.x;
          float on = drawn >= 1.0 ? 1.0 : 1.0 - smoothstep(drawn * 1.06 - 0.06, drawn * 1.06, turn);
          float head = drawn > 0.0 && drawn < 1.0 ? smoothstep(0.12, 0.0, abs(turn - drawn)) : 0.0;
          float mixed = vMove.x;
          float fresh = mixed >= 1.0 ? 1.0 : 1.0 - smoothstep(mixed * 1.08 - 0.08, mixed * 1.08, turn);
          head = max(head, mixed > 0.0 && mixed < 1.0 ? smoothstep(0.09, 0.0, abs(turn - mixed)) : 0.0);
          vec3 col = mix(vPrev, vColor, fresh);
          float fill = (1.0 - smoothstep(-px, px, d)) * (0.3 + 0.2 * smoothstep(-0.55, 0.0, d) + 0.22 * pulse) * smoothstep(0.35, 1.0, drawn);
          float line = (1.0 - smoothstep(0.022, 0.022 + px * 1.3, abs(d + 0.022))) * on;
          float halo = exp(-max(d, 0.0) * 9.0) * step(0.0, d) * (0.34 + 0.4 * pulse + 0.5 * head) * on;
          float a = max(max(fill, line * 0.96), halo);
          col = mix(col, vec3(1.0), head * line * 0.6);
          // Alert: two rings travel outwards.
          float rip = vMove.y;
          if (rip < 1.0) {
            for (int i = 0; i < 2; i++) {
              float t = clamp(rip * 1.5 - float(i) * 0.5, 0.0, 1.0);
              float w = 0.025 + 0.05 * t;
              float ring = smoothstep(w + px, w * 0.3, abs(d - t * 0.52)) * step(0.001, t) * (1.0 - t) * (1.0 - t) * 0.95;
              a = max(a, ring * step(0.5, drawn));
            }
          }
          float out1 = 1.0 - smoothstep(0.03, 0.03 + px * 1.3, abs(d - 0.085));
          float ring = out1 * max(sel, hov * 0.55);
          col = mix(col, vec3(1.0), ring);
          a = max(a, ring);
          if (a < 0.004) discard;
          gl_FragColor = vec4(col, a);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(g, this.mat, n);
    TABLES.forEach((t, i) => this.mesh.setMatrixAt(i, new THREE.Matrix4().makeRotationY(t.rotation).setPosition(t.x, 0.016, t.z)));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** `show` is how much of each ring is drawn, 0 to 1. */
  update(state: SimState, dt: number, time: number, o: { show: (table: number) => number; selected: string | null; hover: string | null; calm: boolean }) {
    TABLES.forEach((def, i) => {
      const t = state.tables.find((x) => x.id === def.id);
      if (!t) return;
      const kind = t.status === 'served' ? 'waiting' : t.status;
      const alert = overdue(t) || (t.status === 'dirty' && t.timer >= DIRTY_ALERT_SECONDS);
      const m = (this.seen[i] ??= { status: '', mix: 1, alert, ripple: 1 });
      if (m.status !== kind) {
        const first = m.status === '';
        if (!first) this.a.aPrev.setXYZ(i, this.a.aColor.getX(i), this.a.aColor.getY(i), this.a.aColor.getZ(i));
        this.c.set(stateColor(t.status));
        this.a.aColor.setXYZ(i, this.c.r, this.c.g, this.c.b);
        if (first) this.a.aPrev.setXYZ(i, this.c.r, this.c.g, this.c.b);
        m.status = kind;
        m.mix = first || o.calm ? 1 : 0;
      }
      if (alert && !m.alert && !o.calm) m.ripple = 0;
      m.alert = alert;
      m.mix = Math.min(1, m.mix + dt / 0.55);
      m.ripple = Math.min(1, m.ripple + dt / 1.7);
      const pulse = overdue(t) ? (o.calm ? 0.7 : 0.5 + 0.5 * Math.sin(time * 4.2)) : 0;
      this.a.aFlags.setXYZW(i, o.show(i), pulse, o.selected === def.id ? 1 : 0, o.hover === def.id ? 1 : 0);
      this.a.aMove.setXYZ(i, m.mix, m.ripple, 0);
    });
    for (const k of Object.values(this.a)) k.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.mesh.dispose();
  }
}

/** The part of the floor a camera can see, clipped to the room. */
export function floorFootprint(cam: CameraDef, aspect = 1.6, reach = 8.2): THREE.Vector3[] {
  const c = new THREE.PerspectiveCamera(cam.fov, aspect, 0.1, 60);
  c.position.set(...cam.position);
  c.lookAt(...cam.target);
  c.updateMatrixWorld();
  c.updateProjectionMatrix();
  const w = ROOM.width / 2 - 0.03, d = ROOM.depth / 2 - 0.03, y = 0.03;
  const planes = [
    ...new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse)).planes,
    new THREE.Plane(new THREE.Vector3(1, 0, 0), w), new THREE.Plane(new THREE.Vector3(-1, 0, 0), w),
    new THREE.Plane(new THREE.Vector3(0, 0, 1), d), new THREE.Plane(new THREE.Vector3(0, 0, -1), d),
  ];
  // Start from a disc: beyond this distance people are too small to follow.
  let poly = Array.from({ length: 72 }, (_, i) => {
    const a = (i / 72) * Math.PI * 2;
    return new THREE.Vector3(cam.position[0] + Math.sin(a) * reach, y, cam.position[2] + Math.cos(a) * reach);
  });
  for (const pl of planes) {
    const next: THREE.Vector3[] = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]!;
      const da = pl.distanceToPoint(a), db = pl.distanceToPoint(b);
      if (da >= 0) next.push(a);
      if (da * db < 0) next.push(a.clone().lerp(b, da / (da - db)));
    });
    poly = next;
  }
  return poly;
}

/** Faint wedge and outline for each camera's view. */
export function buildFieldsOfView() {
  const root = new THREE.Group();
  const floorMat = new THREE.MeshBasicMaterial({ color: '#bcd0ff', transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false });
  const sideMat = new THREE.MeshBasicMaterial({ color: '#cfdcff', transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false });
  const lineMat = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, toneMapped: false });
  const geos: THREE.BufferGeometry[] = [];
  for (const cam of CAMERAS) {
    const poly = floorFootprint(cam);
    if (poly.length < 3) continue;
    const apex = new THREE.Vector3(...cam.position);
    const fill: THREE.Vector3[] = [];
    const sides: THREE.Vector3[] = [];
    const lines: THREE.Vector3[] = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]!;
      if (i > 0 && i < poly.length - 1) fill.push(poly[0]!, a, b);
      sides.push(apex, a, b);
      lines.push(a, b);
    });
    // The two outer edges of the view, from the lens to the floor.
    const ahead = Math.atan2(cam.target[0] - apex.x, cam.target[2] - apex.z);
    const turn = (p: THREE.Vector3) => { const q = Math.atan2(p.x - apex.x, p.z - apex.z) - ahead; return Math.atan2(Math.sin(q), Math.cos(q)); };
    const byTurn = [...poly].sort((p, q) => turn(p) - turn(q));
    lines.push(apex, byTurn[0]!, apex, byTurn[byTurn.length - 1]!);
    const f = new THREE.BufferGeometry().setFromPoints(fill);
    const s = new THREE.BufferGeometry().setFromPoints(sides);
    const l = new THREE.BufferGeometry().setFromPoints(lines);
    geos.push(f, s, l);
    const fm = new THREE.Mesh(f, floorMat), sm = new THREE.Mesh(s, sideMat), lm = new THREE.LineSegments(l, lineMat);
    fm.renderOrder = 1; sm.renderOrder = 4; lm.renderOrder = 5;
    root.add(fm, sm, lm);
  }
  return { root, dispose: () => { geos.forEach((g) => g.dispose()); floorMat.dispose(); sideMat.dispose(); lineMat.dispose(); } };
}
