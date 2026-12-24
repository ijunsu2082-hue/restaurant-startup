import { describe, expect, it } from 'vitest';
import { QUEUE_SPOTS, SEATS, TABLES } from './layout';
import { average, run } from './testkit';
import { DIRTY_ALERT_SECONDS, WAITER_ALERT_SECONDS } from './types';
import type { Sim, TableStatus } from './types';

const NEXT: Record<TableStatus, TableStatus> = { free: 'waiting', waiting: 'served', served: 'dirty', dirty: 'free' };
const MINUTE = 60;
const DEF = new Map(TABLES.map((t) => [t.id, t]));
const SEAT = new Map(SEATS.map((s) => [`${s.x},${s.z}`, s]));

/** Watch a long service without touching the controls, and check what must hold on every frame. */
function watch(speed: number, seed: number, simMinutes: number, dt = 1 / 30) {
  const greets: number[] = [];
  const cleans: number[] = [];
  const meals: number[] = [];
  const occupancy: number[] = [];
  const lines: number[] = [];
  const raised = new Map<string, { kind: string; raisedAt: number; resolvedAt: number | null }>();
  const errors: string[] = [];
  const before = new Map<string, { status: TableStatus; timer: number; since: number | null }>();
  const tick = dt * speed + 0.001;
  let longestLineWait = 0;

  const sim: Sim = run({ speed, seed }, simMinutes, ({ state }) => {
    const parties = new Set<string>();
    const seats = new Set<unknown>();
    const open = state.alerts.filter((a) => a.resolvedAt === null);
    let seated = 0;
    for (const t of state.tables) {
      const def = DEF.get(t.id)!;
      const was = before.get(t.id);
      if (was && was.status !== t.status) {
        if (NEXT[was.status] !== t.status) errors.push(`${t.id} went ${was.status} to ${t.status}`);
        if (t.status === 'served') greets.push(t.greetedAt! - t.seatedAt!);
        if (t.status === 'dirty') meals.push(was.timer);
        if (t.status === 'free') cleans.push(was.timer);
      }
      before.set(t.id, { status: t.status, timer: t.timer, since: t.dirtySince });
      const occupied = t.status === 'waiting' || t.status === 'served';
      if (occupied) {
        seated++;
        if (!t.partyId || t.partySize < 1 || t.partySize > def.seats || t.seatedAt === null) errors.push(`${t.id} bad party`);
        if (parties.has(t.partyId!)) errors.push(`${t.partyId} has two tables`);
        parties.add(t.partyId!);
        if (Math.abs(t.timer - (state.time - t.seatedAt!)) > 1e-6) errors.push(`${t.id} timer is off`);
      } else if (t.partyId !== null || t.partySize !== 0) errors.push(`${t.id} still has a party`);
      if (t.status === 'free' && (t.timer !== 0 || t.freeIn !== 0)) errors.push(`${t.id} free but counting`);
      if (!Number.isFinite(t.freeIn) || t.freeIn < 0) errors.push(`${t.id} freeIn ${t.freeIn}`);

      const active = (kind: string) => open.some((a) => a.kind === kind && a.tableId === t.id);
      if (active('no-waiter') !== (t.status === 'waiting' && t.timer >= WAITER_ALERT_SECONDS)) errors.push(`${t.id} no-waiter alert wrong at ${t.timer}`);
      if (active('needs-cleaning') && t.status !== 'dirty') errors.push(`${t.id} cleaning alert on a ${t.status} table`);
      if (t.status === 'dirty' && t.timer > DIRTY_ALERT_SECONDS + 40 && !active('needs-cleaning')) errors.push(`${t.id} cleaning alert missing`);
      if (active('table-ready') && t.status !== 'free') errors.push(`${t.id} ready alert on a ${t.status} table`);
    }
    for (const p of state.people) {
      if (p.pose !== 'sit') continue;
      const seat = SEAT.get(`${p.x},${p.z}`);
      if (!seat || seat.heading !== p.heading) errors.push(`${p.id} sits beside a chair`);
      else if (seats.has(seat)) errors.push(`${p.id} shares a chair`);
      else seats.add(seat);
    }
    const offered = state.queue.map((q) => q.suggestedTableId).filter((id) => id !== null);
    if (new Set(offered).size !== offered.length) errors.push('two parties were offered the same table');
    for (const q of state.queue) {
      longestLineWait = Math.max(longestLineWait, q.waited);
      const def = DEF.get(q.suggestedTableId ?? '');
      if (def && def.seats < q.size) errors.push(`${q.id} was offered a table that is too small`);
    }
    if (state.queue.length > QUEUE_SPOTS.length) errors.push('line too long');
    if (state.alerts.length > 40) errors.push('too many alerts kept');
    for (const a of state.alerts) {
      if (!raised.has(a.id)) {
        raised.set(a.id, { kind: a.kind, raisedAt: a.raisedAt, resolvedAt: a.resolvedAt });
        const t = state.tables.find((x) => x.id === a.tableId)!;
        const limit = a.kind === 'no-waiter' ? WAITER_ALERT_SECONDS : a.kind === 'needs-cleaning' ? DIRTY_ALERT_SECONDS : null;
        if (limit !== null && (t.timer < limit || t.timer > limit + tick + 35)) errors.push(`${a.title} raised at ${t.timer}`);
        if (a.kind === 'no-waiter' && t.timer > limit! + tick) errors.push(`${a.title} raised late, at ${t.timer}`);
      } else raised.get(a.id)!.resolvedAt = a.resolvedAt;
    }
    occupancy.push(seated / TABLES.length);
    lines.push(state.queue.length);
  }, dt);
  const share = (list: number[], test: (v: number) => boolean) => list.filter(test).length / list.length;
  return { sim, greets, cleans, meals, occupancy, lines, raised, errors: [...new Set(errors)], longestLineWait, share };
}

