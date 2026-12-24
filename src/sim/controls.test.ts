import { describe, expect, it, vi } from 'vitest';
import { createSim } from './engine';
import { QUEUE_SPOTS, TABLES } from './layout';
import { advance, table, until } from './testkit';
import type { TableStatus } from './types';

const first = (sim: ReturnType<typeof createSim>, status: TableStatus) => sim.state.tables.find((t) => t.status === status)!;

describe('opening scene', () => {
  it.each(Array.from({ length: 25 }, (_, i) => i + 1))('is mid-service before the first tick, seed %i', (seed) => {
    const { state } = createSim({ seed });
    const count = (s: TableStatus) => state.tables.filter((t) => t.status === s).length;
    expect(count('free')).toBeGreaterThanOrEqual(1);
    expect(count('waiting')).toBeGreaterThanOrEqual(1);
    expect(count('served')).toBeGreaterThanOrEqual(5);
    expect(count('dirty')).toBe(1);
    const soon = state.tables.filter((t) => t.status === 'waiting' && t.timer >= 210 && t.timer <= 270);
    expect(soon).toHaveLength(1);
    expect(state.queue.length).toBeGreaterThanOrEqual(1);
    expect(state.queue.length).toBeLessThanOrEqual(2);
    expect(state.queue.every((q) => q.suggestedTableId !== null && q.waited > 0)).toBe(true);
    for (const role of ['waiter', 'busser', 'host']) {
      expect(state.people.filter((p) => p.role === role)).toHaveLength(role === 'waiter' ? 3 : 1);
    }
    for (const t of state.tables) {
      const def = TABLES.find((d) => d.id === t.id)!;
      expect(t.partySize).toBeLessThanOrEqual(def.seats);
      expect(state.people.filter((p) => p.partyId !== null && p.partyId === t.partyId && p.pose === 'sit')).toHaveLength(t.partySize);
      if (t.status !== 'free') expect(t.freeIn).toBeGreaterThan(0);
    }
    expect(state.stats.seated + state.stats.free + state.stats.dirty).toBe(12);
    expect(state.stats.avgGreetSeconds).toBeGreaterThan(100);
    expect(state.stats.avgGreetSeconds).toBeLessThan(300);
    expect(state.stats.avgTurnoverSeconds).toBeGreaterThan(30);
    expect(state.stats.avgTurnoverSeconds).toBeLessThan(150);
    expect(state.clock).toBe(18.5 * 3600);
  });

  it('can start empty', () => {
    const sim = createSim({ prefill: false });
    expect(sim.state.tables.every((t) => t.status === 'free')).toBe(true);
    expect(sim.state.queue).toHaveLength(0);
    until(sim, () => sim.state.stats.seated >= 6, 240);
  });
});

describe('repeatability', () => {
  const trace = (sim: ReturnType<typeof createSim>) => {
    advance(sim, 60);
    return JSON.stringify(sim.state);
  };
  it('gives the same service for the same seed, and after a reset', { timeout: 30_000 }, () => {
    const a = createSim({ seed: 12 });
    const b = createSim({ seed: 12 });
    const once = trace(a);
    expect(trace(b)).toBe(once);
    const { state } = a;
    a.reset();
    expect(a.state).toBe(state);
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(createSim({ seed: 12 }).state));
    expect(trace(a)).toBe(once);
    expect(trace(createSim({ seed: 13 }))).not.toBe(once);
  });
});

describe('clock', () => {
  it('pauses, resumes and ignores bad steps', () => {
    const { state, tick, setRunning, setSpeed } = createSim();
    setRunning(false);
    tick(0.1);
    expect(state.time).toBe(0);
    setRunning(true);
    for (const bad of [0, -1, NaN]) tick(bad);
    expect(state.time).toBe(0);
    tick(0.1);
    expect(state.time).toBeCloseTo(2, 6);
    expect(state.clock).toBeCloseTo(18.5 * 3600 + 2, 6);
    setSpeed(60);
    tick(0.1);
    expect(state.time).toBeCloseTo(8, 6);
    setSpeed(NaN);
    expect(Number.isFinite(state.speed)).toBe(true);
  });

  it('survives changing speed all the time with long frames', { timeout: 30_000 }, () => {
    const sim = createSim({ seed: 9 });
    const speeds = [1, 60, 20, 5, 60, 2, 40];
    for (let i = 0; i < 210; i++) {
      sim.setSpeed(speeds[i % speeds.length]);
      advance(sim, 4, undefined, 0.1);
    }
    expect(sim.state.stats.partiesSeated).toBeGreaterThan(60);
    expect(sim.state.stats.seated).toBeGreaterThanOrEqual(5);
    for (const p of sim.state.people) expect(Number.isFinite(p.x + p.z + p.heading)).toBe(true);
  });
});

