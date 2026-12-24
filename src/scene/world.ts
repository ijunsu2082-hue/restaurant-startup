import * as THREE from 'three';
import { CAMERAS, ROOM, SEATS, TABLES } from '../sim/layout';
import type { SimState } from '../sim/types';
import { buildDepthMaterial, disposeMaterials, makeMaterials, type Mats } from './materials';
import { clamp01, DONE, drop, fromDoor, INTRO, landAt, motionUniforms, outQuart, smooth, span, tableOrder } from './motion';
import { kitGroup } from './kit';
import { C } from './palette';
import { buildParts, People } from './people';
import { buildCameraBody, buildChair, buildCushion, buildCutaway, buildEnclosure, buildLamps, buildShell, SCONCES } from './room';
import { buildItems, Settings } from './settings';
import { buildFieldsOfView, Pads } from './status';
import { blobTexture, floorTexture, menuTexture, printTexture, roomLightTexture, streetTexture, tileTexture, woodTexture } from './textures';
import type { SceneView } from './types';
import { inSlices, type Work } from './work';

function* buildAssets() {
  const wood = woodTexture();
  yield;
  const tile = tileTexture();
  tile.repeat.set(1 / 0.6, 1 / 0.4);
  yield;
  const floor = floorTexture();
  yield;
  const menu = menuTexture();
  const prints = [0, 1, 2].map(printTexture);
  yield;
  const street = streetTexture();
  yield;
  const blob = blobTexture(1.5), glow = blobTexture(2.2);
  const room = yield* roomLightTexture();
  const shell = yield* buildShell();
  const cutaway = yield* buildCutaway();
  const enclosure = yield* buildEnclosure();
  const lamps = yield* buildLamps();
  const camera = yield* buildCameraBody();
  const chair = buildChair(), cushion = buildCushion();
  yield;
  const parts = yield* buildParts();
  const items = yield* buildItems();
  return { shell, cutaway, enclosure, lamps, chair, cushion, camera, parts, items, tex: { wood, tile, floor, room, menu, prints, street, blob, glow } };
}
export type Assets = ReturnType<typeof buildAssets> extends Work<infer T> ? T : never;

/**
 * Geometry, textures and the light bake are built once and shared by every scene on the page. They are freed a few
 * seconds after the last scene has gone, so moving between pages does not build them again.
 */
let shared: Promise<Assets> | null = null;
let users = 0;
export function acquireAssets(): Promise<Assets> {
  users++;
  return (shared ??= inSlices(buildAssets()));
}
/** Sends the textures to the graphics card one by one. */
export async function uploadTextures(gl: THREE.WebGLRenderer, a: Assets, wait: () => Promise<void>, alive: () => boolean) {
  for (const t of Object.values(a.tex).flat()) {
    gl.initTexture(t);
    await wait();
    if (!alive()) return;
  }
}
export function releaseAssets() {
  users--;
  setTimeout(() => {
    if (users > 0 || !shared) return;
    void shared.then(release);
    shared = null;
  }, 5000);
}

function release(value: unknown): void {
  if (value instanceof THREE.BufferGeometry || value instanceof THREE.Texture) value.dispose();
  else if (value && typeof value === 'object') Object.values(value).forEach(release);
}

/** Waits, without holding the page up, until every shader asked for so far is ready to use. */
export async function programsReady(gl: THREE.WebGLRenderer) {
  const start = performance.now();
  const busy = () => (gl.info.programs as Array<{ isReady(): boolean }> | null)?.some((p) => !p.isReady());
  while (busy() && performance.now() - start < 8000) await new Promise((done) => setTimeout(done, 10));
}

