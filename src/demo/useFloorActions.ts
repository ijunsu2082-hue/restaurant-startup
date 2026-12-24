import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Sim } from '../sim/types';
import { type ActionKind, visitKey, whyNot } from './words';

/** Where the button was pressed, so the answer shows up next to it. */
export type Origin = string;

export interface FloorActions {
  act: (kind: ActionKind, tableId: string, origin: Origin) => void;
  addParty: () => void;
  isSent: (kind: ActionKind, tableId: string) => boolean;
  /** Plain-words reason the last press at this place did nothing. */
  problem: (origin: Origin) => string | null;
  clear: () => void;
}

const NOTE_MS = 5000;
const REPEAT_VISIT_SECONDS = 180;

export function useFloorActions(sim: Sim, say: (text: string) => void): FloorActions {
  const [sent, setSent] = useState<ReadonlyMap<string, number>>(new Map());
  const [note, setNote] = useState<{ origin: Origin; text: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const fail = useCallback(
    (origin: Origin, text: string) => {
      setNote({ origin, text });
      say(text);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setNote(null), NOTE_MS);
    },
    [say],
  );

  const act = useCallback(
    (kind: ActionKind, tableId: string, origin: Origin) => {
      const table = sim.state.tables.find((t) => t.id === tableId);
      if (!table) return;
      const key = visitKey(kind, table);
      const reason = whyNot(kind, table, sim.state);
      const ok =
        kind === 'waiter' ? sim.sendWaiter(tableId) : kind === 'busser' ? sim.sendBusser(tableId) : sim.finishTable(tableId);
      if (!ok) return fail(origin, reason);
      setNote(null);
      setSent((s) => new Map([...s].slice(-30)).set(key, sim.state.time));
      const n = tableId.slice(1);
      say(kind === 'waiter' ? `Waiter sent to table ${n}` : kind === 'busser' ? `Someone is on the way to clear table ${n}` : `Guests at table ${n} are leaving`);
    },
    [sim, fail, say],
  );

  const addParty = useCallback(() => {
    if (sim.addParty()) {
      setNote(null);
      say('A new party is at the door');
    } else {
      fail('door', 'The entrance is full. Seat someone first.');
    }
  }, [sim, fail, say]);

  const clear = useCallback(() => {
    setSent(new Map());
    setNote(null);
  }, []);

  return useMemo(
    () => ({
      act,
      addParty,
      clear,
      isSent: (kind, tableId) => {
        const table = sim.state.tables.find((t) => t.id === tableId);
        const at = table && sent.get(visitKey(kind, table));
        if (at === undefined) return false;
        // A second visit changes nothing on the table, so there is no state change to end it on.
        return table!.status !== 'served' || kind === 'finish' || sim.state.time - at < REPEAT_VISIT_SECONDS;
      },
      problem: (origin) => (note?.origin === origin ? note.text : null),
    }),
    [act, addParty, clear, sent, note, sim],
  );
}