describe('subscriptions', () => {
  it('publishes about five times a second, works detached, and unsubscribes twice safely', () => {
    const { subscribe, getVersion, tick, setSpeed } = createSim();
    const fn = vi.fn();
    const other = vi.fn();
    const off = subscribe(fn);
    const offAgain = subscribe(fn);
    subscribe(other);
    const before = getVersion();
    offAgain();
    offAgain();
    for (let i = 0; i < 300; i++) tick(1 / 60);
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(22);
    expect(fn.mock.calls.length).toBeLessThanOrEqual(45);
    expect(getVersion()).toBe(before + fn.mock.calls.length);
    off();
    off();
    const calls = fn.mock.calls.length;
    setSpeed(10);
    expect(fn).toHaveBeenCalledTimes(calls);
    expect(other).toHaveBeenCalledTimes(calls + 1);
  });

  it('tells subscribers in the same tick as a new alert', () => {
    const sim = createSim();
    let seen = 0;
    sim.subscribe(() => {
      seen = sim.state.alerts.length;
    });
    advance(sim, 60, () => expect(seen).toBe(sim.state.alerts.length));
    expect(seen).toBeGreaterThan(2);
  });
});

describe('demo controls', () => {
  it.each([1, 20, 60])('sendWaiter greets a waiting table at once, speed %i', (speed) => {
    const sim = createSim({ speed });
    const id = sim.state.tables.filter((t) => t.status === 'waiting').sort((a, b) => a.timer - b.timer)[0].id;
    expect(sim.sendWaiter(id)).toBe(true);
    expect(sim.sendWaiter(id)).toBe(false); // already on the way
    expect(until(sim, () => table(sim, id).status === 'served', 20)).toBeLessThan(18);
  });

  it('sendWaiter visits a served table and refuses the others', () => {
    const sim = createSim();
    const visited = sim.state.people.find((p) => p.pose === 'serve')!;
    const served = sim.state.tables.filter((t) => t.status === 'served');
    const def = served.map((t) => TABLES.find((d) => d.id === t.id)!)
      .sort((a, b) => Math.hypot(b.x - visited.x, b.z - visited.z) - Math.hypot(a.x - visited.x, a.z - visited.z))[0];
    expect(sim.sendWaiter(def.id)).toBe(true);
    until(sim, () => sim.state.people.some((p) => p.pose === 'serve' && Math.hypot(p.x - def.x, p.z - def.z) < 1.6), 12);
    for (const s of ['free', 'dirty'] as const) expect(sim.sendWaiter(first(createSim(), s).id)).toBe(false);
    expect(sim.sendWaiter('T99')).toBe(false);
  });

  it('finishTable empties a table, sendBusser clears it', () => {
    const sim = createSim({ speed: 5 });
    const { id, partyId, partySize } = sim.state.tables.filter((t) => t.status === 'served').sort((a, b) => b.freeIn - a.freeIn)[0];
    expect(sim.sendBusser(id)).toBe(false);
    expect(sim.finishTable(id)).toBe(true);
    expect(sim.finishTable(id)).toBe(false);
    expect(sim.sendWaiter(id)).toBe(false);
    until(sim, () => table(sim, id).status === 'dirty', 6);
    expect(sim.state.people.filter((p) => p.partyId === partyId && p.pose === 'sit')).toHaveLength(0);
    expect(sim.state.people.filter((p) => p.partyId === partyId)).toHaveLength(partySize);
    expect(sim.finishTable(id)).toBe(false);
    expect(sim.sendBusser(id)).toBe(true);
    until(sim, () => table(sim, id).status === 'free', 25);
    until(sim, () => sim.state.people.every((p) => p.partyId !== partyId), 30);
    expect(sim.sendBusser(id)).toBe(false);
  });

  it('a table whose guests leave before being served stays laid: free, never dirty', () => {
    const sim = createSim();
    const { id } = sim.state.tables.filter((t) => t.status === 'waiting').sort((a, b) => b.timer - a.timer)[0];
    until(sim, () => sim.state.alerts.some((a) => a.kind === 'no-waiter' && a.tableId === id), 10);
    expect(sim.finishTable(id)).toBe(true);
    until(sim, () => table(sim, id).status !== 'waiting', 5);
    expect(table(sim, id)).toMatchObject({ status: 'free', dirtySince: null, freeIn: 0, partyId: null });
    expect(sim.state.alerts.find((a) => a.kind === 'no-waiter' && a.tableId === id)!.resolvedAt).not.toBeNull();
    expect(sim.state.alerts.some((a) => a.kind === 'needs-cleaning' && a.tableId === id && a.resolvedAt === null)).toBe(false);
  });

  it('finishTable while some of the party are still walking over', () => {
    const sim = createSim({ seed: 2 });
    const known = new Set(sim.state.tables.map((t) => t.partyId));
    let id = '';
    until(sim, () => {
      const t = sim.state.tables.find((x) => x.partySize >= 3 && x.status === 'waiting' && !known.has(x.partyId));
      if (t) id = t.id;
      return id !== '';
    }, 120, 1 / 60);
    const { partyId } = table(sim, id);
    expect(sim.state.people.some((p) => p.partyId === partyId && p.pose !== 'sit')).toBe(true);
    expect(sim.finishTable(id)).toBe(true);
    until(sim, () => table(sim, id).status === 'free', 6);
    until(sim, () => sim.state.people.every((p) => p.partyId !== partyId), 25);
  });

  it('addParty fills the line and then refuses', () => {
    const sim = createSim();
    let added = 0;
    while (sim.addParty(6)) added++;
    expect(added).toBeGreaterThanOrEqual(1);
    expect(sim.state.queue).toHaveLength(QUEUE_SPOTS.length);
    expect(sim.addParty()).toBe(false);
    advance(sim, 15);
    expect(sim.state.queue.length).toBeLessThanOrEqual(QUEUE_SPOTS.length);
  });

  it('addParty keeps to the size it is given', () => {
    const sim = createSim();
    expect(sim.addParty(5)).toBe(true);
    expect(sim.state.queue.at(-1)!.size).toBe(5);
    expect(sim.addParty(99)).toBe(true);
    expect(sim.state.queue.at(-1)!.size).toBe(6);
  });

  it('holds up when someone presses everything', { timeout: 30_000 }, () => {
    const sim = createSim({ seed: 5, speed: 20 });
    let done = 0;
    for (let i = 0; i < 2400; i++) {
      sim.tick(0.1);
      const id = TABLES[(i * 7) % 12].id;
      const t = table(sim, id);
      const waiting = sim.state.queue.length;
      const status = t.status;
      const results = [
        sim.sendWaiter(id) && (status === 'waiting' || status === 'served'),
        sim.sendBusser(id) && status === 'dirty',
        i % 40 === 0 && sim.finishTable(id) && (status === 'waiting' || status === 'served'),
        i % 25 === 0 && sim.addParty() && waiting < QUEUE_SPOTS.length,
      ];
      done += results.filter(Boolean).length;
      if (status === 'free') expect(results.slice(0, 3)).toEqual([false, false, false]);
      expect(sim.state.queue.length).toBeLessThanOrEqual(QUEUE_SPOTS.length);
    }
    expect(done).toBeGreaterThan(100);
    expect(sim.state.stats.partiesSeated).toBeGreaterThan(45);
  });

  it('puts a lost person back where they were going', () => {
    const sim = createSim();
    const { id } = first(sim, 'waiting');
    sim.sendWaiter(id);
    advance(sim, 0.5);
    const walker = sim.state.people.find((p) => p.role === 'waiter' && p.pose === 'walk')!;
    walker.x = NaN;
    sim.tick(1 / 60);
    for (const p of sim.state.people) expect(Number.isFinite(p.x + p.z + p.heading)).toBe(true);
    until(sim, () => table(sim, id).status === 'served', 20);
  });
});
