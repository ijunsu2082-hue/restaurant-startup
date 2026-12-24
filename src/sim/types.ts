/**
 * The contract between the simulation, the 3D scene and the UI.
 * World units are metres. x runs left to right, z runs from the back wall (-) to the front window (+), y is up.
 * Headings are radians around y; 0 faces +z, and forward = (sin h, 0, cos h).
 */

export type TableStatus =
  | 'free' // green: clean and ready
  | 'waiting' // red: guests are seated and no waiter has come yet
  | 'served' // red: guests are seated and a waiter has been
  | 'dirty'; // amber: guests left, not cleaned yet

export interface TableDef {
  id: string; // "T1" to "T12"
  seats: 2 | 4 | 6;
  x: number;
  z: number;
  shape: 'round' | 'square' | 'long';
  w: number; // size along x
  d: number; // size along z
  rotation: number; // radians around y
}

export interface SeatDef {
  tableId: string;
  index: number;
  x: number;
  z: number;
  heading: number; // faces the table
}

export interface TableState {
  id: string;
  status: TableStatus;
  partyId: string | null;
  partySize: number;
  seatedAt: number | null; // sim seconds
  greetedAt: number | null; // first waiter visit
  dirtySince: number | null;
  /** Seconds the current status-relevant timer has run: since seated (waiting/served) or since dirty. 0 when free. */
  timer: number;
  /** Predicted seconds until this table is clean and free. 0 when free now. */
  freeIn: number;
}

export type PersonRole = 'guest' | 'waiter' | 'busser' | 'host';
export type Pose = 'stand' | 'walk' | 'sit' | 'serve' | 'wipe';

export interface Person {
  id: string;
  role: PersonRole;
  partyId: string | null;
  x: number;
  z: number;
  heading: number;
  pose: Pose;
  /** Stable 0..1 seed for outfit, hair, height. */
  look: number;
  /** Simulated detector confidence, 0.86 to 0.99, changes slowly. */
  confidence: number;
}

export interface QueueParty {
  id: string;
  size: number;
  arrivedAt: number;
  waited: number;
  /** Table this party is expected to get, and in how many seconds. Null when nothing fits yet. */
  suggestedTableId: string | null;
  suggestedIn: number;
}

export type AlertKind = 'no-waiter' | 'needs-cleaning' | 'table-ready';

export interface Alert {
  id: string;
  kind: AlertKind;
  tableId: string;
  raisedAt: number;
  resolvedAt: number | null;
  title: string; // "Table 7 has waited 5 min"
  detail: string; // "Party of 4, no waiter yet"
}

export interface SimStats {
  free: number;
  seated: number;
  dirty: number;
  guests: number;
  avgGreetSeconds: number;
  avgTurnoverSeconds: number; // dirty to clean
  partiesSeated: number;
}

export interface SimState {
  /** Sim seconds since the demo service started. */
  time: number;
  /** Sim clock as seconds since midnight, for display. Service starts at 18:30. */
  clock: number;
  running: boolean;
  speed: number;
  tables: TableState[];
  people: Person[];
  queue: QueueParty[];
  /** Newest first. Active ones have resolvedAt null. At most 40 kept. */
  alerts: Alert[];
  stats: SimStats;
}

export interface Sim {
  /** Live, mutable snapshot. Read it every frame in the 3D scene; do not mutate it. */
  readonly state: SimState;
  /**
   * Advance by real seconds. Timers, meals and alerts run on sim time (realDt * speed).
   * People move at walking pace times clamp(speed, 1, 2.5) per REAL second, so a fast clock never looks like a cartoon.
   */
  tick(realDt: number): void;
  setRunning(running: boolean): void;
  setSpeed(speed: number): void;
  /** Demo controls. Each returns false when it cannot be done right now. */
  sendWaiter(tableId: string): boolean;
  sendBusser(tableId: string): boolean;
  /** Bring a new party to the entrance. */
  addParty(size?: number): boolean;
  /** Make a table's guests get up and leave now. */
  finishTable(tableId: string): boolean;
  reset(): void;
  /**
   * UI subscription. Fires at most about 5 times per real second, plus immediately on alerts and actions.
   * getVersion changes whenever subscribers should re-render (for useSyncExternalStore).
   */
  subscribe(fn: () => void): () => void;
  getVersion(): number;
}

export interface SimOptions {
  seed?: number;
  speed?: number;
  /** Start with a part-full room rather than an empty one. Default true. */
  prefill?: boolean;
}

/** Seconds a seated party may wait before the no-waiter alert fires. */
export const WAITER_ALERT_SECONDS = 5 * 60;
/** Seconds a table may stay dirty before the needs-cleaning alert fires. */
export const DIRTY_ALERT_SECONDS = 60;

export interface WeeklyReport {
  days: string[]; // Mon..Sun
  hours: number[]; // 11..22, start of each hour
  /** Guests served in that hour, guests[day][hour]. Tables turn, so this can exceed the seat count. */
  guests: number[][];
  /** Suggested waiters on the floor, staff[day][hour] */
  staff: number[][];
  /** What the made-up current rota has, rota[day][hour] */
  rota: number[][];
  avgGreetByDay: number[]; // seconds
}
