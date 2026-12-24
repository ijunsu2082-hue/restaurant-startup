import { BAR, DOOR, HOST_STAND, OUTSIDE, PASS, QUEUE_SPOTS, ROOM, SEATS, STAFF_SPOTS, TABLES } from './layout';

/**
 * Where people can walk: a graph of points along the clear aisles, shortest paths between them,
 * and straight-line checks against the furniture.
 */

interface Rect { x0: number; x1: number; z0: number; z1: number }

const rect = (x: number, z: number, w: number, d: number): Rect => ({
  x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2,
});

const TABLE_RECTS: Rect[] = TABLES.filter((t) => t.shape !== 'round').map((t) => rect(t.x, t.z, t.w, t.d));
const TABLE_DISCS = TABLES.filter((t) => t.shape === 'round').map((t) => ({ x: t.x, z: t.z, r: t.w / 2 }));
const FIXTURES: Rect[] = [
  rect(HOST_STAND.x - 0.42, HOST_STAND.z, 0.4, 0.56), // the stand itself, in front of the host
  rect(BAR.x, BAR.z, BAR.width, BAR.depth),
  rect(PASS.x, PASS.z, PASS.width, 0.7),
];

/** Room the body needs beside a table or fixture when we look for a straight line. */
const BODY = 0.2;
const CHAIR = 0.28;

function pointHitsRect(r: Rect, x: number, z: number, pad: number): boolean {
  return x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;
}

/** Id-free check used by tests and the watchdog: is this point on top of a table or a fixture? */
export function hitsFurniture(x: number, z: number, pad = 0): boolean {
  for (const r of TABLE_RECTS) if (pointHitsRect(r, x, z, pad)) return true;
  for (const c of TABLE_DISCS) if (Math.hypot(x - c.x, z - c.z) < c.r + pad) return true;
  for (const r of FIXTURES) if (pointHitsRect(r, x, z, pad)) return true;
  return false;
}

/** Inside the room, or on the way through the door to the pavement. */
export function inWalkableArea(x: number, z: number): boolean {
  const inRoom = Math.abs(x) <= ROOM.width / 2 - 0.2 && z >= -ROOM.depth / 2 + 0.2 && z <= DOOR.z - 0.1;
  const inDoorway = Math.abs(x - DOOR.x) <= DOOR.width / 2 - 0.1 && z > DOOR.z - 0.2 && z <= OUTSIDE.z + 1.6;
  return inRoom || inDoorway;
}

function segmentHitsRect(r: Rect, ax: number, az: number, bx: number, bz: number, pad: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  if (Math.abs(dx) < 1e-9) {
    if (ax <= r.x0 - pad || ax >= r.x1 + pad) return false;
  } else {
    const a = (r.x0 - pad - ax) / dx;
    const b = (r.x1 + pad - ax) / dx;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  if (Math.abs(dz) < 1e-9) {
    if (az <= r.z0 - pad || az >= r.z1 + pad) return false;
  } else {
    const a = (r.z0 - pad - az) / dz;
    const b = (r.z1 + pad - az) / dz;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 < t1;
}

function segmentNear(cx: number, cz: number, r: number, ax: number, az: number, bx: number, bz: number): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((cx - ax) * dx + (cz - az) * dz) / len2));
  return Math.hypot(ax + dx * t - cx, az + dz * t - cz) < r;
}

/** Can someone walk straight from a to b without touching a table, a chair or a fixture? */
export function clearLine(ax: number, az: number, bx: number, bz: number, body = BODY): boolean {
  // The front wall: only the doorway leads outside, and those points are linked by the graph.
  if (az > DOOR.z - 0.1 !== bz > DOOR.z - 0.1) return false;
  for (const r of TABLE_RECTS) if (segmentHitsRect(r, ax, az, bx, bz, body)) return false;
  for (const r of FIXTURES) if (segmentHitsRect(r, ax, az, bx, bz, body)) return false;
  for (const c of TABLE_DISCS) if (segmentNear(c.x, c.z, c.r + body, ax, az, bx, bz)) return false;
  for (const s of SEATS) {
    // The chair you start from or are heading to does not block you.
    if (Math.hypot(s.x - ax, s.z - az) < CHAIR || Math.hypot(s.x - bx, s.z - bz) < CHAIR) continue;
    if (segmentNear(s.x, s.z, CHAIR, ax, az, bx, bz)) return false;
  }
  return true;
}

