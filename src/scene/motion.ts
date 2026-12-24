import * as THREE from 'three';
import { DOOR, TABLES } from '../sim/layout';

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const span = (x: number, from: number, length: number) => clamp01((x - from) / length);
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
export const outQuart = (t: number) => 1 - (1 - t) ** 4;

/** 0 at the door, 1 at the far corner. The opening and the ring wave both run in this order. */
export const FAR = Math.max(...TABLES.map((t) => Math.hypot(t.x - DOOR.x, t.z - DOOR.z)));
export const fromDoor = (x: number, z: number) => clamp01(Math.hypot(x - DOOR.x, z - DOOR.z) / FAR);
export const tableOrder = TABLES.map((t) => fromDoor(t.x, t.z));

/** When things happen in the opening, in seconds after the first good frame. */
export const INTRO = {
  leftWall: 0.3, backWall: 0.42, lowWall: 0.24,
  furniture: 0.72, wave: 0.85, drop: 0.52,
  lamps: 1.35, lampsOn: 1.85, lampStep: 0.2,
  people: 1.95, rings: 2.35, labels: 2.6, end: 3.5,
} as const;
export const DONE = 1000;

export const landAt = (x: number, z: number) => INTRO.furniture + fromDoor(x, z) * INTRO.wave;

/** Falls, lands with weight, lifts a finger's width once and rests. Same curve as in the shader. */
export function drop(time: number, delay: number, out: { y: number; s: number }) {
  const t = span(time, delay, INTRO.drop);
  const p = Math.min(1, t / 0.74), q = clamp01((t - 0.74) / 0.26);
  out.y = 1.7 * (1 - p * p) + 0.11 * q * (1 - q);
  out.s = smooth(clamp01(t / 0.4));
  return out;
}

/** Uniforms shared by every material in one scene. */
export function motionUniforms() {
  return {
    uBuild: { value: DONE },
    uLampRows: { value: new THREE.Vector3(1, 1, 1) },
    /** Seconds since the first table landed; contact shadows follow the wave. */
    uContact: { value: DONE },
    uDissolve: { value: 0 },
  };
}
export type MotionUniforms = ReturnType<typeof motionUniforms>;

/** Vertex code that builds the room: aBuild is kind, delay, pivot x, pivot z. */
export function patchBuild(s: { uniforms: Record<string, { value: unknown }>; vertexShader: string }, u: MotionUniforms) {
  s.uniforms.uBuild = u.uBuild;
  s.vertexShader = s.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 aBuild;\nuniform float uBuild;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      if (aBuild.x > 0.5 && uBuild < 900.0) {
        float bk = aBuild.x;
        if (bk < 1.5) {
          float bt = clamp((uBuild - aBuild.y) / ${INTRO.drop.toFixed(3)}, 0.0, 1.0);
          float bp = min(1.0, bt / 0.74), bq = clamp((bt - 0.74) / 0.26, 0.0, 1.0);
          float bs = smoothstep(0.0, 0.4, bt);
          transformed.xz = aBuild.zw + (transformed.xz - aBuild.zw) * bs;
          transformed.y = transformed.y * bs + 1.7 * (1.0 - bp * bp) + 0.11 * bq * (1.0 - bq);
        } else if (bk < 2.5) {
          float bt = clamp((uBuild - aBuild.y) / 0.85, 0.0, 1.0);
          transformed.y *= 1.0 - pow(1.0 - bt, 4.0);
          if (bt <= 0.0) transformed = vec3(0.0, -0.3, 0.0);
        } else {
          float bt = clamp((uBuild - aBuild.y) / 0.7, 0.0, 1.0);
          float be = 1.0 - pow(1.0 - bt, 4.0);
          transformed.xz = aBuild.zw + (transformed.xz - aBuild.zw) * smoothstep(0.0, 0.5, bt);
          transformed.y += (1.0 - be) * 1.5;
          if (bt <= 0.0) transformed = vec3(0.0, -0.3, 0.0);
        }
      }`);
}