/** The same expectations for every speed. */
export function serviceSuite(speed: number, seed: number, simMinutes: number): void {
  describe(`service at speed ${speed}, seed ${seed}`, () => {
    const r = watch(speed, seed, simMinutes);

    it('keeps every rule on every frame', () => {
      expect(r.errors).toEqual([]);
    });

    it('keeps the room lively', () => {
      const mean = average(r.occupancy);
      expect(mean).toBeGreaterThan(0.58);
      expect(mean).toBeLessThan(0.87);
      expect(r.share(r.occupancy, (v) => v < 0.45)).toBeLessThan(0.1);
      expect(r.share(r.lines, (v) => v >= 1 && v <= 3)).toBeGreaterThan(0.3);
      expect(r.longestLineWait).toBeLessThan(30 * MINUTE);
    });

    it('greets most tables in time and misses some', () => {
      expect(Math.min(...r.greets)).toBeGreaterThan(80);
      expect(Math.max(...r.greets)).toBeLessThan(speed === 60 ? 720 : 480);
      const late = r.share(r.greets, (v) => v >= WAITER_ALERT_SECONDS);
      expect(late).toBeGreaterThan(0.12);
      expect(late).toBeLessThan(0.4);
      expect(r.share(r.greets, (v) => v >= 85 && v <= 245)).toBeGreaterThan(0.6);
    });

    it('clears most tables in time and misses some', () => {
      const late = r.share(r.cleans, (v) => v >= DIRTY_ALERT_SECONDS + 5);
      expect(late).toBeGreaterThan(0.05);
      expect(late).toBeLessThan(0.5);
      expect(Math.max(...r.cleans)).toBeLessThan(speed === 60 ? 480 : 300);
    });

    it('serves meals of a sensible length', () => {
      expect(Math.min(...r.meals)).toBeGreaterThan(22 * MINUTE);
      expect(Math.max(...r.meals)).toBeLessThan(56 * MINUTE);
    });

    it('resolves every alert', () => {
      expect(r.raised.size).toBeGreaterThan(2);
      for (const a of r.raised.values()) {
        if (a.resolvedAt === null) expect(r.sim.state.time - a.raisedAt).toBeLessThan(12 * MINUTE);
        else expect(a.resolvedAt - a.raisedAt).toBeLessThan(12 * MINUTE);
      }
    });
  });
}