// ---- Aisles -------------------------------------------------------------------------------------

/** Aisles as straight lanes. The front row of tables is offset, so its gaps sit at x = -1.45 and 1.85. */
interface Lane { axis: 'x' | 'z'; at: number; from: number; to: number; cost: number; stops: number[] }
const lane = (axis: 'x' | 'z', at: number, from: number, to: number, cost = 1): Lane => ({
  axis, at, from, to, cost, stops: [from, to],
});

/** The left-hand aisle, a little left of x = -6 to leave room beside the host stand. */
const SIDE_AISLE = -6.15;

// axis 'x': runs along x at z = at. axis 'z': runs along z at x = at.
const LANES: Lane[] = [
  lane('x', -4.05, -4.2, 8.2, 1.35), // in front of the pass, short of the bar stools: guests avoid it when there is another way
  lane('x', -1.05, SIDE_AISLE, 8.2),
  lane('x', 1.9, SIDE_AISLE, 8.2),
  lane('x', 4.9, -3.4, 8.2),
  lane('x', 5.35, SIDE_AISLE, -4), // past the host stand
  lane('z', SIDE_AISLE, -2.6, 3.5),
  lane('z', SIDE_AISLE, 3.5, 5.35, 1.6), // between the line and the host stand: tight, so mostly for people arriving
  lane('z', -4.2, 1.9, 5.35), // behind the host
  lane('z', -2.4, -4.05, 1.9),
  lane('z', 1.1, -4.05, 1.9),
  lane('z', -1.45, 1.9, 4.9),
  lane('z', 1.85, 1.9, 4.9),
  lane('z', 4.6, -4.05, 4.9),
  lane('z', 8.2, -4.05, 4.9),
];

const nodeX: number[] = [];
const nodeZ: number[] = [];
const links: Array<Array<{ to: number; cost: number; len: number }>> = [];

function nodeAt(x: number, z: number): number {
  for (let i = 0; i < nodeX.length; i++) {
    if (Math.abs(nodeX[i] - x) < 0.02 && Math.abs(nodeZ[i] - z) < 0.02) return i;
  }
  nodeX.push(x);
  nodeZ.push(z);
  links.push([]);
  return nodeX.length - 1;
}

function link(a: number, b: number, cost = 1): void {
  const len = Math.hypot(nodeX[a] - nodeX[b], nodeZ[a] - nodeZ[b]);
  links[a].push({ to: b, cost: len * cost, len });
  links[b].push({ to: a, cost: len * cost, len });
}

/** A place someone stands or sits, and the aisle point it is reached from. */
export interface Place { x: number; z: number; node: number }

const pending: Array<{ place: Place; x: number; z: number }> = [];

/** Hook a place onto the nearest aisle it has a clear line to. */
function attach(x: number, z: number): Place {
  let best = Infinity;
  let bestLane: Lane | null = null;
  let bestAt = 0;
  for (const l of LANES) {
    const along = Math.max(l.from, Math.min(l.to, l.axis === 'x' ? x : z));
    const px = l.axis === 'x' ? along : l.at;
    const pz = l.axis === 'x' ? l.at : along;
    const d = Math.hypot(px - x, pz - z);
    if (d < best && clearLine(x, z, px, pz)) {
      best = d;
      bestLane = l;
      bestAt = along;
    }
  }
  if (!bestLane) throw new Error(`No aisle reaches ${x}, ${z}`);
  bestLane.stops.push(bestAt);
  const place = { x, z, node: -1 };
  pending.push(
    bestLane.axis === 'x'
      ? { place, x: bestAt, z: bestLane.at }
      : { place, x: bestLane.at, z: bestAt },
  );
  return place;
}

export const SEAT_PLACES: Place[] = SEATS.map((s) => attach(s.x, s.z));
export const STAFF_PLACES: Place[] = STAFF_SPOTS.map((s) => attach(s.x, s.z));
export const QUEUE_PLACES: Place[] = QUEUE_SPOTS.map((s) => attach(s.x, s.z));
/** Where the host waits, facing the door across the stand. */
export const HOST_PLACE: Place = attach(HOST_STAND.x, HOST_STAND.z);

