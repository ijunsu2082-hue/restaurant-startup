import { TABLES } from '../sim/layout';
import type { Alert, AlertKind, Pose, SimState, TableState, TableStatus } from '../sim/types';

export const TABLE_BY_ID = new Map(TABLES.map((t) => [t.id, t]));

/** One word per state, used everywhere a colour is used. */
export const STATE_WORD: Record<TableStatus, string> = {
  free: 'Free',
  waiting: 'Waiting',
  served: 'Seated',
  dirty: 'To clear',
};

export const STATE_SENTENCE: Record<TableStatus, string> = {
  free: 'Set and ready',
  waiting: 'Seated, no waiter yet',
  served: 'Seated, waiter has been',
  dirty: 'Guests left, to clear',
};

/** The short form, for beside a coloured marker. */
export const STATE_NOTE: Record<TableStatus, string> = {
  free: 'Set and ready',
  waiting: 'No waiter yet',
  served: 'Waiter has been',
  dirty: 'Guests left, to clear',
};

export const tone = (s: TableStatus) => (s === 'free' ? 'free' : s === 'dirty' ? 'dirty' : 'seated');

/** 1440 -> "24 min", 40 -> "under a minute" */
export function about(seconds: number): string {
  const min = Math.round(seconds / 60);
  return min < 1 ? 'under a minute' : `${min} min`;
}

export function took(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} sec`;
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} sec`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const KIND_RANK: Record<AlertKind, number> = { 'no-waiter': 0, 'needs-cleaning': 1, 'table-ready': 2 };

/** Guests without a waiter come first, then tables to clear, then good news. Longest running first. */
export function byUrgency(a: Alert, b: Alert): number {
  return KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.raisedAt - b.raisedAt;
}

export type ActionKind = 'waiter' | 'busser' | 'finish';

/** Changes whenever the thing an action was sent for is over, so "on the way" clears by itself. */
export function visitKey(kind: ActionKind, t: TableState): string {
  return `${kind}:${t.id}:${t.status}:${t.partyId ?? ''}:${t.dirtySince ?? ''}`;
}

/** The sim only says no. This works out why, from what is on the floor. */
export function whyNot(kind: ActionKind, t: TableState, state: SimState): string {
  const n = t.id.slice(1);
  if (kind === 'busser') {
    if (t.status !== 'dirty') return `Table ${n} has nothing to clear.`;
    return someoneAt(t.id, 'wipe', state) ? `Table ${n} is being cleared now.` : 'Everyone is busy right now. Try again in a moment.';
  }
  if (t.status === 'free' || t.status === 'dirty') return `Nobody is sitting at table ${n}.`;
  const standing = state.people.some((p) => p.role === 'guest' && p.partyId === t.partyId && p.pose !== 'sit');
  if (standing) return `The guests at table ${n} are on their feet.`;
  if (kind === 'finish') return `The guests at table ${n} can't leave just yet.`;
  return someoneAt(t.id, 'serve', state) ? `A waiter is at table ${n} now.` : 'Every waiter is busy right now. Try again in a moment.';
}

function someoneAt(tableId: string, pose: Pose, state: SimState): boolean {
  const def = TABLE_BY_ID.get(tableId)!;
  return state.people.some((p) => p.role !== 'guest' && p.pose === pose && Math.hypot(p.x - def.x, p.z - def.z) < 2);
}

/** What the alert row says under the table name. Built here so it never goes stale next to the running timer. */
export function alertDetail(a: Alert, state: SimState): string {
  const table = state.tables.find((t) => t.id === a.tableId)!;
  const next = state.queue.find((p) => p.suggestedTableId === a.tableId);
  if (a.kind === 'needs-cleaning') return next ? `Party of ${next.size} at the door needs it` : 'Guests left, not cleared';
  if (a.kind === 'no-waiter' && table.partySize) return `Party of ${table.partySize}, no waiter yet`;
  if (a.kind === 'table-ready') return next ? `Seat the party of ${next.size} at the door` : 'Guests are on their way to it';
  return a.detail;
}
