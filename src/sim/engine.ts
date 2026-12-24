import { tableName } from '../ui/format';
import { HOST_STAND, QUEUE_SPOTS, SEATS, TABLES } from './layout';
import {
  EXIT, HOST_PLACE, QUEUE_PLACES, SEAT_PLACES, SERVICE_PLACES, SPAWN, STAFF_PLACES, planPath, walkLength,
} from './nav';
import type { Place } from './nav';
import { createBag, createRng } from './rng';
import type {
  Alert, AlertKind, Person, PersonRole, QueueParty, Sim, SimOptions, SimState, SimStats, TableDef, TableState,
} from './types';
import { DIRTY_ALERT_SECONDS, WAITER_ALERT_SECONDS } from './types';

const SERVICE_START = 18.5 * 3600;
const MAX_STEP = 1 / 60; // real seconds
const PUBLISH_EVERY = 0.2; // real seconds
const THINK_EVERY = 0.05; // real seconds between staffing decisions
const MAX_ALERTS = 40;

const WALK_SPEED = 1.25; // m/s, before the clock-speed factor
const FOLLOW_GAP = 0.6; // walking seconds between guests of one party
const START_COST = 0.6; // walking seconds lost to turning, speeding up and slowing down

const WAITERS = 3;
const WIPE_ESTIMATE = 30;

// ---- Internal records ---------------------------------------------------------------------------

/** A person plus the walking state the outside world does not need. */
interface Agent {
  p: Person;
  path: number[];
  leg: number; // index of the next path point, counted in points
  left: number; // metres still to walk
  moving: boolean;
  delay: number; // walking seconds before setting off
  velocity: number;
  pace: number; // personal speed factor
  side: number; // how far right of the aisle's middle this person keeps
  faceTo: number; // heading to turn to when standing
  phase: number; // offset for the detector confidence wobble
  stuck: number;
  goal: Place;
  known: Map<number, number>; // distances from where this person is standing, by aisle point
  party: Party | null;
  /** Guests only. */
  step: 'line' | 'toSeat' | 'settling' | 'seated' | 'leaving' | 'gone' | 'staff';
  seat: number; // index into SEATS
}

type PartyPhase = 'line' | 'toTable' | 'seated' | 'leaving';

interface Party {
  id: string;
  size: number;
  members: Agent[];
  phase: PartyPhase;
  q: QueueParty;
  table: Desk | null; // booked or in use
  calledAt: number; // when a table was booked for them
  hostDelay: number;
  host: Staff | null;
  leaveAt: number;
  meal: number;
  noise: number;
}

/** A table: its public state plus the plan behind it. */
interface Desk {
  index: number;
  def: TableDef;
  s: TableState;
  party: Party | null;
  greetAfter: number; // planned seconds from sitting down to first visit
  cleanAfter: number; // planned seconds from leaving to the busser starting
  nextVisit: number;
  waiter: Staff | null;
  cleaner: Staff | null;
  cleanedAt: number;
  waitAlert: Alert | null;
  dirtyAlert: Alert | null;
  readyAlert: Alert | null;
}

type Job = 'greet' | 'visit' | 'clean' | 'escort';
type StaffPhase = 'idle' | 'back' | 'go' | 'hold' | 'work' | 'lead';

interface Staff {
  a: Agent;
  role: PersonRole;
  home: Place;
  homeHeading: number;
  phase: StaffPhase;
  job: Job | null;
  desk: Desk | null;
  party: Party | null;
  rush: boolean; // asked for by hand: act on arrival
  held: number; // walking seconds spent waiting beside the table
  workSim: number;
  workReal: number;
}

/** Where the guests of a party stand around their place in line, and how far each place shifts to clear the bench. */
const MEMBER_SPOTS: ReadonlyArray<readonly [number, number]> = [
  [0, 0.26], [-0.03, -0.27], [-0.5, 0.24], [-0.52, -0.28], [-0.97, 0.22], [-0.96, -0.3],
];

const LINE_SHIFT = [-0.1, 0.1, 0.26, 0.26];

/** Guests of one party walk two abreast: one near the middle of the aisle, one further right. */
const PAIR_SIDES = [0.22, 0.04];

const SIZE_WEIGHTS = [0.07, 0.36, 0.13, 0.29, 0.08, 0.07];

const DESK_SEATS: number[][] = TABLES.map((t) =>
  SEATS.flatMap((s, i) => (s.tableId === t.id ? [i] : [])),
);