/**
 * Two standing spots per table where there is no chair: corners of a four-top, the open sides of a two-top,
 * the ends of a long table. The first is for the waiter, the second for the busser or the host.
 */
export const SERVICE_PLACES: Array<[Place, Place]> = TABLES.map((t) => {
  if (t.shape === 'long') return [attach(t.x + t.w / 2 + 0.36, t.z), attach(t.x - t.w / 2 - 0.36, t.z)];
  if (t.seats === 2) return [attach(t.x, t.z - t.d / 2 - 0.42), attach(t.x, t.z + t.d / 2 + 0.42)];
  const c = (t.shape === 'round' ? (t.w / 2) * Math.SQRT1_2 : t.w / 2) + 0.3;
  return [attach(t.x + c, t.z - c), attach(t.x - c, t.z + c)];
});

for (const a of LANES) {
  for (const b of LANES) {
    if (a.axis === b.axis) continue;
    if (a.at >= b.from - 1e-6 && a.at <= b.to + 1e-6 && b.at >= a.from - 1e-6 && b.at <= a.to + 1e-6) {
      a.stops.push(b.at);
    }
  }
}
for (const l of LANES) {
  l.stops.sort((p, q) => p - q);
  let prev = -1;
  for (const s of l.stops) {
    const n = l.axis === 'x' ? nodeAt(s, l.at) : nodeAt(l.at, s);
    if (prev >= 0 && prev !== n) link(prev, n, l.cost);
    prev = n;
  }
}
link(nodeAt(-4, 5.35), nodeAt(-3.4, 4.9));

// The doorway: two lanes, so arriving and leaving parties pass each other on the right.
const lobby = nodeAt(SIDE_AISLE, 5.35);
const inside = nodeAt(DOOR.x + 0.32, DOOR.z - 0.3);
const outside = nodeAt(DOOR.x - 0.32, DOOR.z - 0.3);
link(inside, lobby);
link(outside, lobby);
const spawnNode = nodeAt(DOOR.x + 0.32, OUTSIDE.z);
const exitNode = nodeAt(DOOR.x - 0.32, OUTSIDE.z);
link(spawnNode, inside);
link(outside, exitNode);

export const SPAWN: Place = { x: nodeX[spawnNode], z: nodeZ[spawnNode], node: spawnNode };
export const EXIT: Place = { x: nodeX[exitNode], z: nodeZ[exitNode], node: exitNode };

for (const p of pending) p.place.node = nodeAt(p.x, p.z);

// ---- Shortest paths -----------------------------------------------------------------------------

interface Field { cost: Float64Array; len: Float64Array; next: Int16Array }
const fields = new Map<number, Field>();

/** Cost, length and next step from every node towards one destination. Worked out once per destination. */
function fieldTo(dest: number): Field {
  const known = fields.get(dest);
  if (known) return known;
  const n = nodeX.length;
  const cost = new Float64Array(n).fill(Infinity);
  const len = new Float64Array(n).fill(Infinity);
  const next = new Int16Array(n).fill(-1);
  const done = new Uint8Array(n);
  cost[dest] = 0;
  len[dest] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && cost[i] < Infinity && (u < 0 || cost[i] < cost[u])) u = i;
    if (u < 0) break;
    done[u] = 1;
    for (const e of links[u]) {
      const c = cost[u] + e.cost;
      if (c < cost[e.to]) {
        cost[e.to] = c;
        len[e.to] = len[u] + e.len;
        next[e.to] = u;
      }
    }
  }
  const field = { cost, len, next };
  fields.set(dest, field);
  return field;
}

let entryLen = 0;

/** Best node to step onto from an arbitrary position, or -1 to walk straight to the place. */
function entryNode(x: number, z: number, to: Place): number {
  const f = fieldTo(to.node);
  const tail = Math.hypot(nodeX[to.node] - to.x, nodeZ[to.node] - to.z);
  let best = -2;
  let bestCost = Infinity;
  const direct = Math.hypot(to.x - x, to.z - z);
  if (direct < 3.2 && clearLine(x, z, to.x, to.z)) {
    best = -1;
    bestCost = direct;
    entryLen = direct;
  }
  // Someone brushing past a table corner has no line that keeps full distance, so the last tries allow less.
  for (let tries = 0; tries < 4 && best === -2; tries++) {
    const reach = tries % 2 ? 9 : 2.6;
    const body = tries < 2 ? BODY : 0.06;
    for (let i = 0; i < nodeX.length; i++) {
      const d = Math.hypot(nodeX[i] - x, nodeZ[i] - z);
      const c = d + f.cost[i] + tail;
      if (d > reach || c >= bestCost) continue;
      if (d > 0.05 && !clearLine(x, z, nodeX[i], nodeZ[i], body)) continue;
      best = i;
      bestCost = c;
      entryLen = d + f.len[i] + tail;
    }
  }
  return best;
}

