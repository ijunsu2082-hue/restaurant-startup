import { TABLES } from './layout';
import type { Sim, SimOptions, SimState } from './types';

// Stub: replaced by the simulation agent.
export function createSim(options: SimOptions = {}): Sim {
  const state: SimState = {
    time: 0, clock: 18.5 * 3600, running: true, speed: options.speed ?? 20,
    tables: TABLES.map((t) => ({ id: t.id, status: 'free', partyId: null, partySize: 0, seatedAt: null, greetedAt: null, dirtySince: null, timer: 0, freeIn: 0 })),
    people: [], queue: [], alerts: [],
    stats: { free: 12, seated: 0, dirty: 0, guests: 0, avgGreetSeconds: 0, avgTurnoverSeconds: 0, partiesSeated: 0 },
  };
  return {
    state, tick() {}, setRunning() {}, setSpeed() {}, sendWaiter: () => false, sendBusser: () => false,
    addParty: () => false, finishTable: () => false, reset() {}, subscribe: () => () => {}, getVersion: () => 0,
  };
}
