import { describe, expect, it } from 'vitest';
import { EXIT, HOST_PLACE, QUEUE_PLACES, SEAT_PLACES, SERVICE_PLACES, SPAWN, STAFF_PLACES, hitsFurniture, inWalkableArea, planPath, walkLength } from './nav';
import { weeklyReport } from './report';
import { SEATS, TABLES } from './layout';

describe('paths', () => {
  const places = [...SEAT_PLACES, ...SERVICE_PLACES.flat(), ...STAFF_PLACES, ...QUEUE_PLACES, HOST_PLACE, SPAWN];

  it('link every place to every other without touching furniture', { timeout: 30_000 }, () => {
    const path: number[] = [];
    const bad = new Set<string>();
    for (const from of places) {
      for (const to of [...places, EXIT]) {
        if (from === to || to === SPAWN) continue;
        planPath(from.x, from.z, to, 0.27, path);
        let x = from.x;
        let z = from.z;
        let length = 0;
        for (let i = 0; i < path.length; i += 2) {
          const d = Math.hypot(path[i] - x, path[i + 1] - z);
          for (let k = 0; k <= d; k += 0.1) {
            const px = x + ((path[i] - x) * k) / (d || 1);
            const pz = z + ((path[i + 1] - z) * k) / (d || 1);
            if (hitsFurniture(px, pz, 0.05) || !inWalkableArea(px, pz)) bad.add(`${px.toFixed(1)}, ${pz.toFixed(1)}`);
          }
          length += d;
          x = path[i];
          z = path[i + 1];
        }
        expect(Math.hypot(x - to.x, z - to.z)).toBeLessThan(1e-9);
        expect(length).toBeLessThan(40);
        // The estimate used for sending staff is the plain aisle distance, before keeping right.
        expect(Math.abs(length - walkLength(from.x, from.z, to))).toBeLessThan(3);
      }
    }
    expect([...bad]).toEqual([]);
  });

  it('put staff beside the table, not on a chair', () => {
    SERVICE_PLACES.forEach((pair, i) => {
      for (const p of pair) {
        expect(hitsFurniture(p.x, p.z, 0.2)).toBe(false);
        expect(Math.hypot(p.x - TABLES[i].x, p.z - TABLES[i].z)).toBeLessThan(1.5);
        for (const s of SEATS) expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeGreaterThan(0.5);
      }
    });
  });
});

describe('weekly report', () => {
  const r = weeklyReport();
  const at = (grid: number[][], day: string, hour: number) => grid[r.days.indexOf(day)][r.hours.indexOf(hour)];
  const total = (day: string) => r.guests[r.days.indexOf(day)].reduce((a, b) => a + b, 0);

  it('is complete, whole-numbered and repeatable', () => {
    expect(weeklyReport()).toEqual(r);
    expect(r.days).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(r.hours).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
    for (const grid of [r.guests, r.staff, r.rota]) {
      expect(grid).toHaveLength(7);
      for (const row of grid) {
        expect(row).toHaveLength(12);
        expect(row.every((v) => Number.isInteger(v) && v > 0)).toBe(true);
      }
    }
    expect(r.avgGreetByDay).toHaveLength(7);
  });

  it('has a believable week', () => {
    expect(total('Mon')).toBe(Math.min(...r.days.map(total)));
    const busiest = [...r.days].sort((a, b) => total(b) - total(a)).slice(0, 2).sort();
    expect(busiest).toEqual(['Fri', 'Sat']);
    for (const day of r.days) {
      expect(at(r.guests, day, 12)).toBeGreaterThan(at(r.guests, day, 15));
      expect(at(r.guests, day, 19)).toBeGreaterThan(at(r.guests, day, 16));
    }
    expect(at(r.guests, 'Sun', 13)).toBe(Math.max(...r.days.map((d) => at(r.guests, d, 13))));
  });

  it('shows where the rota does not match', () => {
    r.guests.forEach((row, d) => row.forEach((g, h) => {
      expect(r.staff[d][h]).toBeGreaterThanOrEqual(2);
      expect(g / r.staff[d][h]).toBeLessThanOrEqual(16);
    }));
    for (const day of ['Fri', 'Sat']) for (const h of [18, 19, 20]) expect(at(r.staff, day, h)).toBeGreaterThan(at(r.rota, day, h));
    for (const day of ['Mon', 'Tue']) for (const h of [14, 15, 16]) expect(at(r.staff, day, h)).toBeLessThan(at(r.rota, day, h));
  });
});
