import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { TABLES } from '../sim/layout';
import { CctvPass, unbarrel } from './cctvPass';
import { clamp01, DONE, INTRO, smooth, span } from './motion';
import { Overlay } from './overlay';
import { Rig } from './rig';
import type { FloorSceneProps, SceneView } from './types';
import { breathe, settled } from './work';
import { acquireAssets, BACK, makeEnvironment, programsReady, releaseAssets, shaderKey, uploadTextures, World } from './world';

type Live = Required<Omit<FloorSceneProps, 'className' | 'onSelectTable' | 'selectedTableId' | 'story' | 'onReady'>> & {
  selectedTableId: string | null;
  onSelectTable?: (id: string | null) => void;
  onReady?: () => void;
  story?: { readonly current: number };
  calm: boolean;
};

const VIEW_NAME: Record<SceneView, string> = {
  overview: 'seen from above in 3D',
  plan: 'as a floor plan',
  'CAM 1': 'through camera 1 at the entrance',
  'CAM 2': 'through camera 2 on the main floor',
  'CAM 3': 'through camera 3 at the back tables',
};

let webgl: boolean | undefined;
/** Asked once per page: the test itself takes a moment. */
const hasWebGL = () => (webgl ??= probeWebGL());
function probeWebGL() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

const PICK = TABLES.map((t) => ({
  id: t.id,
  box: new THREE.Box3(
    new THREE.Vector3(t.x - t.w / 2 - (t.shape === 'long' ? 0.1 : 0.6), 0, t.z - t.d / 2 - (t.seats === 2 ? 0.1 : 0.6)),
    new THREE.Vector3(t.x + t.w / 2 + (t.shape === 'long' ? 0.1 : 0.6), 0.95, t.z + t.d / 2 + (t.seats === 2 ? 0.1 : 0.6)),
  ),
}));

/** Pixel density: sharp, but within a budget, so that a large scene and a small one can share the GPU. */
function densityFor(quality: 'high' | 'low', width: number, height: number, step = 0) {
  const cap = quality === 'low' ? 1.25 : 2;
  const budget = Math.sqrt((quality === 'low' ? 0.9e6 : 3.1e6) / Math.max(1, width * height));
  return Math.max(Math.min(1, cap), Math.round(Math.min(cap, window.devicePixelRatio || 1, budget) * 0.75 ** step * 20) / 20);
}

/** Compiles everything in the scene in the background, a few objects at a time. */
async function compileAll(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, world: World, alive: () => boolean) {
  const seen = new Set<string>();
  let from = performance.now();
  for (const m of world.meshes()) {
    const key = shaderKey(m);
    if (seen.has(key)) continue;
    seen.add(key);
    gl.compile(m, camera, scene);
    if (performance.now() - from < 6) continue;
    await breathe();
    if (!alive()) return;
    from = performance.now();
  }
}

