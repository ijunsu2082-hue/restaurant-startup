import * as THREE from 'three';
import { CAMERAS, DOOR, TABLES } from '../sim/layout';
import { WAITER_ALERT_SECONDS, type SimState, type TableDef, type TableState } from '../sim/types';
import { mmss, tableName } from '../ui/format';
import { barrel } from './cctvPass';
import { clamp01, outQuart, smooth, span, tableOrder } from './motion';
import { STATE } from './palette';
import type { DetectedPerson } from './people';
import { overdue, padShape, stateColor } from './status';
import type { SceneView } from './types';

const FONT = '"Archivo Variable", Archivo, "Helvetica Neue", Arial, sans-serif';
const INK = '#14161c';
const STAFF = '#9cc0ff';

interface Rect { x: number; y: number; w: number; h: number }
/** What a tag did last frame, so it neither flickers nor jumps around. */
interface TagMemory { shown: boolean; alpha: number; wait: number; spot: number; level: number; seen: number }
interface Det {
  key: string; r: Rect; color: string; depth: number; line: number; quiet: number;
  table: string | null; rank: number; tags: string[]; min: number;
  /** Drawn so far, 0 to 1, and overall strength. */
  on: number; fade: number; round: number;
}
export interface LabelHit extends Rect { id: string }

export interface OverlayInput {
  state: SimState;
  people: readonly DetectedPerson[];
  camera: THREE.PerspectiveCamera;
  view: SceneView;
  plan: number;
  time: number;
  labels: boolean;
  detections: boolean;
  cameras: boolean;
  /** Strength of the security-camera look, 0 to 1. */
  cctv: number;
  /** How far each table's label has popped in. */
  labelIn: (table: number) => number;
  /** Scroll story: boxes found so far, and how far the camera has lifted. Null outside the story. */
  story: { find: number; lift: number } | null;
  calm: boolean;
  selected: string | null;
  hover: string | null;
}

const overlaps = (a: Rect, b: Rect, pad = 0) =>
  a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

const dayName = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });

