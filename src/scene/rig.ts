import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CAMERAS, ROOM } from '../sim/layout';
import { outQuart, smooth, smoother, span } from './motion';
import type { SceneView } from './types';

const HW = ROOM.width / 2 + 0.2, HD = ROOM.depth / 2 + 0.2;
/** Outline of the model. The camera is placed so that all of these are in the picture. */
const HULL = [
  [-HW, -0.35, -HD], [HW, -0.35, -HD], [HW, -0.35, HD], [-HW, 3.45, -HD], [HW, 3.45, -HD], [-HW, 3.45, HD],
  [HW, 0.5, HD], [-HW, -0.25, 9.6], [-4.2, -0.25, 9.6], [HW, 3.3, HD], [-3.2, 2.5, -7.5], [3.2, 2.5, -7.5],
].map(([x, y, z]) => new THREE.Vector3(x, y, z));

interface Angle { az: number; el: number; fov: number }

const deg = THREE.MathUtils.degToRad;
const lerp = THREE.MathUtils.lerp;

/** Portrait screens look along the room's long side, so the tables fill the height. */
const homeAngle = (aspect: number): Angle => {
  const t = THREE.MathUtils.smoothstep(aspect, 0.65, 1.25);
  return { az: deg(lerp(70, 31, t)), el: deg(lerp(55, 41, t)), fov: lerp(30, 26, t) };
};
const planAngle = (aspect: number): Angle => ({ az: aspect < 0.95 ? Math.PI / 2 : 0, el: Math.PI / 2, fov: 18 });

const right = new THREE.Vector3(), up = new THREE.Vector3(), back = new THREE.Vector3(), basis = new THREE.Matrix4(), corner = new THREE.Vector3();

/** Camera pose that looks from the given angle and just contains the whole model. */
function fit(a: Angle, aspect: number, pos: THREE.Vector3, quat: THREE.Quaternion, margin = 0.955) {
  const ce = Math.cos(a.el), se = Math.sin(a.el), ca = Math.cos(a.az), sa = Math.sin(a.az);
  back.set(sa * ce, se, ca * ce);
  right.set(ca, 0, -sa);
  up.crossVectors(back, right);
  const tv = Math.tan(deg(a.fov) / 2) * margin, th = tv * aspect;
  let l = -Infinity, r = -Infinity, t = -Infinity, b = -Infinity;
  // Tall, narrow screens give up some of the pavement to show the tables larger.
  const far = lerp(7.2, 9.6, THREE.MathUtils.smoothstep(aspect, 0.65, 1.25));
  for (const h of HULL) {
    const p = h.z > 9 ? corner.set(h.x, h.y, far) : h;
    const x = p.dot(right), y = p.dot(up), d = -p.dot(back);
    r = Math.max(r, x - d * th); l = Math.max(l, -x - d * th);
    t = Math.max(t, y - d * tv); b = Math.max(b, -y - d * tv);
  }
  const depth = Math.min(-(l + r) / (2 * th), -(t + b) / (2 * tv));
  pos.set(0, 0, 0).addScaledVector(right, (r - l) / 2).addScaledVector(up, (t - b) / 2).addScaledVector(back, -depth);
  quat.setFromRotationMatrix(basis.makeBasis(right, up, back));
}

const vFrom = new THREE.Vector3(), vTo = new THREE.Vector3(), pEnd = new THREE.Vector3(), qEnd = new THREE.Quaternion();

/**
 * The story's camera move, 0 (camera 2) to 1 (floor plan). It works in orbit terms: where it looks, from which
 * bearing, how high, and how much of the room fits the picture. The horizon is built from the bearing, so the
 * picture never rolls, not even straight above the room.
 */