function Stage({ live, overlay, onReady, onDensity }: { live: React.RefObject<Live>; overlay: React.RefObject<HTMLCanvasElement | null>; onReady: () => void; onDensity: (dpr: number) => void }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  type Parts = { world: World; rig: Rig; over: Overlay; pass: CctvPass; hover: string | null };
  /** Set once everything is built, compiled and drawn out of sight. */
  const parts = useRef<Parts | null>(null);
  const space = useRef(size);
  space.current = size;
  const clock = useRef({ time: 0, owed: 0, frame: 0, slow: 0, even: 0, count: 0, gpu: [] as number[], step: 0, good: 0, bad: 0, patience: 8 });
  /** Opening clock, story position after damping, and the tuning flicker after a camera change. */
  const act = useRef({ waited: 0, steady: 0, ready: false, intro: DONE, story: -1, view: '' as string, tune: 0 });

  const fit = (p: Parts) => {
    const { width, height } = space.current;
    p.rig.resize(width / Math.max(1, height));
    p.over.resize(width, height);
  };

  /** One picture: moves everything on by `dt` and draws it. */
  const frame = (p: Parts, dt: number) => {
    const o = live.current, c = clock.current, t = act.current;
    c.time += dt;
    c.frame++;
    let lift: number | null = null, find = 1;
    if (o.story) {
      let to = Math.min(2, Math.max(0, o.story.current || 0));
      if (o.calm) to = to < 0.5 ? 0 : to < 1.5 ? 1 : 2;
      t.story = t.story < 0 || o.calm ? to : t.story + (to - t.story) * (1 - Math.exp(-dt * 9));
      if (Math.abs(to - t.story) < 0.0004) t.story = to;
      find = clamp01(t.story);
      lift = clamp01(t.story - 1);
    } else t.story = -1;
    const plain = lift === null;
    const isCam = plain && o.view.startsWith('CAM');
    if (t.view !== o.view) {
      if (isCam && o.cctv && !o.calm && c.frame > 5) t.tune = 1;
      t.view = o.view;
    }
    t.tune = Math.max(0, t.tune - dt / 0.22);
    // Security-camera look: on or off in the plain views, fading with the lift in the story.
    const grade = lift !== null ? 1 - smooth(span(lift, 0.06, 0.42)) : o.cctv ? 1 : 0;

    p.rig.story = lift;
    p.rig.arrive = t.intro >= DONE ? 1 : clamp01(t.intro / INTRO.end);
    if (plain) p.rig.configure(o.view, o.interactive);
    p.rig.update(dt, c.time, o.calm);
    p.world.update(o.sim.state, dt, c.time, {
      view: o.view, showStatus: o.showStatus, showCameras: o.showCameras, selected: o.selectedTableId, hover: p.hover,
      plan: p.rig.plan, calm: o.calm, intro: t.intro, lift, eye: camera.position,
    });
    gl.setClearColor(BACK, lift !== null ? 1 - smooth(span(lift, 0.05, 0.14)) : isCam ? 1 : 0);
    if (c.frame % (o.quality === 'high' ? 2 : 3) === 1 || c.frame < 4 || t.intro < DONE) gl.shadowMap.needsUpdate = true;
    if (grade > 0) {
      p.pass.render(gl, scene, camera, o.calm ? 0 : c.time, grade, t.tune);
    } else gl.render(scene, camera);
    p.over.draw({
      state: o.sim.state, people: p.world.people.detected, camera, view: lift !== null ? 'CAM 2' : o.view, plan: p.rig.plan, time: c.time,
      labels: lift !== null ? lift > 0.7 : o.showStatus && t.intro > INTRO.labels,
      detections: lift !== null ? find > 0 : o.showDetections && t.intro >= DONE && t.tune < 0.35,
      cameras: o.showCameras && plain && t.intro >= DONE, cctv: grade, calm: o.calm,
      selected: o.selectedTableId, hover: p.hover, labelIn: (i) => p.world.labelIn(t.intro, lift, i),
      story: lift !== null ? { find, lift } : null,
    });
  };

  useLayoutEffect(() => {
    let gone = false, world: World | null = null, rig: Rig | null = null, pass: CctvPass | null = null;
    const alive = () => !gone;
    // In production the logs are not read: asking for them makes the page wait for the compiler.
    gl.debug.checkShaderErrors = import.meta.env.DEV;
    gl.shadowMap.autoUpdate = false;
    // Asked once, before there is work to wait for; three remembers the answer.
    gl.capabilities.getMaxAnisotropy();
    const wait = () => settled(gl.getContext() as WebGL2RenderingContext);
    parts.current = null;

    const build = async () => {
      const assets = await acquireAssets();
      if (gone) return;
      await uploadTextures(gl, assets, wait, alive);
      if (gone) return;
      const env = await makeEnvironment(gl);
      await wait();
      if (gone) return env.dispose();
      const o = live.current;
      world = new World(scene, o.quality === 'high', assets, env);
      rig = new Rig(camera, gl.domElement);
      pass = new CctvPass(4);
      const over = new Overlay(overlay.current!);
      scene.add(world.root);
      await breathe();
      if (gone) return;

      const opening = o.intro && !o.calm && !o.story;
      Object.assign(act.current, { waited: 0, steady: 0, ready: false, intro: opening ? 0 : DONE, story: -1, view: o.view, tune: 0 });
      const p: Parts = { world, rig, over, pass, hover: null };
      fit(p);
      pass.compile(gl);
      world.compileShadows(gl, camera, opening);
      await compileAll(gl, scene, camera, world, alive);
      await programsReady(gl);
      if (gone) return;

      const set = (intro: number) => p.world.update(live.current.sim.state, 0, 0, {
        view: 'overview', showStatus: true, showCameras: true, selected: null, hover: null, plan: 0, calm: false, intro, lift: null, eye: camera.position,
      });
      set(DONE);
      await breathe();
      if (gone) return;
      const plain = () => { gl.shadowMap.needsUpdate = true; gl.render(scene, camera); };
      await p.world.warm(plain, wait, alive);
      if (gone) return;
      // The landing hero never shows the security picture, so it does not wait for it.
      if (o.story || o.cctv || o.interactive) await p.world.warm(() => pass!.render(gl, scene, camera, 0), wait, alive);
      if (gone) return;
      if (opening) {
        // The opening has its own shadow shader.
        set(0);
        await p.world.warm(plain, wait, alive);
        if (gone) return;
      }
      gl.clear();
      Object.assign(clock.current, { time: 0, owed: 0, frame: 0 });
      parts.current = p;
      fit(p);
      if (!opening) {
        frame(p, 0);
        act.current.ready = true;
        onReady();
      }
    };
    build().catch((e) => { if (!gone) throw e; });

    const dom = gl.domElement;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hit = new THREE.Vector3();
    const pick = (e: PointerEvent | MouseEvent): string | null => {
      const r = dom.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      // Back to layout pixels when a parent is scaled.
      const u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
      const x = u * dom.offsetWidth, y = v * dom.offsetHeight;
      if (!parts.current) return null;
      const label = [...parts.current.over.hits].reverse().find((h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h);
      if (label) return label.id;
      ndc.set(u * 2 - 1, 1 - v * 2);
      if (live.current.cctv && !live.current.story) unbarrel(ndc.x, ndc.y, camera.aspect, ndc);
      ray.setFromCamera(ndc, camera);
      let best = Infinity, id: string | null = null;
      for (const p of PICK) {
        if (!ray.ray.intersectBox(p.box, hit)) continue;
        const d = hit.distanceTo(ray.ray.origin);
        if (d < best) { best = d; id = p.id; }
      }
      return id;
    };
    let down: [number, number] | null = null;
    const onDown = (e: PointerEvent) => { down = [e.clientX, e.clientY]; };
    const onMove = (e: PointerEvent) => {
      if (!parts.current || !live.current.onSelectTable || e.pointerType === 'touch' || e.buttons) return;
      const id = pick(e);
      parts.current.hover = id;
      dom.style.cursor = id ? 'pointer' : live.current.interactive && live.current.view === 'overview' ? 'grab' : 'default';
    };
    const onLeave = () => { if (parts.current) parts.current.hover = null; };
    const onClick = (e: MouseEvent) => {
      const f = live.current.onSelectTable;
      if (!f || (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6)) return;
      f(pick(e));
    };
    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('pointermove', onMove);
    dom.addEventListener('pointerleave', onLeave);
    dom.addEventListener('click', onClick);
    return () => {
      gone = true;
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerleave', onLeave);
      dom.removeEventListener('click', onClick);
      parts.current = null;
      if (world) scene.remove(world.root);
      pass?.dispose();
      rig?.dispose();
      world?.dispose();
      releaseAssets();
    };
  }, [gl, scene, camera, live, overlay]);

  const density = () => onDensity(densityFor(live.current.quality, size.width, size.height, clock.current.step));
  useLayoutEffect(() => {
    if (parts.current) fit(parts.current);
    density();
  }, [size, live.current.quality]);

  // Priority 1: this callback does the rendering.
  useFrame((_, delta) => {
    const p = parts.current;
    const o = live.current;
    if (!p) return;
    const c = clock.current;
    // Small and secondary pictures run at 30 fps, about what a real security camera gives.
    c.owed += Math.min(0.1, delta);
    if (o.quality === 'low' && c.owed < 1 / 31) return;
    const dt = c.owed;
    c.owed = 0;

    const t = act.current;
    if (!t.ready) {
      // The curtain goes up once frames come at an even pace, so the opening does not stutter.
      t.waited += delta;
      t.steady = delta < 0.045 ? t.steady + 1 : 0;
      if (t.steady >= 3 || t.waited > 1) { t.ready = true; onReady(); }
    } else if (t.intro < DONE) {
      t.intro = t.intro >= INTRO.end + 0.2 ? DONE : t.intro + Math.min(dt, 0.05);
    }

    frame(p, dt);

    // If the machine cannot keep up, give up pixels before frames. Changing the size takes a moment, so never in the
    // middle of the opening or the story's camera move.
    const still = t.intro >= DONE && (!o.story || Math.abs(clamp01(o.story.current / 2) * 2 - t.story) < 0.001);
    if (o.quality === 'high' && c.time > 2) {
      c.slow += delta;
      // Low Power Mode holds every page at an even 30 frames a second. Fewer pixels would not change that.
      if (delta > 0.029 && delta < 0.038) c.even++;
      if (c.count++ % 10 === 0) {
        const sent = performance.now();
        void settled(gl.getContext() as WebGL2RenderingContext).then(() => c.gpu.push(performance.now() - sent));
      }
      if (c.count >= 60 && still) {
        const avg = c.slow / c.count;
        const capped = c.even / c.count > 0.7;
        // Only if it is the drawing that takes long, not other work on the page.
        const gpu = c.gpu.sort((a, b) => a - b)[c.gpu.length >> 2] ?? 0;
        c.bad = !capped && avg > 1 / 48 && gpu > 20 ? c.bad + 1 : 0;
        // Resizing holds the page up for about a tenth of a second, so only when it stays slow.
        if (c.bad >= 3 && c.step < 2) {
          c.step++;
          c.bad = c.good = 0;
          c.patience *= 3;
          density();
        } else if ((capped || avg < 1 / 56) && c.step > 0 && ++c.good >= c.patience) {
          // The load was passing. Try one step sharper; each failed try waits longer.
          c.step--;
          c.good = 0;
          density();
        }
        c.slow = c.even = c.count = c.gpu.length = 0;
      } else if (c.count >= 60) c.slow = c.even = c.count = c.gpu.length = 0;
    }
  }, 1);
  return null;
}

/**
 * The 3D restaurant. Fills its parent and reads `sim.state` every frame; the page that owns the sim ticks it.
 */
export function FloorScene({
  sim, view, showStatus = false, showDetections = false, showCameras = false, selectedTableId = null, onSelectTable,
  interactive = true, cctv = false, quality = 'high', intro = false, story, onReady, className,
}: FloorSceneProps) {
  const [supported] = useState(hasWebGL);
  const [visible, setVisible] = useState(true);
  const [ready, setReady] = useState(false);
  /** Known before the canvas is made: changing its size later holds the page up. */
  const [density, setDensity] = useState<number | null>(null);
  const [calm, setCalm] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const box = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const dom = useRef<HTMLCanvasElement | null>(null);
  const live = useRef<Live>(null!);
  live.current = { sim, view, showStatus, showDetections, showCameras, selectedTableId, onSelectTable, interactive, cctv, quality, intro, story, onReady, calm };

  useEffect(() => {
    const q = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setCalm(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);

  useEffect(() => {
    if (!box.current) return;
    const io = new IntersectionObserver(([e]) => setVisible(e!.isIntersecting), { rootMargin: '80px' });
    io.observe(box.current);
    return () => io.disconnect();
  }, []);

  const [arrive] = useState(() => {
    let done = false;
    return () => {
      setReady(true);
      if (!done) live.current.onReady?.();
      done = true;
    };
  });
  useLayoutEffect(() => {
    const el = box.current;
    if (el) setDensity(densityFor(quality, el.offsetWidth, el.offsetHeight));
  }, []);
  const name = `The restaurant floor, ${VIEW_NAME[view]}: ${TABLES.length} tables with their guests and staff.`;
  useEffect(() => { dom.current?.setAttribute('aria-label', name); }, [name]);

  if (!supported) {
    return (
      <div className={className} role="img" aria-label={name} style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', padding: 24, background: 'var(--blue-deep)', color: 'var(--white)', textAlign: 'center' }}>
        <p style={{ maxWidth: '34ch' }}>The 3D restaurant needs WebGL, which is turned off in this browser. Turn on hardware acceleration, or open this page in another browser.</p>
      </div>
    );
  }

  return (
    <div ref={box} className={className} style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', opacity: ready ? 1 : 0, transition: calm ? undefined : 'opacity 350ms ease-out' }}>
      {density !== null && <Canvas
        style={{ position: 'absolute', inset: 0 }}
        // Layout size, not the size on screen, so a CSS transform on a parent does not change the picture.
        resize={{ offsetSize: true }}
        frameloop={visible ? 'always' : 'never'}
        dpr={density}
        shadows={{ type: THREE.PCFShadowMap }}
        camera={{ fov: 26, near: 2, far: 160, position: [20, 26, 34] }}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1 }}
        onCreated={({ gl }) => {
          gl.setClearColor(0x000000, 0);
          dom.current = gl.domElement;
          gl.domElement.setAttribute('role', 'img');
          gl.domElement.setAttribute('aria-label', name);
        }}
      >
        <Stage live={live} overlay={overlay} onReady={arrive} onDensity={setDensity} />
      </Canvas>}
      <canvas ref={overlay} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
    </div>
  );
}
