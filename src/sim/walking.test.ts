import { describe, expect, it } from 'vitest';
import { hitsFurniture, inWalkableArea } from './nav';
import { run } from './testkit';

describe.each([
  [1, 5, 60], [2.5, 8, 90], [20, 7, 600], [60, 11, 900],
])('walking at speed %d, seed %i', (speed, seed, minutes) => {
  const errors = new Set<string>();
  const last = new Map<string, { x: number; z: number; heading: number; ax: number; az: number; since: number }>();
  let real = 0;
  let fastest = 0;
  let sharpest = 0;
  let steps = 0;
  let crowded = 0;
  run({ speed, seed }, minutes, ({ state }, dt) => {
    real += dt;
    const ids = new Set<string>();
    for (const p of state.people) {
      if (ids.has(p.id)) errors.add(`${p.id} exists twice`);
      ids.add(p.id);
      if (!Number.isFinite(p.x + p.z + p.heading + p.confidence)) errors.add(`${p.id} is not a number`);
      if (p.confidence < 0.86 || p.confidence > 0.99) errors.add(`${p.id} confidence ${p.confidence}`);
      if (p.pose !== 'sit' && hitsFurniture(p.x, p.z, 0.05)) errors.add(`${p.role} inside furniture at ${p.x.toFixed(1)}, ${p.z.toFixed(1)}`);
      if (!inWalkableArea(p.x, p.z)) errors.add(`${p.role} outside the room at ${p.x.toFixed(1)}, ${p.z.toFixed(1)}`);
      if (p.pose === 'serve' && p.role !== 'waiter') errors.add(`${p.role} is serving`);
      if (p.pose === 'wipe' && p.role !== 'waiter' && p.role !== 'busser') errors.add(`${p.role} is wiping`);
      const l = last.get(p.id);
      if (!l) {
        last.set(p.id, { x: p.x, z: p.z, heading: p.heading, ax: p.x, az: p.z, since: real });
        continue;
      }
      fastest = Math.max(fastest, Math.hypot(p.x - l.x, p.z - l.z) / dt);
      if (p.pose !== 'sit') {
        const turn = Math.abs(Math.atan2(Math.sin(p.heading - l.heading), Math.cos(p.heading - l.heading)));
        sharpest = Math.max(sharpest, turn);
      }
      // Anyone who claims to be walking has to get somewhere.
      if (p.pose !== 'walk' || Math.hypot(p.x - l.ax, p.z - l.az) > 0.3) {
        l.ax = p.x;
        l.az = p.z;
        l.since = real;
      } else if (real - l.since > 4) errors.add(`${p.id} is stuck at ${p.x.toFixed(1)}, ${p.z.toFixed(1)}`);
      if (p.pose === 'walk') {
        steps++;
        if (state.people.some((q) => q !== p && q.pose === 'walk' && q.partyId === p.partyId && p.partyId !== null
          && Math.hypot(p.x - q.x, p.z - q.z) < 0.18)) crowded++;
      }
      l.x = p.x;
      l.z = p.z;
      l.heading = p.heading;
    }
    for (const id of last.keys()) if (!ids.has(id)) last.delete(id);
  });

  it('stays clear of tables and inside the room, and nobody gets stuck', () => {
    expect([...errors]).toEqual([]);
  });

  it('moves at walking pace without jumps', () => {
    const pace = 1.25 * Math.min(2.5, Math.max(1, speed));
    expect(fastest).toBeGreaterThan(pace * 0.8);
    expect(fastest).toBeLessThan(pace * 1.12);
    expect(sharpest).toBeLessThan(1.8);
  });

  it('spreads out the guests of a party', () => {
    expect(crowded / steps).toBeLessThan(0.02);
  });
});