export function storyPose(m: number, aspect: number, cam: THREE.PerspectiveCamera) {
  const def = CAMERAS[1]!;
  vFrom.set(...def.target);
  back.set(...def.position).sub(vFrom);
  const d0 = back.length();
  const az0 = Math.atan2(back.x, back.z), el0 = Math.asin(back.y / d0);
  const end = planAngle(aspect);
  fit(end, aspect, pEnd, qEnd);
  const floor = 0.2;
  vTo.set(pEnd.x, floor, pEnd.z);
  const size0 = d0 * Math.tan(deg(def.fov) / 2);
  const size1 = (pEnd.y - floor) * Math.tan(deg(end.fov) / 2);

  const k = smoother(span(m, 0.03, 0.97));
  const el = lerp(el0, end.el, smooth(span(m, 0.03, 0.9)));
  const az = lerp(az0, end.az, smooth(span(m, 0.12, 0.86)));
  const fov = lerp(def.fov, end.fov, smooth(span(m, 0.05, 0.93)));
  // Dip towards the tables on the way, then rise clear of the room.
  const size = Math.exp(lerp(Math.log(size0), Math.log(size1), k)) * (1 - 0.3 * Math.sin(Math.PI * span(m, 0.03, 0.97)) ** 2);
  const dist = size / Math.tan(deg(fov) / 2);
  const ce = Math.cos(el), se = Math.sin(el), ca = Math.cos(az), sa = Math.sin(az);
  back.set(sa * ce, se, ca * ce);
  right.set(ca, 0, -sa);
  up.crossVectors(back, right);
  cam.position.lerpVectors(vFrom, vTo, k).addScaledVector(back, dist);
  cam.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, back));
  return { el, fov, dist };
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class Rig {
  readonly camera: THREE.PerspectiveCamera;
  private controls: OrbitControls | null = null;
  private view: SceneView = 'overview';
  private aspect = 1;
  private from: Angle = homeAngle(1.6);
  private fromOffset = new THREE.Vector3();
  private t = 1;
  private moved = false;
  private interactive = false;
  private started = false;
  /** 0 in the overview, 1 in the floor plan. */
  plan = 0;

  private tmpP = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  private now: Angle = homeAngle(1.6);
  private home: Angle = homeAngle(1.6);

  constructor(camera: THREE.PerspectiveCamera, private dom: HTMLElement) {
    this.camera = camera;
  }

  get isCam() {
    return this.view !== 'overview' && this.view !== 'plan';
  }

  configure(view: SceneView, interactive: boolean) {
    const prev = this.view;
    const wasCam = this.isCam;
    this.view = view;
    this.interactive = interactive;
    if (interactive && !this.controls) {
      const c = new OrbitControls(this.camera, this.dom);
      c.enableDamping = true;
      c.dampingFactor = 0.07;
      c.rotateSpeed = 0.55;
      c.zoomSpeed = 0.7;
      c.panSpeed = 0.7;
      c.minPolarAngle = deg(8);
      c.maxPolarAngle = deg(76);
      c.minAzimuthAngle = deg(-14);
      c.maxAzimuthAngle = deg(104);
      c.addEventListener('start', () => { this.moved = true; });
      this.controls = c;
    } else if (!interactive && this.controls) {
      this.controls.dispose();
      this.controls = null;
      this.moved = false;
    }
    if (this.controls) this.controls.enabled = false;
    this.dom.style.touchAction = interactive && view === 'overview' ? 'none' : 'auto';
    if (view === prev && this.started) return;
    if (this.isCam || wasCam || !this.started) {
      this.t = 1;
      this.moved = false;
      this.fromOffset.set(0, 0, 0);
    } else {
      // Start from wherever the user left the camera.
      const d = this.tmpP.set(0, 0, 1).applyQuaternion(this.camera.quaternion);
      const el = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
      this.from = { az: prev === 'plan' ? this.now.az : Math.atan2(d.x, d.z), el, fov: this.camera.fov };
      const p = new THREE.Vector3();
      fit(this.from, this.aspect, p, this.tmpQ);
      this.fromOffset.copy(this.camera.position).sub(p);
      this.t = 0;
      this.moved = false;
    }
    this.started = true;
  }

  resize(aspect: number) {
    this.aspect = aspect;
  }

  /** Story move, 0 to 1, or null when the view decides. */
  story: number | null = null;
  /** Opening move, 0 to 1. */
  arrive = 1;

  update(dt: number, time: number, calm: boolean) {
    const cam = this.camera;
    if (cam.aspect !== this.aspect) { cam.aspect = this.aspect; cam.updateProjectionMatrix(); }
    if (this.story !== null) {
      if (this.controls) this.controls.enabled = false;
      const p = storyPose(this.story, this.aspect, cam);
      this.lens(p.fov, Math.max(0.12, Math.min(2, p.dist * 0.05 - 0.4)), 160);
      this.plan = THREE.MathUtils.smoothstep(p.el, deg(58), deg(82));
      this.started = false;
      cam.updateMatrixWorld();
      return;
    }
    if (this.isCam) {
      const def = CAMERAS.find((c) => c.id === this.view)!;
      cam.position.set(...def.position);
      cam.up.set(0, 1, 0);
      cam.lookAt(...def.target);
      this.lens(def.fov, 0.12, 60);
      this.plan = 0;
      cam.updateMatrixWorld();
      return;
    }
    const goal = this.view === 'plan' ? planAngle(this.aspect) : homeAngle(this.aspect);
    this.t = calm ? 1 : Math.min(1, this.t + dt / 1.4);
    const free = this.view === 'overview' && this.controls && this.t >= 1 && this.arrive >= 1;
    if (free && this.moved) {
      const c = this.controls!;
      c.enabled = true;
      c.update();
      c.target.set(THREE.MathUtils.clamp(c.target.x, -9, 9), THREE.MathUtils.clamp(c.target.y, 0, 1.4), THREE.MathUtils.clamp(c.target.z, -6, 7));
      cam.updateMatrixWorld();
      this.plan = 0;
      return;
    }
    const k = ease(this.t);
    const a = this.now;
    a.az = lerp(this.from.az, goal.az, k);
    a.el = lerp(this.from.el, goal.el, k);
    a.fov = lerp(this.from.fov, goal.fov, k);
    if (this.view === 'overview' && !this.interactive && !calm) a.az += Math.sin(time * 0.11) * deg(5) * k;
    this.plan = THREE.MathUtils.smoothstep(a.el, deg(58), deg(82));
    if (this.arrive < 1) {
      // Swing in from a little lower and further round.
      const r = 1 - outQuart(this.arrive);
      this.home.az = a.az + deg(17) * r;
      this.home.el = a.el - deg(9) * r;
      this.home.fov = a.fov;
      fit(this.home, this.aspect, cam.position, cam.quaternion, 0.955 - 0.1 * r);
    } else fit(a, this.aspect, cam.position, cam.quaternion);
    cam.position.addScaledVector(this.fromOffset, 1 - k);
    this.lens(a.fov, 2, 160);
    cam.updateMatrixWorld();
    if (free) {
      // Hand over to the orbit controls with the pivot on the floor in the middle of the picture.
      const c = this.controls!;
      const d = this.tmpP.set(0, 0, -1).applyQuaternion(cam.quaternion);
      const reach = (0.4 - cam.position.y) / d.y;
      c.target.copy(cam.position).addScaledVector(d, reach);
      c.minDistance = 6;
      c.maxDistance = reach * 1.12;
      c.enabled = true;
    }
  }

  private lens(fov: number, near: number, far: number) {
    const c = this.camera;
    if (c.fov === fov && c.near === near && c.far === far) return;
    c.fov = fov; c.near = near; c.far = far;
    c.updateProjectionMatrix();
  }

  dispose() {
    this.controls?.dispose();
    this.controls = null;
  }
}
