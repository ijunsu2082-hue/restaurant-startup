import { useEffect, useSyncExternalStore } from 'react';
import type { Sim, SimState } from './types';

/** Re-renders the component when the sim publishes, and returns the live state. */
export function useSimState(sim: Sim): SimState {
  useSyncExternalStore(sim.subscribe, sim.getVersion, sim.getVersion);
  return sim.state;
}

/** Drives the sim from requestAnimationFrame. Call it once per sim, in the page that owns it. */
export function useSimClock(sim: Sim, active = true): void {
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      sim.tick(Math.min(0.1, (now - last) / 1000));
      last = now;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [sim, active]);
}