/** Walking distance in metres from a position to a place. */
export function walkLength(x: number, z: number, to: Place): number {
  return entryNode(x, z, to) === -2 ? Math.hypot(to.x - x, to.z - z) : entryLen;
}

const rawX: number[] = [];
const rawZ: number[] = [];

/**
 * Write a path into `out` as x, z pairs, ending exactly on the place.
 * People keep to the right by `side` metres in the aisles, and corners are rounded.
 */
export function planPath(x: number, z: number, to: Place, side: number, out: number[]): void {
  out.length = 0;
  rawX.length = 0;
  rawZ.length = 0;
  const push = (px: number, pz: number) => {
    const k = rawX.length;
    if (k && Math.hypot(rawX[k - 1] - px, rawZ[k - 1] - pz) < 0.03) return;
    // Drop points in the middle of a straight run.
    if (k > 1) {
      const ax = rawX[k - 1] - rawX[k - 2];
      const az = rawZ[k - 1] - rawZ[k - 2];
      const bx = px - rawX[k - 1];
      const bz = pz - rawZ[k - 1];
      if (Math.abs(ax * bz - az * bx) < 1e-6 && ax * bx + az * bz > 0) {
        rawX[k - 1] = px;
        rawZ[k - 1] = pz;
        return;
      }
    }
    rawX.push(px);
    rawZ.push(pz);
  };
  push(x, z);
  let n = entryNode(x, z, to);
  if (n >= 0) {
    const f = fieldTo(to.node);
    for (let guard = 0; n >= 0 && guard < 200; guard++) {
      push(nodeX[n], nodeZ[n]);
      n = f.next[n];
    }
  }
  push(to.x, to.z);
  const last = rawX.length - 1;
  if (last < 1) {
    out.push(to.x, to.z);
    return;
  }
  // Keep right: shift inner points sideways, mitred at corners.
  const px: number[] = [rawX[0]];
  const pz: number[] = [rawZ[0]];
  for (let i = 1; i < last; i++) {
    let ax = rawX[i] - rawX[i - 1];
    let az = rawZ[i] - rawZ[i - 1];
    let bx = rawX[i + 1] - rawX[i];
    let bz = rawZ[i + 1] - rawZ[i];
    const al = Math.hypot(ax, az) || 1;
    const bl = Math.hypot(bx, bz) || 1;
    ax /= al; az /= al; bx /= bl; bz /= bl;
    // Right of the walking direction (sin h, cos h) is (-cos h, sin h).
    const dot = ax * bx + az * bz;
    const m = side / Math.max(0.6, 1 + dot);
    px.push(rawX[i] + (-az - bz) * m);
    pz.push(rawZ[i] + (ax + bx) * m);
  }
  px.push(rawX[last]);
  pz.push(rawZ[last]);
  // Round the corners with a short curve.
  for (let i = 1; i < last; i++) {
    const al = Math.hypot(px[i] - px[i - 1], pz[i] - pz[i - 1]) || 1;
    const bl = Math.hypot(px[i + 1] - px[i], pz[i + 1] - pz[i]) || 1;
    const r = Math.min(0.32, al * 0.45, bl * 0.45);
    const sx = px[i] + ((px[i - 1] - px[i]) / al) * r;
    const sz = pz[i] + ((pz[i - 1] - pz[i]) / al) * r;
    const ex = px[i] + ((px[i + 1] - px[i]) / bl) * r;
    const ez = pz[i] + ((pz[i + 1] - pz[i]) / bl) * r;
    for (let k = 0; k <= 4; k++) {
      const t = k / 4;
      const u = 1 - t;
      out.push(u * u * sx + 2 * u * t * px[i] + t * t * ex, u * u * sz + 2 * u * t * pz[i] + t * t * ez);
    }
  }
  out.push(to.x, to.z);
}