const TAU = Math.PI * 2;
function angleGap(from: number, to: number): number {
  let d = (to - from) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ---- The simulation -----------------------------------------------------------------------------

export function createSim(options: SimOptions = {}): Sim {
  const seed = options.seed ?? 7;
  const prefill = options.prefill ?? true;
  const cleanSpeed = (v: number) => (Number.isFinite(v) ? clamp(v, 0.25, 60) : 20);

  const stats: SimStats = {
    free: 0, seated: 0, dirty: 0, guests: 0, avgGreetSeconds: 0, avgTurnoverSeconds: 0, partiesSeated: 0,
  };
  const state: SimState = {
    time: 0,
    clock: SERVICE_START,
    running: true,
    speed: cleanSpeed(options.speed ?? 20),
    tables: TABLES.map((t) => ({
      id: t.id, status: 'free', partyId: null, partySize: 0, seatedAt: null, greetedAt: null, dirtySince: null,
      timer: 0, freeIn: 0,
    })),
    people: [],
    queue: [],
    alerts: [],
    stats,
  };

  let rng = createRng(seed);
  let lateGreet = createBag(rng, 4);
  let lateClean = createBag(rng, 4);

  const agents: Agent[] = []; // same order as state.people
  const line: Party[] = []; // same order as state.queue
  const diners: Party[] = []; // walking to a table, seated or leaving
  const desks: Desk[] = TABLES.map((def, index) => ({
    index, def, s: state.tables[index], party: null, greetAfter: 0, cleanAfter: 0, nextVisit: Infinity,
    waiter: null, cleaner: null, cleanedAt: -Infinity, waitAlert: null, dirtyAlert: null, readyAlert: null,
  }));
  /** Table ids in the order guests should be offered them: smallest first. */
  const bySize = [...desks].sort((a, b) => a.def.seats - b.def.seats || a.index - b.index);
  const waiters: Staff[] = [];
  let busser!: Staff;
  let host!: Staff;

  /** Tables promised to a party in line, as of the last refresh. */
  const taken = new Set<string>();
  const greetLog: number[] = [];
  const turnLog: number[] = [];
  let nextGuest = 1;
  let nextParty = 1;
  let nextAlert = 1;
  let nextArrival = 0;
  let crowd = 9; // how many busy tables the evening is aiming for right now
  let crowdUntil = 0;
  let lineGoal = 1; // how many parties may be left waiting for the right table
  let realTime = 0;
  let sinceThink = 0;
  let sincePublish = 0;
  let changed = false; // something worth telling the UI at once

  // ---- Time and distance ----

  const pace = () => clamp(state.speed, 1, 2.5);
  /** Sim seconds it takes to walk this many metres at the current clock speed. */
  const walkTime = (metres: number) => ((metres / WALK_SPEED + START_COST) * state.speed) / pace();
  function lengthTo(a: Agent, to: Place): number {
    if (a.moving) return walkLength(a.p.x, a.p.z, to);
    let len = a.known.get(to.node);
    if (len === undefined) a.known.set(to.node, (len = walkLength(a.p.x, a.p.z, to)));
    return len;
  }
  const eta = (a: Agent, to: Place) => walkTime(lengthTo(a, to));

  // ---- People ----

  function addAgent(id: string, role: PersonRole, x: number, z: number, heading: number, party: Party | null): Agent {
    const a: Agent = {
      p: {
        id, role, partyId: party ? party.id : null, x, z, heading, pose: 'stand', look: rng.next(), confidence: 0.94,
      },
      path: [], leg: 0, left: 0, moving: false, delay: 0, velocity: 0,
      pace: rng.range(0.94, 1.06),
      side: rng.range(0.05, 0.2),
      faceTo: heading,
      phase: rng.range(0, TAU),
      stuck: 0,
      goal: { x, z, node: 0 },
      known: new Map(),
      party,
      step: party ? 'line' : 'staff',
      seat: -1,
    };
    agents.push(a);
    state.people.push(a.p);
    return a;
  }

  function walkTo(a: Agent, to: Place, faceTo: number, delay = 0): void {
    a.goal = to;
    a.faceTo = faceTo;
    a.delay = delay;
    a.stuck = 0;
    a.known.clear();
    a.moving = true;
    if (delay > 0 && a.p.pose !== 'sit') a.p.pose = 'stand';
    planPath(a.p.x, a.p.z, to, a.side, a.path);
    a.leg = 0;
    measure(a);
  }

  function measure(a: Agent): void {
    let x = a.p.x;
    let z = a.p.z;
    let sum = 0;
    for (let i = a.leg * 2; i < a.path.length; i += 2) {
      sum += Math.hypot(a.path[i] - x, a.path[i + 1] - z);
      x = a.path[i];
      z = a.path[i + 1];
    }
    a.left = sum;
  }

  function turn(a: Agent, to: number, dt: number, rate: number): number {
    const gap = angleGap(a.p.heading, to);
    a.p.heading += gap * (1 - Math.exp(-rate * dt));
    if (a.p.heading > Math.PI) a.p.heading -= TAU;
    else if (a.p.heading < -Math.PI) a.p.heading += TAU;
    return Math.abs(angleGap(a.p.heading, to));
  }

  /** Slow down behind someone walking the same way, never to a stop. */
  function crowding(a: Agent): number {
    const fx = Math.sin(a.p.heading);
    const fz = Math.cos(a.p.heading);
    for (const b of agents) {
      if (b === a || !b.moving || b.delay > 0) continue;
      const dx = b.p.x - a.p.x;
      const dz = b.p.z - a.p.z;
      if (dx > 0.55 || dx < -0.55 || dz > 0.55 || dz < -0.55) continue;
      if (dx * fx + dz * fz < 0.12) continue;
      if (Math.sin(b.p.heading) * fx + Math.cos(b.p.heading) * fz > 0.6) return 0.55;
    }
    return 1;
  }

  /** Move one person along their path. dt is walking seconds. */
  function walk(a: Agent, dt: number): void {
    if (a.delay > 0) {
      a.delay -= dt;
      return;
    }
    const p = a.p;
    if (p.pose !== 'walk') p.pose = 'walk';
    a.stuck += dt;
    if (!Number.isFinite(p.x + p.z + p.heading) || a.stuck > 45) {
      // Watchdog: no walk in this room takes that long. Put them where they were going.
      p.x = a.goal.x;
      p.z = a.goal.z;
      p.heading = a.faceTo;
      a.leg = a.path.length / 2;
      a.left = 0;
    }
    if (a.leg * 2 < a.path.length) {
      const want = Math.atan2(a.path[a.leg * 2] - p.x, a.path[a.leg * 2 + 1] - p.z);
      const gap = a.left > 0.02 ? turn(a, want, dt, 9) : 0;
      const top = WALK_SPEED * a.pace * crowding(a) * Math.max(0.2, Math.cos(Math.min(gap, 1.5)));
      const target = Math.min(top, 0.35 + a.left * 2.4);
      a.velocity += clamp(target - a.velocity, -6 * dt, 3.5 * dt);
      let go = Math.max(0.05, a.velocity) * dt;
      while (go > 0 && a.leg * 2 < a.path.length) {
        const tx = a.path[a.leg * 2];
        const tz = a.path[a.leg * 2 + 1];
        const d = Math.hypot(tx - p.x, tz - p.z);
        if (d <= go) {
          p.x = tx;
          p.z = tz;
          go -= d;
          a.left -= d;
          a.leg++;
        } else {
          p.x += ((tx - p.x) / d) * go;
          p.z += ((tz - p.z) / d) * go;
          a.left -= go;
          go = 0;
        }
      }
    }
    if (a.leg * 2 >= a.path.length) {
      a.moving = false;
      a.velocity = 0;
      a.left = 0;
      p.pose = 'stand';
      if (a.step === 'toSeat') a.step = 'settling';
      else if (a.step === 'leaving') a.step = 'gone';
    }
  }

  function updatePeople(dt: number): void {
    for (const a of agents) {
      const p = a.p;
      p.confidence = clamp(
        0.935 + 0.035 * Math.sin(realTime * 0.31 + a.phase) + 0.018 * Math.sin(realTime * 0.83 + a.phase * 2.3), 0.86, 0.99,
      );
      if (a.moving) {
        walk(a, dt);
      } else if (a.step === 'settling') {
        if (turn(a, a.faceTo, dt, 10) < 0.05) sitDown(a);
      } else if (a.step !== 'seated') {
        turn(a, a.faceTo, dt, 7);
      }
    }
    for (let i = agents.length - 1; i >= 0; i--) {
      const a = agents[i];
      if (a.step !== 'gone') continue;
      agents.splice(i, 1);
      state.people.splice(i, 1);
      const party = a.party!;
      party.members.splice(party.members.indexOf(a), 1);
      if (party.members.length === 0) diners.splice(diners.indexOf(party), 1);
    }
  }

  // ---- Alerts ----

  function raise(kind: AlertKind, desk: Desk, title: string, detail: string): Alert {
    const alert: Alert = {
      id: `a${nextAlert++}`, kind, tableId: desk.def.id, raisedAt: state.time, resolvedAt: null, title, detail,
    };
    state.alerts.unshift(alert);
    if (state.alerts.length > MAX_ALERTS) {
      let drop = state.alerts.length - 1;
      while (drop > 0 && state.alerts[drop].resolvedAt === null) drop--;
      state.alerts.splice(drop, 1);
    }
    changed = true;
    return alert;
  }

  function resolve(alert: Alert | null): null {
    if (alert && alert.resolvedAt === null) {
      alert.resolvedAt = state.time;
      changed = true;
    }
    return null;
  }

  // ---- Parties ----

  function drawSize(): number {
    let r = rng.next();
    for (let i = 0; i < SIZE_WEIGHTS.length; i++) {
      r -= SIZE_WEIGHTS[i];
      if (r <= 0) return i + 1;
    }
    return 2;
  }

  function makeParty(size: number, arrivedAt: number): Party {
    const id = `p${nextParty++}`;
    return {
      id, size, members: [], phase: 'line',
      q: { id, size, arrivedAt, waited: Math.max(0, state.time - arrivedAt), suggestedTableId: null, suggestedIn: 0 },
      table: null, calledAt: 0, hostDelay: 0, host: null, leaveAt: Infinity,
      meal: rng.range(24, 42) * 60 + size * 75,
      noise: rng.range(-0.22, 0.22),
    };
  }

  function linePlace(spot: number, member: number): Place {
    const base = QUEUE_PLACES[spot];
    const [dx, dz] = MEMBER_SPOTS[member];
    return { x: base.x + LINE_SHIFT[spot] + dx, z: base.z + dz, node: base.node };
  }

  const lineHeading = (place: Place) => Math.atan2(HOST_STAND.x - place.x, HOST_STAND.z - place.z);

  function arrive(size: number): void {
    const party = makeParty(size, state.time);
    const spot = line.length;
    for (let i = 0; i < size; i++) {
      const x = SPAWN.x + (i % 2 ? 0.26 : -0.2);
      const z = SPAWN.z + Math.floor(i / 2) * 0.55 + (i % 2 ? 0.2 : 0);
      const a = addAgent(`g${nextGuest++}`, 'guest', x, z, Math.PI, party);
      const place = linePlace(spot, i);
      party.members.push(a);
      a.side = PAIR_SIDES[i % 2] + rng.range(-0.03, 0.03);
      walkTo(a, place, lineHeading(place), i * 0.42);
    }
    line.push(party);
    state.queue.push(party.q);
    changed = true;
  }

  /** The line moves up after somebody was taken to a table. */
  function closeRanks(from: number): void {
    for (let i = from; i < line.length; i++) {
      line[i].members.forEach((a, k) => {
        const place = linePlace(i, k);
        walkTo(a, place, lineHeading(place), a.moving ? 0 : 0.4 + k * 0.25);
      });
    }
  }

  const inLine = (party: Party) => {
    const lead = party.members[0];
    return !lead.moving || lead.left < 0.6;
  };

  function planTable(desk: Desk): void {
    desk.greetAfter = lateGreet() ? WAITER_ALERT_SECONDS + rng.range(32, 115) : rng.range(95, 225);
    desk.cleanAfter = lateClean() ? DIRTY_ALERT_SECONDS + rng.range(32, 115) : rng.range(6, 18);
  }

  /** Six-tops are kept for a party that needs one, if there is one in line. */
  const largeWaiting = () => line.some((p) => !p.table && p.size > 4);
  const suits = (desk: Desk, size: number, large: boolean) => desk.def.seats >= size && (size > 4 || !large || desk.def.seats < 6);

  /** Book the smallest clean table for each party in line, first come first served. */
  function offerTables(): void {
    for (const party of line) {
      if (party.table || !inLine(party)) continue;
      const large = largeWaiting();
      const desk = bySize.find((d) => d.s.status === 'free' && !d.party && suits(d, party.size, large));
      if (!desk) continue;
      party.table = desk;
      desk.party = party;
      party.calledAt = state.time;
      party.hostDelay = rng.range(10, 28);
      planTable(desk);
      if (state.time - desk.cleanedAt < 90 && !desk.readyAlert) {
        desk.readyAlert = raise(
          'table-ready', desk, `${tableName(desk.def.id)} is ready`,
          `Seat the party of ${party.size} at the door`,
        );
      }
    }
  }

  function startSeating(party: Party, hostLeads: boolean): void {
    const desk = party.table!;
    const at = line.indexOf(party);
    line.splice(at, 1);
    state.queue.splice(at, 1);
    diners.push(party);
    party.phase = 'toTable';
    party.members.forEach((a, i) => {
      a.seat = DESK_SEATS[desk.index][i];
      a.step = 'toSeat';
      walkTo(a, SEAT_PLACES[a.seat], SEATS[a.seat].heading, (hostLeads ? 0.7 : 0.1) + i * FOLLOW_GAP);
    });
    closeRanks(at);
    changed = true;
  }

  function sitDown(a: Agent): void {
    const seat = SEATS[a.seat];
    a.step = 'seated';
    a.p.pose = 'sit';
    a.p.x = seat.x;
    a.p.z = seat.z;
    a.p.heading = seat.heading;
    const party = a.party!;
    if (party.phase === 'toTable') takeTable(party, state.time);
  }

  function takeTable(party: Party, at: number): void {
    const desk = party.table!;
    party.phase = 'seated';
    party.leaveAt = at + party.meal;
    desk.s.status = 'waiting';
    desk.s.partyId = party.id;
    desk.s.partySize = party.size;
    desk.s.seatedAt = at;
    desk.readyAlert = resolve(desk.readyAlert);
    stats.partiesSeated++;
    changed = true;
  }

  const riseTime = (party: Party) => (((party.size - 1) * FOLLOW_GAP + 0.2) * state.speed) / pace();

  function standUp(party: Party): void {
    party.phase = 'leaving';
    // They file out one after another.
    party.members.forEach((a, i) => {
      a.step = 'leaving';
      walkTo(a, EXIT, 0, 0.15 + i * FOLLOW_GAP);
    });
  }

  function vacate(desk: Desk): void {
    const s = desk.s;
    // Nobody served them, so the table is still laid as it was. Only a used table needs clearing.
    const used = s.status === 'served';
    s.status = used ? 'dirty' : 'free';
    s.partyId = null;
    s.partySize = 0;
    s.seatedAt = null;
    s.greetedAt = null;
    s.dirtySince = used ? state.time : null;
    s.timer = 0;
    desk.party!.table = null;
    desk.party = null;
    desk.nextVisit = Infinity;
    desk.waitAlert = resolve(desk.waitAlert);
    if (desk.waiter) release(desk.waiter);
    if (!used && desk.cleaner) release(desk.cleaner);
    changed = true;
  }

  // ---- Staff ----

  const face = (place: Place, desk: Desk) => Math.atan2(desk.def.x - place.x, desk.def.z - place.z);
  const spotFor = (job: Job, desk: Desk) => SERVICE_PLACES[desk.index][job === 'clean' || job === 'escort' ? 1 : 0];
  /** Not needed right now. Someone on a routine round can be called away until they reach the table. */
  const unassigned = (w: Staff) => w.phase === 'idle' || w.phase === 'back';
  const available = (w: Staff) => unassigned(w) || (w.phase === 'go' && w.job === 'visit' && !w.rush);

  function release(w: Staff): void {
    const desk = w.desk;
    if (desk) {
      if (desk.waiter === w) desk.waiter = null;
      if (desk.cleaner === w) desk.cleaner = null;
    }
    w.desk = null;
    w.party = null;
    w.job = null;
    w.rush = false;
    w.held = 0;
    w.phase = 'back';
    walkTo(w.a, w.home, w.homeHeading, 0.1);
  }

  function assign(w: Staff, job: Job, desk: Desk, rush: boolean): void {
    if (w.desk) {
      if (w.desk.waiter === w) w.desk.waiter = null;
      if (w.desk.cleaner === w) w.desk.cleaner = null;
    }
    w.job = job;
    w.desk = desk;
    w.party = null;
    w.rush = rush;
    w.held = 0;
    w.phase = 'go';
    if (job === 'clean') desk.cleaner = w;
    else desk.waiter = w;
    const spot = spotFor(job, desk);
    walkTo(w.a, spot, face(spot, desk));
  }

  function startWork(w: Staff, minSim: number, maxSim: number, minReal: number): void {
    w.phase = 'work';
    w.workSim = rng.range(minSim, maxSim);
    w.workReal = minReal;
    w.a.p.pose = w.job === 'clean' ? 'wipe' : 'serve';
    const spot = spotFor(w.job!, w.desk!);
    w.a.faceTo = face(spot, w.desk!);
  }

  function greet(desk: Desk): void {
    const s = desk.s;
    s.status = 'served';
    s.greetedAt = state.time;
    log(greetLog, state.time - s.seatedAt!);
    desk.waitAlert = resolve(desk.waitAlert);
    desk.nextVisit = state.time + rng.range(5, 11) * 60;
    // However long the wait was, nobody eats in under a quarter of an hour.
    desk.party!.leaveAt = Math.max(desk.party!.leaveAt, state.time + 15 * 60);
    changed = true;
  }

  function finishCleaning(desk: Desk): void {
    const s = desk.s;
    log(turnLog, state.time - s.dirtySince!);
    s.status = 'free';
    s.dirtySince = null;
    s.timer = 0;
    s.freeIn = 0;
    desk.cleanedAt = state.time;
    desk.dirtyAlert = resolve(desk.dirtyAlert);
    changed = true;
    offerTables();
  }

  function log(list: number[], value: number): void {
    list.push(value);
    if (list.length > 16) list.shift();
  }

  /** Standing beside the table: act now, wait a moment, or give up and come back later. */
  function holdAtTable(w: Staff, dtWalk: number): void {
    const desk = w.desk!;
    const s = desk.s;
    w.held += dtWalk;
    let dueIn: number;
    if (w.job === 'clean') {
      if (s.status === 'dirty') {
        dueIn = w.rush ? 0 : desk.cleanAfter - s.timer;
        if (dueIn <= 0) {
          startWork(w, 24, 34, 0.45);
          return;
        }
      } else if (desk.party) {
        dueIn = desk.party.phase === 'leaving' ? 1 : desk.party.leaveAt - state.time;
      } else {
        release(w);
        return;
      }
    } else if (desk.party && desk.party.phase === 'leaving') {
      release(w);
      return;
    } else if (s.status === 'waiting') {
      dueIn = w.rush ? 0 : desk.greetAfter - s.timer;
      if (dueIn <= 0) {
        greet(desk);
        startWork(w, 32, 55, 1.1);
        return;
      }
    } else if (s.status === 'served') {
      desk.nextVisit = state.time + rng.range(7, 14) * 60;
      startWork(w, 20, 38, 0.9);
      return;
    } else if (desk.party) {
      dueIn = 1; // guests are still walking over
    } else {
      release(w);
      return;
    }
    // The clock was slowed down while they were on their way, so there is time to do something else.
    if (dueIn / state.speed > 6 || w.held > 40) release(w);
  }

  function updateStaff(w: Staff, dtSim: number, dtReal: number, dtWalk: number): void {
    switch (w.phase) {
      case 'idle':
        break;
      case 'back':
        if (!w.a.moving) w.phase = 'idle';
        break;
      case 'go':
        if (w.job === 'escort') {
          const party = w.party!;
          if (party.phase !== 'line' || !party.table) release(w);
          else if (!w.a.moving || w.a.left < 0.35) {
            startSeating(party, true);
            const spot = spotFor('escort', party.table);
            walkTo(w.a, spot, face(spot, party.table), 0.1);
            w.phase = 'lead';
          }
        } else if (w.job === 'visit' && (w.desk!.s.status !== 'served' || w.desk!.party!.phase === 'leaving')) {
          release(w);
        } else if (!w.a.moving) {
          w.phase = 'hold';
          holdAtTable(w, 0);
        }
        break;
      case 'lead':
        if (!w.a.moving) {
          w.held += dtWalk;
          if (w.held > 0.5) release(w);
        }
        break;
      case 'hold':
        holdAtTable(w, dtWalk);
        break;
      case 'work':
        w.workSim -= dtSim;
        w.workReal -= dtReal;
        if (w.workSim <= 0 && w.workReal <= 0) {
          if (w.job === 'clean') finishCleaning(w.desk!);
          release(w);
        }
        break;
    }
  }

  function nearest(staff: Staff[], to: Place, can = available): Staff | null {
    let best: Staff | null = null;
    let bestLen = Infinity;
    for (const w of staff) {
      if (!can(w)) continue;
      const len = lengthTo(w.a, to);
      if (len < bestLen) {
        best = w;
        bestLen = len;
      }
    }
    return best;
  }

  /** Send people early enough that they arrive when the plan says, whatever the clock speed. */
  function planStaff(): void {
    const horizon = walkTime(26);
    const slack = 0.35 * state.speed;

    // First visits, most urgent first.
    let greetSoon = false;
    for (let round = 0; round < WAITERS; round++) {
      let next: Desk | null = null;
      let due = Infinity;
      for (const d of desks) {
        if (d.waiter && !(d.waiter.phase === 'go' && d.waiter.job === 'visit')) continue;
        let at: number;
        if (d.s.status === 'waiting' && d.party!.phase === 'seated') at = d.s.seatedAt! + d.greetAfter;
        else if (d.party && d.party.phase === 'toTable') {
          const lead = d.party.members[0];
          at = state.time + ((lead.left / WALK_SPEED + 0.4 + Math.max(0, lead.delay)) * state.speed) / pace() + d.greetAfter;
        } else continue;
        if (at < due) {
          due = at;
          next = d;
        }
      }
      if (!next || due - state.time > horizon) break;
      greetSoon = true;
      const spot = spotFor('greet', next);
      const w = nearest(waiters, spot);
      if (!w || state.time + eta(w.a, spot) + slack < due) break;
      assign(w, 'greet', next, false);
    }

    // Clearing, by the busser if possible and by a waiter with nothing else to do otherwise.
    for (let round = 0; round < 2; round++) {
      let next: Desk | null = null;
      let due = Infinity;
      for (const d of desks) {
        if (d.cleaner) continue;
        let at: number;
        if (d.s.status === 'dirty') at = d.s.dirtySince! + d.cleanAfter;
        else if (d.party && d.party.phase === 'leaving' && d.s.status === 'served') at = state.time + d.cleanAfter;
        else if (d.s.status === 'served') at = d.party!.leaveAt + riseTime(d.party!) + d.cleanAfter;
        else continue;
        if (at < due) {
          due = at;
          next = d;
        }
      }
      if (!next || due - state.time > horizon) break;
      const spot = spotFor('clean', next);
      if (available(busser)) {
        if (state.time + eta(busser.a, spot) + slack < due) break;
        assign(busser, 'clean', next, false);
      } else {
        const free = waiters.reduce((n, w) => n + (available(w) ? 1 : 0), 0);
        const w = nearest(waiters, spot);
        if (!w || free < 2 || state.time + eta(w.a, spot) + slack < due) break;
        assign(w, 'clean', next, false);
      }
    }

    // Routine rounds, only when enough waiters are around for new guests.
    const idle = waiters.reduce((n, w) => n + (unassigned(w) ? 1 : 0), 0);
    if (idle >= (greetSoon || state.speed > 30 ? 3 : 2)) {
      let next: Desk | null = null;
      for (const d of desks) {
        if (d.s.status !== 'served' || d.waiter || d.party!.phase !== 'seated') continue;
        if (d.nextVisit > state.time || d.party!.leaveAt - state.time < 150) continue;
        if (!next || d.nextVisit < next.nextVisit) next = d;
      }
      const w = next && nearest(waiters, spotFor('visit', next), unassigned);
      if (next && w) assign(w, 'visit', next, false);
    }
  }

  function planDoor(): void {
    offerTables();
    for (const party of line) {
      if (!party.table || party.host) continue;
      const waited = state.time - party.calledAt;
      if (waited < party.hostDelay) continue;
      const base = QUEUE_PLACES[line.indexOf(party)];
      const pickUp = { x: -6.05, z: base.z, node: base.node };
      if (unassigned(host) && eta(host.a, pickUp) < Math.max(100, state.speed * 2.2)) {
        party.host = host;
        host.job = 'escort';
        host.party = party;
        host.phase = 'go';
        host.held = 0;
        walkTo(host.a, pickUp, -Math.PI / 2);
        break;
      }
      // The host is out on the floor: after a while they wave the party through.
      if (waited > Math.max(80, state.speed * 1.2)) {
        startSeating(party, false);
        break;
      }
    }
  }

  // ---- Arrivals ----

  /** Is there a table for them within a wait people accept, that nobody in line is counting on? */
  const soonFree = (size: number) =>
    desks.some((d) => d.def.seats >= size && d.s.freeIn > 0 && d.s.freeIn < 14 * 60 && !taken.has(d.def.id));

  function planArrivals(): void {
    if (state.time >= crowdUntil) {
      crowd = rng.range(8.3, 10);
      lineGoal = rng.pick([0, 1, 1, 2]);
      crowdUntil = state.time + rng.range(8, 18) * 60;
    }
    if (state.time < nextArrival) return;
    let busy = 0;
    let room = 0; // seats at the largest table that is free and not promised to anyone
    for (const d of desks) {
      if (d.party) busy++;
      else if (d.s.status === 'free' && !taken.has(d.def.id)) room = Math.max(room, d.def.seats);
    }
    let blocked = 0; // parties that have to wait for a table
    for (const party of line) {
      if (party.table) continue;
      if (party.size > room) blocked++;
      else busy++;
    }
    nextArrival = state.time + rng.range(0.7, 2.4) * 60;
    if (line.length >= 3) return;
    let size = drawSize();
    if (busy < crowd && room > 0) {
      // A table is free: mostly people who can have it, or the line would silt up with large parties.
      if (size > room && (blocked >= lineGoal || !soonFree(size))) {
        while (size > room) size = drawSize();
      }
    } else if (blocked < lineGoal) {
      if (size <= room) size = room < 4 ? rng.int(3, 4) : rng.int(5, 6);
      if (size <= room || !soonFree(size)) return;
      nextArrival += rng.range(1, 3) * 60;
    } else return;
    arrive(size);
  }

  // ---- Tables: timers, alerts, predictions ----

  function updateTables(): void {
    const now = state.time;
    for (const d of desks) {
      const s = d.s;
      const party = d.party;
      if (s.status === 'waiting' || s.status === 'served') {
        s.timer = now - s.seatedAt!;
        if (s.status === 'waiting' && s.timer >= WAITER_ALERT_SECONDS && !d.waitAlert) {
          d.waitAlert = raise(
            'no-waiter', d, `${tableName(s.id)} has waited 5 min`, `Party of ${s.partySize}, no waiter yet`,
          );
        }
        if (party!.phase === 'seated' && now >= party!.leaveAt && s.status === 'served') standUp(party!);
        if (party!.phase === 'leaving' && party!.members.every((a) => a.p.pose !== 'sit')) vacate(d);
      } else if (s.status === 'dirty') {
        s.timer = now - s.dirtySince!;
        // No alert when somebody is already wiping it down.
        const atWork = d.cleaner !== null && d.cleaner.phase === 'work';
        if (s.timer >= DIRTY_ALERT_SECONDS && !d.dirtyAlert && !atWork) {
          d.dirtyAlert = raise('needs-cleaning', d, `${tableName(s.id)} needs clearing`, 'Guests left 1 min ago');
        }
      }
    }
  }

  function predict(d: Desk): number {
    const s = d.s;
    if (s.status === 'free') return 0;
    const clean = 45;
    if (s.status === 'dirty') {
      const c = d.cleaner;
      if (c && c.phase === 'work') return Math.max(1, c.workSim, c.workReal * state.speed);
      if (c && c.phase === 'go') return walkTime(c.a.left) + WIPE_ESTIMATE;
      return Math.max(WIPE_ESTIMATE, clean + 25 - s.timer * 0.4);
    }
    const party = d.party!;
    const rise = riseTime(party);
    if (party.phase === 'leaving') return rise * 0.5 + (s.status === 'served' ? clean : 0);
    const left = Math.max(0, party.leaveAt - state.time);
    return left * (1 + party.noise * (left / party.meal)) + rise + clean;
  }

  /** The soonest table that fits, one table per party. */
  function suggest(): void {
    taken.clear();
    const large = largeWaiting();
    for (const party of line) {
      party.q.waited = state.time - party.q.arrivedAt;
      if (party.table) taken.add(party.table.def.id);
    }
    for (const party of line) {
      const q = party.q;
      if (party.table) {
        q.suggestedTableId = party.table.def.id;
        q.suggestedIn = 0;
        continue;
      }
      let best: Desk | null = null;
      let kept: Desk | null = null;
      for (const d of bySize) {
        if (!suits(d, party.size, large) || taken.has(d.def.id)) continue;
        // Booked for a party that is on its way to it: not coming free any time soon.
        if (d.party && d.s.status === 'free') continue;
        if (!best || d.s.freeIn < best.s.freeIn) best = d;
        if (d.def.id === q.suggestedTableId) kept = d;
      }
      // Do not flip between two tables that are about equally soon.
      if (best && kept && best.s.freeIn > 0 && kept.s.freeIn < best.s.freeIn + 60) best = kept;
      q.suggestedTableId = best ? best.def.id : null;
      q.suggestedIn = best ? best.s.freeIn : 0;
      if (best) taken.add(best.def.id);
    }
  }

  const mean = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);

  function refresh(): void {
    stats.free = 0;
    stats.seated = 0;
    stats.dirty = 0;
    stats.guests = 0;
    for (const d of desks) {
      const s = d.s;
      s.freeIn = predict(d);
      if (s.status === 'free') stats.free++;
      else if (s.status === 'dirty') stats.dirty++;
      else {
        stats.seated++;
        stats.guests += s.partySize;
      }
    }
    stats.avgGreetSeconds = mean(greetLog);
    stats.avgTurnoverSeconds = mean(turnLog);
    suggest();
  }

  // ---- Publishing ----

  let version = 0;
  const listeners = new Set<{ fn: () => void }>();
  function publish(): void {
    refresh();
    sincePublish = 0;
    changed = false;
    version++;
    for (const l of listeners) l.fn();
  }

  // ---- Opening scene ----

  function clear(): void {
    rng = createRng(seed);
    lateGreet = createBag(rng, 4);
    lateClean = createBag(rng, 4);
    agents.length = line.length = diners.length = waiters.length = greetLog.length = turnLog.length = 0;
    state.people.length = state.queue.length = state.alerts.length = 0;
    state.time = 0;
    state.clock = SERVICE_START;
    stats.partiesSeated = 0;
    nextGuest = nextParty = nextAlert = 1;
    realTime = sinceThink = sincePublish = 0;
    crowd = 10;
    crowdUntil = 12 * 60;
    lineGoal = 2;
    for (const d of desks) {
      Object.assign(d.s, {
        status: 'free', partyId: null, partySize: 0, seatedAt: null, greetedAt: null, dirtySince: null, timer: 0, freeIn: 0,
      });
      d.party = d.waiter = d.cleaner = d.waitAlert = d.dirtyAlert = d.readyAlert = null;
      d.greetAfter = d.cleanAfter = 0;
      d.nextVisit = Infinity;
      d.cleanedAt = -Infinity;
    }
  }

  function hire(id: string, role: PersonRole, home: Place, homeHeading: number): Staff {
    return {
      a: addAgent(id, role, home.x, home.z, homeHeading, null),
      role, home, homeHeading, phase: 'idle', job: null, desk: null, party: null, rush: false, held: 0, workSim: 0, workReal: 0,
    };
  }

  /** Put a staff member straight to work at a table, for the opening scene. */
  function placeAt(w: Staff, job: Job, desk: Desk, workSim: number): void {
    const spot = spotFor(job, desk);
    w.job = job;
    w.desk = desk;
    if (job === 'clean') desk.cleaner = w;
    else desk.waiter = w;
    w.phase = 'work';
    w.workSim = workSim;
    w.workReal = 0.8;
    w.a.p.x = spot.x;
    w.a.p.z = spot.z;
    w.a.p.heading = w.a.faceTo = face(spot, desk);
    w.a.p.pose = job === 'clean' ? 'wipe' : 'serve';
  }

  function seatNow(desk: Desk, size: number, ago: number, greetedAfter: number | null): void {
    const party = makeParty(size, -ago - rng.range(60, 400));
    party.table = desk;
    desk.party = party;
    planTable(desk);
    diners.push(party);
    for (let i = 0; i < size; i++) {
      const seat = SEATS[DESK_SEATS[desk.index][i]];
      const a = addAgent(`g${nextGuest++}`, 'guest', seat.x, seat.z, seat.heading, party);
      a.seat = DESK_SEATS[desk.index][i];
      a.step = 'seated';
      a.side = PAIR_SIDES[i % 2];
      a.p.pose = 'sit';
      party.members.push(a);
    }
    takeTable(party, -ago);
    if (greetedAfter !== null) {
      desk.s.status = 'served';
      desk.s.greetedAt = -ago + greetedAfter;
      desk.nextVisit = rng.range(0.5, 8) * 60;
    }
    desk.s.timer = ago;
  }

  function openMidService(): void {
    const twos = rng.shuffle(desks.filter((d) => d.def.seats === 2));
    const fours = rng.shuffle(desks.filter((d) => d.def.seats === 4));
    const sixes = rng.shuffle(desks.filter((d) => d.def.seats === 6));
    const fill = (d: Desk) => (d.def.seats === 2 ? rng.int(1, 4) > 1 ? 2 : 1 : d.def.seats === 4 ? rng.int(3, 4) : rng.int(5, 6));

    // Two two-tops stay free. The parties in line are too big for them.
    const dirty = fours[0];
    // One table is about to pass five minutes, one has only just sat down.
    seatNow(fours[1], fill(fours[1]), rng.range(228, 262), null);
    fours[1].greetAfter = WAITER_ALERT_SECONDS + rng.range(60, 110);
    seatNow(twos[2], fill(twos[2]), rng.range(35, 70), null);
    twos[2].greetAfter = rng.range(140, 210);

    // The rest are at different points of their meal: minutes until they leave.
    const minutesLeft = [3.4, 7, 12, 17, 23, 30];
    const seated = rng.shuffle([fours[2], fours[3], fours[4], fours[5], twos[3], sixes[0]]);
    if (seated[0].def.seats === 2) [seated[0], seated[1]] = [seated[1], seated[0]];
    seated.forEach((d, i) => {
      const left = (minutesLeft[i] + rng.range(-0.6, 0.6)) * 60;
      const total = rng.range(34, 43) * 60;
      seatNow(d, fill(d), total - left, rng.range(100, 220));
      d.party!.meal = total;
      d.party!.leaveAt = left;
    });
    // The first table to leave is cleared promptly, the second one is forgotten for a while.
    seated[0].cleanAfter = 12;
    seated[1].cleanAfter = DIRTY_ALERT_SECONDS + rng.range(60, 100);
    seatNow(sixes[1], fill(sixes[1]), 19 * 60, 190);
    sixes[1].party!.meal = 45 * 60;
    sixes[1].party!.leaveAt = 26 * 60;

    dirty.s.status = 'dirty';
    const since = rng.range(18, 26);
    dirty.s.dirtySince = -since;
    dirty.s.timer = since;
    placeAt(busser, 'clean', dirty, 24);
    placeAt(waiters[1], 'visit', seated[3], 26);

    for (const [size, ago] of [[4, rng.range(170, 260)], [3, rng.range(40, 90)]]) {
      const party = makeParty(size, -ago);
      const spot = line.length;
      for (let i = 0; i < size; i++) {
        const place = linePlace(spot, i);
        const a = addAgent(`g${nextGuest++}`, 'guest', place.x, place.z, lineHeading(place), party);
        a.side = PAIR_SIDES[i % 2];
        party.members.push(a);
      }
      line.push(party);
      state.queue.push(party.q);
    }
    nextArrival = rng.range(150, 260);

    // The averages of the hour before the demo starts.
    for (let i = 0; i < 8; i++) {
      greetLog.push(i % 4 === 1 ? rng.range(340, 400) : rng.range(110, 215));
      turnLog.push(i % 4 === 2 ? rng.range(125, 190) : rng.range(38, 56));
    }
    stats.partiesSeated = 21;
  }

  function open(): void {
    clear();
    for (let i = 0; i < WAITERS; i++) waiters.push(hire(`waiter-${i + 1}`, 'waiter', STAFF_PLACES[i], 0));
    busser = hire('busser-1', 'busser', STAFF_PLACES[3], 0);
    host = hire('host-1', 'host', HOST_PLACE, HOST_STAND.heading);
    nextArrival = 5;
    if (prefill) openMidService();
    refresh();
    changed = false;
  }

  // ---- Stepping ----

  function step(dt: number): void {
    const dtSim = dt * state.speed;
    const dtWalk = dt * pace();
    realTime += dt;
    state.time += dtSim;
    state.clock = SERVICE_START + state.time;
    updatePeople(dtWalk);
    updateTables();
    for (const w of waiters) updateStaff(w, dtSim, dt, dtWalk);
    updateStaff(busser, dtSim, dt, dtWalk);
    updateStaff(host, dtSim, dt, dtWalk);
    sinceThink += dt;
    if (sinceThink >= THINK_EVERY - 1e-9) {
      sinceThink = 0;
      planArrivals();
      planDoor();
      planStaff();
    }
  }

  open();

  return {
    state,
    tick(realDt) {
      if (!state.running || !(realDt > 0)) return;
      let left = Math.min(realDt, 60);
      const steps = Math.max(1, Math.ceil(left / MAX_STEP - 1e-6));
      const dt = left / steps;
      for (left = steps; left > 0; left--) step(dt);
      sincePublish += realDt;
      for (const party of line) party.q.waited = state.time - party.q.arrivedAt;
      if (changed || sincePublish >= PUBLISH_EVERY - 1e-9) publish();
    },
    setRunning(running) {
      if (state.running === running) return;
      state.running = running;
      publish();
    },
    setSpeed(speed) {
      state.speed = cleanSpeed(speed);
      publish();
    },
    sendWaiter(tableId) {
      const desk = desks.find((d) => d.def.id === tableId);
      if (!desk || !desk.party || desk.party.phase !== 'seated') return false;
      const s = desk.s.status;
      if (s !== 'waiting' && s !== 'served') return false;
      const job: Job = s === 'waiting' ? 'greet' : 'visit';
      const coming = desk.waiter;
      if (coming) {
        if (coming.phase === 'work' || coming.rush) return false;
        coming.rush = true;
        coming.job = job;
      } else {
        const w = nearest(waiters, spotFor(job, desk));
        if (!w) return false;
        assign(w, job, desk, true);
      }
      publish();
      return true;
    },
    sendBusser(tableId) {
      const desk = desks.find((d) => d.def.id === tableId);
      if (!desk || desk.s.status !== 'dirty') return false;
      const coming = desk.cleaner;
      if (coming) {
        if (coming.phase === 'work' || coming.rush) return false;
        coming.rush = true;
      } else {
        const w = available(busser) ? busser : nearest(waiters, spotFor('clean', desk));
        if (!w) return false;
        assign(w, 'clean', desk, true);
      }
      publish();
      return true;
    },
    addParty(size) {
      if (line.length >= QUEUE_SPOTS.length) return false;
      arrive(size !== undefined && Number.isFinite(size) ? clamp(Math.round(size), 1, 6) : drawSize());
      publish();
      return true;
    },
    finishTable(tableId) {
      const party = desks.find((d) => d.def.id === tableId)?.party;
      if (!party || party.phase !== 'seated') return false;
      party.leaveAt = state.time;
      standUp(party);
      publish();
      return true;
    },
    reset() {
      open();
      publish();
    },
    subscribe(fn) {
      const entry = { fn };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
    getVersion: () => version,
  };
}