/** Everything drawn on top of the picture, on one 2D canvas. */
export class Overlay {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private widths = new Map<string, number>();
  private v = new THREE.Vector3();
  private o = { x: 0, y: 0 };
  private in!: OverlayInput;
  hits: LabelHit[] = [];
  private memory = new Map<string, TagMemory>();
  private last = 0;
  private frame = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    document.fonts?.ready.then(() => this.widths.clear());
  }

  resize(w: number, h: number) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(input: OverlayInput) {
    this.in = input;
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.hits = [];
    if (this.w < 40) return;
    if (input.detections) this.detections();
    if (input.labels && (!input.detections || input.story)) this.labels();
    if (input.cameras && (input.view === 'overview' || input.view === 'plan')) this.cameraTags();
    if (input.cctv > 0.02) this.stamp();
  }

  /** World point to CSS pixels. Returns depth in metres, or -1 when behind the camera. */
  private at(x: number, y: number, z: number): number {
    const cam = this.in.camera;
    this.v.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
    const depth = -this.v.z;
    if (depth < 0.25) return -1;
    this.v.applyMatrix4(cam.projectionMatrix);
    if (this.in.cctv) barrel(this.v.x, this.v.y, cam.aspect, this.o, this.in.cctv);
    else { this.o.x = this.v.x; this.o.y = this.v.y; }
    this.o.x = (this.o.x * 0.5 + 0.5) * this.w;
    this.o.y = (0.5 - this.o.y * 0.5) * this.h;
    return depth;
  }

  private pxPerMetre(depth: number) {
    return this.h / (2 * Math.tan(THREE.MathUtils.degToRad(this.in.camera.fov) / 2) * depth);
  }

  private width(text: string, font: string) {
    const key = font + text;
    let w = this.widths.get(key);
    if (w === undefined) {
      if (this.widths.size > 900) this.widths.clear();
      this.ctx.font = font;
      w = this.ctx.measureText(text).width;
      this.widths.set(key, w);
    }
    return w;
  }

  /** Text with equal-width digits, so timers do not jitter. */
  private tabWidth(text: string, font: string) {
    const d = this.width('0', font);
    let w = 0;
    for (const ch of text) w += ch >= '0' && ch <= '9' ? d : this.width(ch, font);
    return w;
  }

  private tab(text: string, x: number, y: number, font: string) {
    const c = this.ctx;
    const d = this.width('0', font);
    c.font = font;
    for (const ch of text) {
      if (ch >= '0' && ch <= '9') {
        c.fillText(ch, x + (d - this.width(ch, font)) / 2, y);
        x += d;
      } else {
        c.fillText(ch, x, y);
        x += this.width(ch, font);
      }
    }
  }

  private pill(x: number, y: number, w: number, h: number, r: number) {
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, r);
  }

  /** A shape per state, so colour is never the only sign: ring, person, plate. */
  private icon(t: TableState, x: number, y: number, s: number) {
    const c = this.ctx;
    c.fillStyle = stateColor(t.status);
    if (t.status === 'free') {
      c.beginPath(); c.arc(x, y, s, 0, 7); c.fill();
      c.strokeStyle = INK; c.lineWidth = 1.7; c.lineCap = 'round'; c.lineJoin = 'round';
      c.beginPath(); c.moveTo(x - s * 0.42, y + s * 0.04); c.lineTo(x - s * 0.1, y + s * 0.36); c.lineTo(x + s * 0.46, y - s * 0.32); c.stroke();
    } else if (t.status === 'dirty') {
      c.beginPath(); c.moveTo(x, y - s * 1.12); c.lineTo(x + s * 1.18, y + s * 0.9); c.lineTo(x - s * 1.18, y + s * 0.9); c.closePath();
      c.lineJoin = 'round'; c.lineWidth = 2; c.strokeStyle = c.fillStyle; c.stroke(); c.fill();
      c.fillStyle = INK; c.fillRect(x - 0.9, y - s * 0.42, 1.8, s * 0.7); c.fillRect(x - 0.9, y + s * 0.46, 1.8, 1.8);
    } else {
      c.beginPath(); c.arc(x, y - s * 0.48, s * 0.5, 0, 7); c.fill();
      c.beginPath(); c.arc(x, y + s * 0.95, s * 0.95, Math.PI, 0); c.fill();
    }
  }

  private labels() {
    const { state, plan, selected, hover, time, calm } = this.in;
    const c = this.ctx;
    const items: Array<{ t: TableState; def: TableDef; x: number; y: number; depth: number; ppm: number }> = [];
    for (const def of TABLES) {
      const t = state.tables.find((s) => s.id === def.id);
      if (!t) continue;
      const depth = this.at(def.x, THREE.MathUtils.lerp(1.62, 0.8, plan), def.z);
      if (depth < 0) continue;
      items.push({ t, def, x: this.o.x, y: this.o.y, depth, ppm: this.pxPerMetre(depth) });
    }
    if (!items.length) return;
    const mean = items.reduce((a, i) => a + i.ppm, 0) / items.length;
    const tier = mean > 34 ? 2 : mean > THREE.MathUtils.lerp(21, 28.5, plan) ? 1 : 0;
    items.sort((a, b) => b.depth - a.depth);
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    const placed: Rect[] = [];
    for (const it of items) {
      const { t, def } = it;
      const late = overdue(t);
      const active = selected === def.id || hover === def.id;
      const num = def.id.slice(1);
      // A little smaller again in a picture-in-picture.
      const near = tier === 2 && it.ppm > 90 ? 1.15 : tier === 0 && this.w < 520 ? 0.84 : 1;
      const nf = `750 ${(tier === 0 ? 13 : 14) * near}px ${FONT}`;
      const tf = `600 ${13 * near}px ${FONT}`;
      const text = tier === 0 ? '' : t.status === 'free' ? 'Free' : t.status === 'dirty' && tier === 2 ? `Clear ${mmss(t.timer)}` : mmss(t.timer);
      const nw = this.tabWidth(num, nf), tw = text ? this.tabWidth(text, tf) : 0;
      const icon = 5 * near;
      const h = (tier === 0 ? 20 : 25) * near;
      const padX = (tier === 0 ? 5 : 8) * near;
      const w = tier === 0 ? nw + padX * 2 + icon * 2 + 3 : padX + nw + 7 * near + icon * 2 + 5 * near + tw + padX;
      const r: Rect = { x: it.x - w / 2, y: it.y - h / 2, w, h };
      for (let n = 0; n < 4; n++) {
        const hit = placed.find((q) => overlaps(q, r, 2));
        if (!hit) break;
        r.y = hit.y + hit.h + 3;
      }
      r.x = THREE.MathUtils.clamp(r.x, 2, Math.max(2, this.w - w - 2));
      r.y = THREE.MathUtils.clamp(r.y, 2, Math.max(2, this.h - h - 2));
      placed.push(r);
      const pop = clamp01(this.in.labelIn(TABLES.indexOf(def)));
      if (pop <= 0) continue;
      this.hits.push({ ...r, id: def.id });
      const ga = Math.min(1, pop * 1.8);
      c.save();
      c.globalAlpha = ga;
      if (pop < 1) {
        const z = 0.72 + 0.28 * outQuart(pop);
        c.translate(r.x + w / 2, r.y + h);
        c.scale(z, z);
        c.translate(-r.x - w / 2, -r.y - h + (1 - outQuart(pop)) * 8);
      }

      const beat = late ? (calm ? 0.6 : 0.5 + 0.5 * Math.sin(time * 4.2)) : 0;
      if (late) {
        c.fillStyle = STATE.seated;
        c.globalAlpha = 0.45 * (1 - beat) * ga;
        const g = 2 + beat * 7;
        this.pill(r.x - g, r.y - g, w + g * 2, h + g * 2, 7 + g);
        c.fill();
        c.globalAlpha = ga;
      }
      c.shadowColor = 'rgba(8,16,44,0.38)';
      c.shadowBlur = 7;
      c.shadowOffsetY = 2;
      c.fillStyle = late ? '#c32a30' : active ? INK : '#ffffff';
      this.pill(r.x, r.y, w, h, 7 * near);
      c.fill();
      c.shadowColor = 'transparent';
      c.shadowBlur = 0;
      c.shadowOffsetY = 0;
      if (active) {
        c.strokeStyle = '#ffffff';
        c.lineWidth = 2;
        this.pill(r.x - 1, r.y - 1, w + 2, h + 2, 8 * near);
        c.stroke();
      }
      const fg = late || active ? '#ffffff' : INK;
      const my = r.y + h / 2 + 0.5;
      let x = r.x + padX;
      c.fillStyle = fg;
      this.tab(num, x, my, nf);
      x += nw + (tier === 0 ? 3 : 7 * near);
      if (late) {
        c.fillStyle = '#ffffff';
        c.beginPath(); c.arc(x + icon, my - 0.5, icon + 1, 0, 7); c.fill();
        c.fillStyle = '#c32a30';
        c.fillRect(x + icon - 1, my - 4, 2, 4.4); c.fillRect(x + icon - 1, my + 1.6, 2, 2);
      } else this.icon(t, x + icon, my - 0.5, icon);
      x += icon * 2 + 5 * near;
      if (text) { c.fillStyle = fg; this.tab(text, x, my, tf); }
      c.restore();
    }
  }

  /** True when the front wall hides someone who is still out on the street. */
  private behindFront(x: number, z: number) {
    if (z < 6.05) return false;
    const cam = this.in.camera.position;
    if (cam.z > 6) return false;
    const f = (6 - cam.z) / (z - cam.z);
    const cx = cam.x + (x - cam.x) * f;
    return Math.abs(cx - DOOR.x) > DOOR.width / 2 - 0.1;
  }

  private detections() {
    const { state, people, selected, hover, time } = this.in;
    const c = this.ctx;
    const story = this.in.story;
    const find = story ? story.find : 1, lift = story ? story.lift : 0;
    const isCam = story ? lift < 0.08 : this.in.view.startsWith('CAM');
    const eye = CAMERAS[1]!.position;
    // Near things are found first, and guests a moment after the tables around them.
    const found = (x: number, z: number, late: number) => {
      if (!story) return 1;
      const far = clamp01((Math.hypot(x - eye[0], z - eye[2]) - 2) / 15.5);
      return span(find, 0.02 + far * 0.66 + late, 0.2);
    };
    const small = this.w < 620;
    const dt = THREE.MathUtils.clamp(time - this.last, 0, 0.2);
    this.last = time;
    const party = selected ? state.tables.find((t) => t.id === selected)?.partyId ?? null : null;
    const dets: Det[] = [];
    const faces: Rect[] = [];

    for (const b of people) {
      const on = found(b.x, b.z, 0.1), fade = 1 - smooth(span(lift, 0.1, 0.24));
      if (on <= 0 || fade <= 0) continue;
      if (b.scale < 0.7 || (isCam && this.behindFront(b.x, b.z))) continue;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, near = 0, ok = true;
      let face: Rect | null = null;
      const p = b.points;
      for (let i = 0; i < p.length; i += 4) {
        const d = this.at(p[i]!, p[i + 1]!, p[i + 2]!);
        if (d < 0) { ok = false; break; }
        const r = p[i + 3]! * this.pxPerMetre(d);
        x0 = Math.min(x0, this.o.x - r); x1 = Math.max(x1, this.o.x + r);
        y0 = Math.min(y0, this.o.y - r); y1 = Math.max(y1, this.o.y + r);
        if (i === 0) { near = d; face = { x: this.o.x - r * 0.75, y: this.o.y - r * 0.8, w: r * 1.5, h: r * 1.7 }; }
      }
      if (!ok) continue;
      const area = (x1 - x0) * (y1 - y0);
      const cx0 = Math.max(1, x0), cy0 = Math.max(1, y0), cx1 = Math.min(this.w - 1, x1), cy1 = Math.min(this.h - 1, y1);
      if (cx1 <= cx0 || cy1 <= cy0 || (cx1 - cx0) * (cy1 - cy0) < area * 0.3) continue;
      const h = cy1 - cy0;
      if (h < 12) continue;
      if (face) faces.push(face);
      const { role, confidence, partyId } = b.person;
      const guest = role === 'guest';
      dets.push({
        key: b.id, r: { x: cx0, y: cy0, w: cx1 - cx0, h }, color: guest ? '#ffffff' : STAFF, depth: near, table: null, rank: guest ? 2 : 1,
        line: small ? 1 : 1.25, quiet: selected && !(guest && party && partyId === party) ? 0.5 : 0.9,
        on, fade, round: 0,
        tags: small ? [role] : [`${role} ${confidence.toFixed(2)}`, role],
        min: guest ? Math.max(80, this.h * 0.155) : Math.max(58, this.h * 0.1),
      });
    }

    for (const def of TABLES) {
      const t = state.tables.find((s) => s.id === def.id);
      if (!t) continue;
      const order = tableOrder[TABLES.indexOf(def)]!;
      const on = found(def.x, def.z, 0), fade = 1 - smooth(span(lift, 0.66 + 0.16 * order, 0.13));
      if (on <= 0 || fade <= 0) continue;
      // As the camera rises, the box settles onto the floor and becomes the ring around the table.
      const melt = smooth(span(lift, 0.32, 0.4));
      const [hw, hd, corner] = padShape(def);
      const bw = THREE.MathUtils.lerp(def.w / 2, hw, melt), bd = THREE.MathUtils.lerp(def.d / 2, hd, melt), top = 0.77 * (1 - melt) + 0.02 * melt;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, depth = 0, ok = true;
      const n = def.shape === 'round' ? 12 : 4;
      const add = (x: number, y: number, z: number) => {
        const d = this.at(x, y, z);
        if (d < 0) { ok = false; return; }
        x0 = Math.min(x0, this.o.x); x1 = Math.max(x1, this.o.x); y0 = Math.min(y0, this.o.y); y1 = Math.max(y1, this.o.y);
        depth = d;
      };
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + (n === 4 ? Math.PI / 4 : 0);
        const ex = n === 4 ? Math.sign(Math.cos(a)) * bw : Math.cos(a) * bw;
        const ez = n === 4 ? Math.sign(Math.sin(a)) * bd : Math.sin(a) * bd;
        add(def.x + ex, top, def.z + ez);
        if (melt === 0) add(def.x + ex * 0.92, 0.7, def.z + ez * 0.92);
      }
      const feet = def.shape === 'long' ? [-0.84, 0.84] : [-0.22, 0.22];
      for (const f of feet) { add(def.x + f, 0, def.z + 0.12); add(def.x + f, 0, def.z - 0.12); }
      if (!ok) continue;
      const area = (x1 - x0) * (y1 - y0);
      const cx0 = Math.max(1, x0), cy0 = Math.max(1, y0), cx1 = Math.min(this.w - 1, x1), cy1 = Math.min(this.h - 1, y1);
      const chosen = selected === def.id;
      if (cx1 <= cx0 || cy1 <= cy0 || cx1 - cx0 < 10 || (cx1 - cx0) * (cy1 - cy0) < area * (chosen ? 0.1 : 0.35)) continue;
      const word = t.status === 'free' ? 'free, set' : t.status === 'dirty' ? 'to clear' : 'seated';
      const number = def.id.slice(1);
      const long = `${tableName(def.id)} ${word}${t.status === 'free' ? '' : ` ${mmss(t.timer)}`}`;
      const short = t.status === 'free' ? `${number}  free` : `${number}  ${mmss(t.timer)}`;
      const late = t.status === 'waiting' && t.timer >= WAITER_ALERT_SECONDS;
      const roomy = !small && cx1 - cx0 > this.w * 0.085;
      dets.push({
        key: def.id, r: { x: cx0, y: cy0, w: cx1 - cx0, h: cy1 - cy0 }, color: stateColor(t.status), depth, table: def.id, rank: chosen ? -1 : 0,
        line: (chosen ? 3.5 : hover === def.id ? 2.5 : small ? 1.25 : 1.75) + (late ? (this.in.calm ? 0.6 : 0.5 + 0.5 * Math.sin(time * 4.2)) : 0),
        quiet: selected && !chosen ? 0.72 : 1, on, fade, round: melt * corner * this.pxPerMetre(depth),
        tags: chosen ? [long, short] : roomy ? [long, short, number] : [short, number], min: 0,
      });
    }

    // Boxes, far to near, with the selected table on top.
    dets.sort((a, b) => (a.rank === -1 ? 1 : 0) - (b.rank === -1 ? 1 : 0) || b.depth - a.depth);
    for (const d of dets) {
      const chosen = d.rank === -1;
      c.globalAlpha = d.quiet * d.fade * Math.min(1, d.on * 4);
      this.box(d);
      c.strokeStyle = chosen ? '#ffffff' : 'rgba(10,14,30,0.35)';
      c.lineWidth = d.line + (chosen ? 3 : 1.5);
      c.stroke();
      c.strokeStyle = d.color;
      c.lineWidth = d.line;
      c.stroke();
    }
    c.globalAlpha = 1;
    this.placeTags(dets, faces, dt);
  }

  /** Path of a detection box. While it is being found, corner brackets close in and then grow into full edges. */
  private box(d: Det) {
    const c = this.ctx;
    c.beginPath();
    if (d.on >= 0.8) {
      if (d.round > 1) c.roundRect(d.r.x, d.r.y, d.r.w, d.r.h, Math.min(d.round, d.r.w / 2, d.r.h / 2));
      else c.rect(d.r.x, d.r.y, d.r.w, d.r.h);
      return;
    }
    const close = outQuart(span(d.on, 0, 0.42)), grow = smooth(span(d.on, 0.38, 0.42));
    const out = (1 - close) * Math.min(26, 6 + Math.min(d.r.w, d.r.h) * 0.22);
    const x = d.r.x - out, y = d.r.y - out, w = d.r.w + out * 2, h = d.r.h + out * 2;
    const arm = Math.min(w, h) * 0.24;
    const ax = THREE.MathUtils.lerp(arm, w / 2, grow), ay = THREE.MathUtils.lerp(arm, h / 2, grow);
    for (const [cx, sx] of [[x, 1], [x + w, -1]] as const) for (const [cy, sy] of [[y, 1], [y + h, -1]] as const) {
      c.moveTo(cx + sx * ax, cy);
      c.lineTo(cx, cy);
      c.lineTo(cx, cy + sy * ay);
    }
  }

  /**
   * Tables get their tags first, then staff, then guests. A person's tag that would cover another tag, or anyone's
   * face, is left out. Tags keep their place and have to be blocked (or clear) for a moment before they change.
   */
  private placeTags(dets: Det[], faces: Rect[], dt: number) {
    const c = this.ctx;
    const px = THREE.MathUtils.clamp(9.3 + this.w * 0.0026, 11, 13);
    const h = Math.round(px + 5);
    const stamp = ++this.frame;
    const placed: Rect[] = [];
    if (this.in.cctv > 0.02) {
      placed.push({ x: 0, y: 0, w: Math.min(this.w * 0.6, 200), h: 32 }, { x: this.w - 70, y: 0, w: 70, h: 32 }, { x: 0, y: this.h - 32, w: Math.min(this.w * 0.62, 235), h: 32 });
    }
    const mem = (d: Det) => {
      let m = this.memory.get(d.key);
      if (!m) this.memory.set(d.key, (m = { shown: false, alpha: 0, wait: 0, spot: 0, level: 0, seen: stamp }));
      if (m.seen < stamp - 30) { m.shown = false; m.alpha = 0; m.wait = 0; }
      m.seen = stamp;
      return m;
    };
    const order = [...dets].sort((a, b) => a.rank - b.rank || Number(mem(b).shown) - Number(mem(a).shown) || a.depth - b.depth);
    let guests = Math.floor(this.w / 260);
    if (this.w < 620) guests = 0;
    const out: Array<{ d: Det; r: Rect; text: string; font: string; alpha: number }> = [];
    c.textBaseline = 'middle';
    c.textAlign = 'left';

    for (const d of order) {
      const m = mem(d);
      const chosen = d.rank === -1;
      const size = chosen ? px + 1 : px;
      const th = chosen ? h + 3 : h;
      const font = `${chosen ? 750 : 600} ${size}px ${FONT}`;
      const spotsFor = (w: number): Array<[number, number]> => {
        const l = d.r.x - d.line / 2, r = d.r.x + d.r.w - w + d.line / 2, t = d.r.y - th, b = d.r.y + d.r.h;
        const base: Array<[number, number]> = [[l, t], [r, t], [l, b], [r, b]];
        return d.table ? [...base, [l, d.r.y], [r, d.r.y], [l, b - th], [r, b - th], [l, t - th], [r, t - th]] : base;
      };
      const rect = (level: number, spot: number): Rect | null => {
        const text = d.tags[level];
        if (!text) return null;
        const w = this.tabWidth(text, font) + 9;
        const s = spotsFor(w)[spot];
        if (!s || s[1] < 1 || s[1] + th > this.h - 1) return null;
        return { x: THREE.MathUtils.clamp(s[0], 1, Math.max(1, this.w - w - 1)), y: s[1], w, h: th };
      };
      const clear = (r: Rect, minFaces: boolean) => !placed.some((q) => overlaps(q, r, 1)) && !(minFaces && faces.some((q) => overlaps(q, r)));

      let found: { level: number; spot: number; r: Rect } | null = null;
      const seen = span(d.on, 0.78, 0.22) * d.fade;
      const allowed = seen > 0 && (d.table !== null || (d.r.h > d.min * (m.shown ? 0.85 : 1) && (d.rank === 1 || guests > 0)));
      if (allowed) {
        // Where it was last time, if that still works.
        if (m.shown) {
          const r = rect(m.level, m.spot);
          if (r && clear(r, d.table === null)) found = { level: m.level, spot: m.spot, r };
        }
        const passes = d.table ? [true, false] : [true];
        for (const strict of passes) {
          if (found) break;
          for (let level = 0; level < d.tags.length && !found; level++) {
            for (let spot = 0; spot < 10 && !found; spot++) {
              const r = rect(level, spot);
              if (r && clear(r, strict)) found = { level, spot, r };
            }
          }
        }
        if (!found && chosen) { const r = rect(0, 4) ?? rect(0, 6); if (r) found = { level: 0, spot: 4, r }; }
      }

      if (d.table) {
        // A table's tag is there whenever there is room for it.
        if (found) { m.shown = true; m.alpha = 1; m.level = found.level; m.spot = found.spot; } else { m.shown = false; m.alpha = 0; }
      } else {
        const want = found !== null;
        m.wait = want === m.shown ? 0 : m.wait + dt;
        if (want !== m.shown && m.wait > (want ? 0.45 : 0.12)) { m.shown = want; m.wait = 0; }
        if (found && m.shown) { m.level = found.level; m.spot = found.spot; }
        m.alpha = THREE.MathUtils.clamp(m.alpha + (m.shown && found ? dt : -dt) / 0.18, 0, 1);
        if (found && !m.shown) found = null;
      }
      if (!found) continue;
      placed.push(found.r);
      if (d.rank === 2) guests--;
      if (d.table) this.hits.push({ ...found.r, id: d.table });
      if (m.alpha > 0.02) out.push({ d, r: found.r, text: d.tags[found.level]!, font, alpha: m.alpha * seen });
    }

    // Lowest priority first, so tables end up on top.
    for (const { d, r, text, font, alpha } of out.reverse()) {
      c.globalAlpha = d.table ? alpha : 0.92 * alpha * Math.min(1, d.quiet + 0.25);
      if (d.rank === -1) { c.fillStyle = '#ffffff'; c.fillRect(r.x - 1.5, r.y - 1.5, r.w + 3, r.h + 3); }
      c.fillStyle = d.color;
      c.fillRect(r.x, r.y, r.w, r.h);
      c.fillStyle = INK;
      this.tab(text, r.x + 4.5, r.y + r.h / 2 + 0.5, font);
    }
    c.globalAlpha = 1;
    if (this.memory.size > 160) for (const [k, m] of this.memory) if (m.seen < stamp - 60) this.memory.delete(k);
  }

  private cameraTags() {
    const c = this.ctx;
    const font = `650 13px ${FONT}`;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    for (const cam of CAMERAS) {
      if (this.at(cam.position[0], cam.position[1] + 0.35, cam.position[2]) < 0) continue;
      const text = this.w < 560 ? cam.id : `${cam.id} ${cam.label}`;
      const w = this.tabWidth(text, font) + 16;
      const x = THREE.MathUtils.clamp(this.o.x - w / 2, 3, Math.max(3, this.w - w - 3));
      const y = THREE.MathUtils.clamp(this.o.y - 26, 3, this.h - 26);
      c.fillStyle = 'rgba(13,31,77,0.94)';
      this.pill(x, y, w, 23, 6);
      c.fill();
      c.strokeStyle = 'rgba(255,255,255,0.7)';
      c.lineWidth = 1;
      c.stroke();
      c.fillStyle = '#ffffff';
      this.tab(text, x + 8, y + 12, font);
    }
  }

  private stamp() {
    const { state, view, time, calm } = this.in;
    const c = this.ctx;
    const size = this.w < 620 ? 13 : 15;
    const font = `600 ${size}px ${FONT}`;
    const bold = `750 ${size}px ${FONT}`;
    const m = this.w < 620 ? 10 : 18;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.globalAlpha = smooth(clamp01(this.in.cctv));
    c.fillStyle = '#ffffff';
    c.shadowColor = 'rgba(0,0,0,0.75)';
    c.shadowBlur = 4;
    const cam = CAMERAS.find((x) => x.id === view);
    const id = cam ? cam.id : view === 'plan' ? 'Floor plan' : 'Overview';
    const top = m + size / 2;
    this.tab(id, m, top, bold);
    if (cam) this.tab(cam.label, m + this.tabWidth(id, bold) + 8, top, font);
    const s = Math.floor(state.clock);
    const hh = Math.floor(s / 3600) % 24;
    const clock = `${hh % 12 || 12}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
    const date = dayName.format(new Date()).replace(',', '');
    this.tab(this.w < 300 ? clock : `${date}  ${clock}`, m, this.h - m - size / 2, font);
    const rw = this.tabWidth('REC', bold);
    this.tab('REC', this.w - m - rw, top, bold);
    if (calm || time % 1.6 < 1) {
      c.beginPath();
      c.arc(this.w - m - rw - 10, top - 0.5, 4.5, 0, 7);
      c.fill();
    }
    c.globalAlpha = 1;
    c.shadowColor = 'transparent';
    c.shadowBlur = 0;
  }
}
