import type { SeatDef, TableDef } from './types';

/** Room: 18 m wide (x -9..9), 12 m deep (z -6..6). */
export const ROOM = { width: 18, depth: 12, height: 3.4 } as const;

/** Entrance is an opening in the front wall (z = 6) near the left corner. */
export const DOOR = { x: -6.9, z: 6, width: 1.8 } as const;
/** Guests spawn and leave here, on the pavement outside. */
export const OUTSIDE = { x: -6.9, z: 8.4 } as const;
export const HOST_STAND = { x: -5.1, z: 4.6, heading: -Math.PI / 2 } as const;
/** Queue spots, first in line first. The line runs along the left wall. */
export const QUEUE_SPOTS = [
  { x: -6.6, z: 4.4 }, { x: -7.5, z: 3.5 }, { x: -7.7, z: 2.3 }, { x: -7.7, z: 1.1 },
] as const;
/** Service pass on the back wall. Waiters and bussers idle in front of it. */
export const PASS = { x: 0, z: -5.4, width: 6 } as const;
export const STAFF_SPOTS = [
  { x: -2.4, z: -4.3 }, { x: -0.8, z: -4.3 }, { x: 0.8, z: -4.3 }, { x: 2.4, z: -4.3 },
] as const;
/** Bar on the left part of the back wall, decorative. */
export const BAR = { x: -6.6, z: -4.9, width: 3.6, depth: 0.7 } as const;

/**
 * Three rows of four. Aisles stay clear at z = -4.2, z = -1.05, z = 1.9 and z = 4.9,
 * and along the columns x = -6, x = -2.4, x = 1.1, x = 4.6 and x = 8.2. The front row is offset,
 * so its gaps are at x = -1.45, x = 1.85 and x = 4.6.
 */
export const TABLES: TableDef[] = [
  { id: 'T1', seats: 4, x: -4.2, z: -2.6, shape: 'square', w: 1.0, d: 1.0, rotation: 0 },
  { id: 'T2', seats: 4, x: -0.65, z: -2.6, shape: 'square', w: 1.0, d: 1.0, rotation: 0 },
  { id: 'T3', seats: 2, x: 2.85, z: -2.6, shape: 'round', w: 0.8, d: 0.8, rotation: 0 },
  { id: 'T4', seats: 6, x: 6.4, z: -2.6, shape: 'long', w: 2.0, d: 0.95, rotation: 0 },
  { id: 'T5', seats: 2, x: -4.2, z: 0.45, shape: 'round', w: 0.8, d: 0.8, rotation: 0 },
  { id: 'T6', seats: 4, x: -0.65, z: 0.45, shape: 'round', w: 1.15, d: 1.15, rotation: 0 },
  { id: 'T7', seats: 4, x: 2.85, z: 0.45, shape: 'round', w: 1.15, d: 1.15, rotation: 0 },
  { id: 'T8', seats: 4, x: 6.4, z: 0.45, shape: 'square', w: 1.0, d: 1.0, rotation: 0 },
  { id: 'T9', seats: 2, x: -2.9, z: 3.4, shape: 'square', w: 0.75, d: 0.75, rotation: 0 },
  { id: 'T10', seats: 6, x: 0.2, z: 3.4, shape: 'long', w: 2.0, d: 0.95, rotation: 0 },
  { id: 'T11', seats: 2, x: 3.3, z: 3.4, shape: 'square', w: 0.75, d: 0.75, rotation: 0 },
  { id: 'T12', seats: 4, x: 6.4, z: 3.4, shape: 'square', w: 1.0, d: 1.0, rotation: 0 },
];

function seatsFor(t: TableDef): SeatDef[] {
  const gap = 0.42;
  const out: Array<[number, number]> = [];
  if (t.shape === 'long') {
    for (const dx of [-0.62, 0, 0.62]) {
      out.push([dx, -(t.d / 2 + gap)], [dx, t.d / 2 + gap]);
    }
  } else if (t.seats === 2) {
    out.push([-(t.w / 2 + gap), 0], [t.w / 2 + gap, 0]);
  } else {
    out.push([-(t.w / 2 + gap), 0], [t.w / 2 + gap, 0], [0, -(t.d / 2 + gap)], [0, t.d / 2 + gap]);
  }
  return out.map(([dx, dz], index) => ({
    tableId: t.id,
    index,
    x: t.x + dx,
    z: t.z + dz,
    heading: Math.atan2(-dx * (t.shape === 'long' ? 0 : 1), -dz),
  }));
}

export const SEATS: SeatDef[] = TABLES.flatMap(seatsFor);

export interface CameraDef {
  id: string;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

/** The restaurant's existing security cameras, mounted near the ceiling. */
export const CAMERAS: CameraDef[] = [
  { id: 'CAM 1', label: 'Entrance', position: [-8.6, 3.1, -1.6], target: [-4.2, 0.4, 4.2], fov: 68 },
  { id: 'CAM 2', label: 'Main floor', position: [8.6, 3.1, 5.6], target: [0.4, 0.2, -0.8], fov: 70 },
  { id: 'CAM 3', label: 'Back tables', position: [-8.6, 3.1, -5.6], target: [1.6, 0.2, -0.6], fov: 66 },
];