/** Soft light panels for reflections. Built from plain boxes, nothing is downloaded. */
export async function makeEnvironment(gl: THREE.WebGLRenderer) {
  const s = new THREE.Scene();
  const geo = new THREE.BoxGeometry();
  const mats: THREE.Material[] = [];
  const panel = (color: string, power: number, pos: [number, number, number], size: [number, number, number]) => {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide });
    mats.push(m);
    const b = new THREE.Mesh(geo, m);
    b.position.set(...pos);
    b.scale.set(...size);
    s.add(b);
  };
  panel('#5d6c96', 0.55, [0, 0, 0], [30, 16, 30]);
  panel('#fff0d8', 6, [0, 7.5, 0], [12, 0.2, 9]);
  panel('#ffd9a8', 5, [13, 3, 4], [0.2, 5, 9]);
  panel('#bcd0ff', 2.2, [-13, 3, 5], [0.2, 6, 10]);
  panel('#ffe3bd', 2.5, [3, 2, 13], [12, 4, 0.2]);
  panel('#8a7a66', 0.6, [0, -7.5, 0], [28, 0.2, 28]);
  const pm = new THREE.PMREMGenerator(gl);
  // A rehearsal that only prepares the shaders. Then the real thing, once they are ready.
  const render = gl.render;
  gl.render = (what, cam) => { gl.compile(what, cam); };
  try { pm.fromScene(s, 0.035).dispose(); } finally { gl.render = render; }
  await programsReady(gl);
  const rt = pm.fromScene(s, 0.035);
  pm.dispose();
  geo.dispose();
  mats.forEach((m) => m.dispose());
  return rt;
}

export interface WorldOptions {
  view: SceneView;
  showStatus: boolean;
  showCameras: boolean;
  selected: string | null;
  hover: string | null;
}

/** Meshes with the same key use the same shaders. */
export const shaderKey = (m: THREE.Mesh) => {
  const inst = m as THREE.InstancedMesh;
  return `${(m.material as THREE.Material).uuid}${!!inst.isInstancedMesh}${!!inst.instanceColor}${m.receiveShadow}${m.castShadow}`;
};

export class World {
  readonly root = new THREE.Group();
  readonly people: People;
  private mats: Mats;
  private wallMats: Mats;
  /** The same looks for instanced meshes: sharing one material would make three look up its shader at every switch. */
  private manyMats: Mats;
  /** Shadow shaders: single meshes, instanced ones, instanced ones with a colour each; then the same three for textured things. */
  private shade = [0, 1, 2, 3, 4, 5].map(() => new THREE.MeshDepthMaterial({ side: THREE.BackSide }));
  private motion = motionUniforms();
  private depth = buildDepthMaterial(this.motion);
  private seats: THREE.InstancedMesh[] = [];
  private pictures: Array<{ mesh: THREE.Object3D; y: number; delay: number }> = [];
  private fading: THREE.Material[] = [];
  private glowMat!: THREE.MeshBasicMaterial;
  private fill!: THREE.DirectionalLight;
  private build = DONE;
  private pads = new Pads();
  private settings: Settings;
  private fov: ReturnType<typeof buildFieldsOfView>;
  private cutaway = new THREE.Group();
  private enclosure = new THREE.Group();
  private lamps: THREE.Group;
  private bodies: THREE.Group[] = [];
  private env: THREE.WebGLRenderTarget;
  private own: Array<{ dispose(): void }> = [];
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;

  /** Takes over `env`; the assets stay with the cache. */
  constructor(private scene: THREE.Scene, high: boolean, a: Assets, env: THREE.WebGLRenderTarget) {
    this.mats = makeMaterials(a.tex.room, a.tex.wood, a.tex.tile, a.tex.floor, this.motion);
    this.wallMats = makeMaterials(a.tex.room, a.tex.wood, a.tex.tile, a.tex.floor, this.motion, true);
    this.manyMats = makeMaterials(a.tex.room, a.tex.wood, a.tex.tile, a.tex.floor, this.motion);
    this.env = env;
    scene.environment = this.env.texture;
    scene.environmentIntensity = 0.11;
    // Brass and glass live on reflections, so they get the panels at full strength.
    for (const m of [this.mats, this.wallMats, this.manyMats].flatMap((x) => [x.metal, x.glass, x.pane])) { m.envMap = this.env.texture; m.envMapIntensity = 0.55; }

    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = this.root) => {
      const x = new THREE.Mesh(g, m);
      this.own.push(g, m);
      parent.add(x);
      return x;
    };

