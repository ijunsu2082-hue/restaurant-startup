import { createSim } from './engine';
import type { Sim, SimOptions } from './types';

/** Shared by the tests: step a sim directly, without timers. */
export function run(options: SimOptions, simMinutes: number, each: (sim: Sim, dt: number) => void, dt = 1 / 30): Sim {
  const sim = createSim(options);
  const steps = Math.ceil((simMinutes * 60) / (sim.state.speed * dt));
  for (let i = 0; i < steps; i++) {
    sim.tick(dt);
    each(sim, dt);
  }
  return sim;
}

export function advance(sim: Sim, realSeconds: number, each?: () => void, dt = 1 / 30): void {
  for (let i = Math.ceil(realSeconds / dt); i > 0; i--) {
    sim.tick(dt);
    each?.();
  }
}

/** Step until something is true. Returns the real seconds it took, or fails. */
export function until(sim: Sim, done: () => boolean, maxRealSeconds: number, dt = 1 / 30): number {
  for (let t = 0; t <= maxRealSeconds; t += dt) {
    if (done()) return t;
    sim.tick(dt);
  }
  throw new Error(`Did not happen within ${maxRealSeconds} s`);
}

export const table = (sim: Sim, id: string) => sim.state.tables.find((t) => t.id === id)!;
export const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