    // Floor, with tiles at 0.6 m.
    const fg = new THREE.PlaneGeometry(ROOM.width + 0.4, ROOM.depth + 0.4);
    const uv = fg.attributes.uv!;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * (ROOM.width + 0.4)) / 2.4, (uv.getY(i) * (ROOM.depth + 0.4)) / 2.4);
    fg.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(fg, this.mats.floor);
    floor.receiveShadow = true;
    this.own.push(fg);
    this.root.add(floor);

    this.root.add(kitGroup(a.shell, this.mats));
    this.lamps = kitGroup(a.lamps, this.mats, { cast: false });
    this.root.add(this.lamps);

    const chairs = new THREE.InstancedMesh(a.chair, this.manyMats.wood, SEATS.length);
    const m4 = new THREE.Matrix4();
    SEATS.forEach((s, i) => chairs.setMatrixAt(i, m4.makeRotationY(s.heading).setPosition(s.x, 0, s.z)));
    chairs.castShadow = chairs.receiveShadow = true;
    chairs.frustumCulled = false;
    this.own.push(chairs);
    this.root.add(chairs);
    this.seats.push(chairs);
    const cushions = new THREE.InstancedMesh(a.cushion, this.manyMats.matte, SEATS.length);
    cushions.instanceMatrix.copy(chairs.instanceMatrix);
    cushions.receiveShadow = true;
    cushions.frustumCulled = false;
    this.own.push(cushions);
    this.root.add(cushions);
    this.seats.push(cushions);

    // Pictures and the menu board.
    const picture = (t: THREE.Texture, w: number, h: number, x: number, y: number, z: number, ry: number, parent: THREE.Object3D = this.root) => {
      const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 });
      if (parent === this.enclosure) { m.transparent = true; this.fading.push(m); }
      const p = mesh(new THREE.PlaneGeometry(w, h), m, parent);
      p.position.set(x, y, z);
      p.rotation.y = ry;
      if (parent === this.root) this.pictures.push({ mesh: p, y, delay: ry === 0 ? INTRO.backWall : INTRO.leftWall });
    };
    picture(a.tex.menu, 2.44, 1.5, 6.75, 2.05, -5.945, 0);
    [0.95, 2.2, 3.45].forEach((z, i) => picture(a.tex.prints[i]!, 0.64, 0.86, -8.95, 1.95, z, Math.PI / 2));

    // Glow on the walls from the wall lamps, the bar shelf and the pass.
    const glowMat = new THREE.MeshBasicMaterial({ map: a.tex.glow, color: '#ff9a4a', transparent: true, opacity: GLOW, depthWrite: false, blending: THREE.AdditiveBlending });
    this.own.push(glowMat);
    this.glowMat = glowMat;
    const glow = (w: number, h: number, x: number, y: number, z: number, ry: number) => {
      const g = new THREE.PlaneGeometry(w, h);
      this.own.push(g);
      const p = new THREE.Mesh(g, glowMat);
      p.position.set(x, y, z);
      p.rotation.y = ry;
      p.renderOrder = 1;
      this.root.add(p);
    };
    for (const [, y, z] of SCONCES) glow(2.6, 3.0, -8.985, y - 0.1, z, Math.PI / 2);
    glow(4.6, 2.4, -6.6, 2.3, -5.93, 0);

    // Soft shadow that grounds the whole model on the page behind it.
    const ground = document.createElement('canvas');
    ground.width = 256; ground.height = 192;
    const gc = ground.getContext('2d')!;
    gc.filter = 'blur(15px)';
    gc.fillStyle = '#050c22';
    gc.fillRect(42, 40, 172, 112);
    const gt = new THREE.CanvasTexture(ground);
    gt.colorSpace = THREE.SRGBColorSpace;
    this.own.push(gt);
    const under = mesh(new THREE.PlaneGeometry(26, 20), new THREE.MeshBasicMaterial({ map: gt, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }), this.cutaway);
    under.rotation.x = -Math.PI / 2;
    under.position.set(-0.2, -0.55, 0.9);
    under.renderOrder = -1;

    this.cutaway.add(kitGroup(a.cutaway, this.mats));
    this.enclosure.add(kitGroup(a.enclosure, this.wallMats, { cast: false }));
    const street = mesh(new THREE.PlaneGeometry(46, 13), new THREE.MeshBasicMaterial({ map: a.tex.street }), this.enclosure);
    street.material.transparent = true;
    street.renderOrder = -1;
    this.fading.push(street.material);
    street.position.set(-1, 5.0, 17);
    street.rotation.y = Math.PI;
    [-3.4, 0.5, 3.6].forEach((z, i) => picture(a.tex.prints[(i + 1) % 3]!, 0.86, 1.18, 8.95, 2.0, z, -Math.PI / 2, this.enclosure));
    this.root.add(this.cutaway, this.enclosure);

    // The security cameras.
    for (const def of CAMERAS) {
      const g = kitGroup(a.camera, this.mats, { cast: false });
      g.position.set(...def.position);
      g.up.set(0, 1, 0);
      const look = new THREE.Matrix4().lookAt(new THREE.Vector3(...def.position), new THREE.Vector3(...def.target), g.up);
      g.quaternion.setFromRotationMatrix(look);
      g.scale.setScalar(1.35);
      this.bodies.push(g);
      this.root.add(g);
    }
    this.fov = buildFieldsOfView();
    this.root.add(this.fov.root);

    const blobMat = new THREE.MeshBasicMaterial({ map: a.tex.blob, color: '#1a2036', transparent: true, opacity: 0.5, depthWrite: false });
    const blobGeo = new THREE.PlaneGeometry(1, 1);
    blobGeo.rotateX(-Math.PI / 2);
    this.own.push(blobMat, blobGeo);
    this.people = new People(a.parts, this.manyMats.people, blobMat, blobGeo);
    this.settings = new Settings(a.items, this.manyMats);
    this.root.add(this.people.root, this.settings.root, this.pads.mesh);

    this.sun = new THREE.DirectionalLight('#ffd6a6', SUN);
    this.sun.position.set(14, 13, 4);
    this.sun.castShadow = true;
    const sh = this.sun.shadow;
    sh.mapSize.setScalar(high ? 2048 : 1024);
    Object.assign(sh.camera, { left: -10.5, right: 10.5, top: 9.5, bottom: -9.5, near: 4, far: 36 });
    sh.radius = high ? 2.2 : 1.6;
    sh.bias = -0.0004;
    sh.normalBias = 0.025;
    sh.intensity = 1;
    this.hemi = new THREE.HemisphereLight('#a9c0ff', '#a58c72', HEMI);
    // Cool fill from the front, so the painted back wall keeps its blue.
    const fill = new THREE.DirectionalLight('#c4d4ff', FILL);
    fill.position.set(-3, 2.6, 14);
    this.root.add(this.sun, this.sun.target, this.hemi, fill);
    this.fill = fill;
    // The room fills the picture in every view, so testing its parts costs more than it saves.
    this.root.traverse((o) => { o.frustumCulled = false; });
    for (const m of this.meshes()) if (m.castShadow) m.customDepthMaterial = this.shadeFor(m);
  }

  /**
   * Shows the graphics card everything once, a piece at a time and out of sight, so that no first look at a wall,
   * a shadow or the security picture holds the page up. `draw` renders the scene the way it will be used.
   */
  async warm(draw: () => void, wait: () => Promise<void>, alive: () => boolean) {
    const items = this.meshes();
    const layers = items.map((o) => o.layers.mask);
    const sets = new Map<string, number[]>();
    items.forEach((o, i) => { const k = shaderKey(o); sets.set(k, [...(sets.get(k) ?? []), i]); });
    const hidden: THREE.Object3D[] = [];
    this.root.traverse((o) => { if (!o.visible && !(o as THREE.Light).isLight) { hidden.push(o); o.visible = true; } });
    items.forEach((o) => o.layers.disableAll());
    for (const set of sets.values()) {
      for (const i of set) items[i]!.layers.mask = layers[i]!;
      draw();
      for (const i of set) items[i]!.layers.disableAll();
      await wait();
      if (!alive()) return;
    }
    items.forEach((o, i) => { o.layers.mask = layers[i]!; });
    hidden.forEach((o) => { o.visible = false; });
  }

  private shadeFor(m: THREE.Mesh) {
    const inst = m as THREE.InstancedMesh;
    const textured = (m.material as THREE.MeshStandardMaterial).map ? 3 : 0;
    return this.shade[textured + (!inst.isInstancedMesh ? 0 : inst.instanceColor ? 2 : 1)]!;
  }

  /** Prepares the shadow shaders. They belong to the shadow map, so they are compiled with an ordinary target set. */
  compileShadows(gl: THREE.WebGLRenderer, camera: THREE.Camera, opening: boolean) {
    const target = new THREE.WebGLRenderTarget(1, 1);
    const geo = new THREE.BoxGeometry();
    const group = new THREE.Group();
    this.depth.side = THREE.BackSide;
    if (opening) group.add(new THREE.Mesh(geo, this.depth));
    this.shade.forEach((m, n) => {
      const i = n % 3;
      if (n >= 3) m.map = this.mats.wood.map;
      if (i === 0) { group.add(new THREE.Mesh(geo, m)); return; }
      const x = new THREE.InstancedMesh(geo, m, 1);
      if (i === 2) x.setColorAt(0, new THREE.Color());
      group.add(x);
    });
    const was = gl.getRenderTarget();
    gl.setRenderTarget(target);
    gl.compile(group, camera, this.scene);
    gl.setRenderTarget(was);
    target.dispose();
    geo.dispose();
  }

  /** Everything that can be drawn, shown or not. */
  meshes() {
    const out: THREE.Mesh[] = [];
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh); });
    return out;
  }

  /**
   * Puts the room at a moment of the opening. DONE leaves everything exactly where the plain scene has it.
   */
  private assemble(t: number) {
    const playing = t < DONE;
    if (!playing && this.build === DONE) return;
    const was = this.build;
    this.build = t;
    this.motion.uBuild.value = t;
    if (playing !== was < DONE) {
      // Shadows only need the moving version while things move.
      this.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.castShadow || (m as THREE.InstancedMesh).isInstancedMesh) return;
        m.customDepthMaterial = playing ? this.depth : this.shadeFor(m);
      });
    }
    const settle = outQuart(span(t, 0, 0.9));
    this.root.position.y = playing ? -1.5 * (1 - settle) : 0;

    const on = [0, 1, 2].map((i) => {
      const p = span(t, INTRO.lampsOn + i * INTRO.lampStep, 0.42);
      // Warms up past full, then eases back.
      return p <= 0 ? 0 : outQuart(p) + 0.45 * Math.sin(Math.PI * p) * (1 - p);
    });
    this.motion.uLampRows.value.set(on[0]!, on[1]!, on[2]!);
    const day = smooth(span(t, INTRO.lampsOn, 0.8));
    this.sun.intensity = SUN * (0.4 + 0.6 * day);
    this.hemi.intensity = HEMI * (0.8 + 0.2 * day);
    this.fill.intensity = FILL * (0.7 + 0.3 * day);
    this.glowMat.opacity = GLOW * day;
    this.motion.uContact.value = playing ? t - INTRO.furniture - INTRO.drop * 0.45 : DONE;

    const m4 = new THREE.Matrix4(), d = { y: 0, s: 1 };
    for (const mesh of this.seats) {
      SEATS.forEach((s, i) => {
        drop(t, landAt(s.x, s.z) + 0.06, d);
        m4.makeRotationY(s.heading).scale(SCALE.setScalar(playing ? Math.max(0.0001, d.s) : 1)).setPosition(s.x, playing ? d.y : 0, s.z);
        mesh.setMatrixAt(i, m4);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (const p of this.pictures) {
      const e = playing ? Math.max(0.0001, outQuart(span(t, p.delay, 0.85))) : 1;
      p.mesh.scale.y = e;
      p.mesh.position.y = p.y * e;
    }
    this.bodies.forEach((b, i) => b.scale.setScalar(1.35 * Math.max(0.0001, playing ? outQuart(span(t, 1.2 + i * 0.12, 0.4)) : 1)));
    this.people.reveal = playing ? (x, z) => outQuart(span(t, INTRO.people + fromDoor(x, z) * 0.35, 0.4)) : null;
    this.settings.reveal = playing ? (i) => outQuart(span(t, landAt(TABLES[i]!.x, TABLES[i]!.z) + INTRO.drop * 0.85, 0.35)) : null;
  }

  /** `intro` is seconds since the opening began, or DONE. `lift` is the story's camera move, or null. */
  update(state: SimState, dt: number, time: number, o: WorldOptions & { plan: number; calm: boolean; intro: number; lift: number | null; eye: THREE.Vector3 }) {
    const story = o.lift !== null;
    const lift = o.lift ?? 0;
    const cam = !story && o.view !== 'overview' && o.view !== 'plan';
    this.assemble(o.intro);
    const gone = story ? span(lift, 0.02, 0.17) : 0;
    this.motion.uDissolve.value = gone;
    this.enclosure.visible = cam || (story && gone < 1);
    this.cutaway.visible = story ? lift > 0 : !cam;
    for (const m of this.fading) m.opacity = 1 - clamp01(gone * 1.5);
    this.lamps.visible = o.plan < 0.98;
    // Out of the way before the camera looks straight down.
    this.lamps.position.y = o.plan * 6;
    this.fov.root.visible = o.showCameras && !cam && !story;
    this.bodies.forEach((b, i) => {
      const own = CAMERAS[i]!;
      b.visible = story ? i !== 1 || o.eye.distanceTo(b.position) > 2.2 : own.id !== o.view;
    });
    this.people.update(state, dt, o.calm);
    this.settings.update(state, dt, o.calm);
    this.pads.update(state, dt, time, {
      selected: o.selected, hover: o.hover, calm: o.calm,
      show: (i) => {
        if (story) return span(lift, 0.6 + 0.16 * tableOrder[i]!, 0.18);
        if (!o.showStatus) return 0;
        return o.intro >= DONE ? 1 : smooth(span(o.intro, INTRO.rings + 0.55 * tableOrder[i]!, 0.5));
      },
    });
  }

  /** How far each label has popped in. */
  labelIn(intro: number, lift: number | null, i: number) {
    if (lift !== null) return span(lift, 0.8 + 0.12 * tableOrder[i]!, 0.08);
    return intro >= DONE ? 1 : span(intro, INTRO.labels + 0.6 * tableOrder[i]!, 0.26);
  }

  dispose() {
    this.people.dispose();
    this.settings.dispose();
    this.pads.dispose();
    this.fov.dispose();
    this.sun.dispose();
    this.hemi.dispose();
    this.own.forEach((x) => x.dispose());
    disposeMaterials(this.mats);
    disposeMaterials(this.wallMats);
    disposeMaterials(this.manyMats);
    this.shade.forEach((m) => m.dispose());
    this.depth.dispose();
    this.scene.environment = null;
    this.env.dispose();
    this.root.clear();
  }
}

export const BACK = new THREE.Color(C.blueNight);
const SCALE = new THREE.Vector3();
const SUN = 2.6, HEMI = 0.3, FILL = 0.6, GLOW = 0.4;
