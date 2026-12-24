import { useCallback, useEffect, useRef, useState } from 'react';
import type { Alert, Sim } from '../sim/types';

const TOAST_MS = 6000;
const SPEAK_EVERY_MS = 4000;

export interface AlertFeed {
  /** The newest alerts, shown over the scene for a few seconds. At most two. */
  toasts: Alert[];
  /** Text for the one aria-live region. */
  spoken: string;
  say: (text: string) => void;
  /** How an alert ended, in two words. */
  outcome: (a: Alert) => string;
  clear: () => void;
}

/** Watches the sim for alerts it has not seen. Speech is batched so a busy minute is one sentence, not ten. */
export function useAlertFeed(sim: Sim): AlertFeed {
  const [toasts, setToasts] = useState<Alert[]>([]);
  const [spoken, setSpoken] = useState('');
  const waiting = useRef<Alert[]>([]);
  const seen = useRef<Set<string>>(new Set());
  const open = useRef<Set<string>>(new Set());
  const walkedOut = useRef<Set<string>>(new Set());

  useEffect(() => {
    seen.current = new Set(sim.state.alerts.map((a) => a.id));
    const timers = new Set<number>();
    const onChange = () => {
      const fresh = sim.state.alerts.filter((a) => a.resolvedAt === null && !seen.current.has(a.id));
      for (const a of fresh) {
        seen.current.add(a.id);
        waiting.current.push(a);
        const t = window.setTimeout(() => {
          timers.delete(t);
          setToasts((list) => list.filter((x) => x.id !== a.id));
        }, TOAST_MS);
        timers.add(t);
      }
      for (const a of sim.state.alerts) {
        if (a.resolvedAt === null) open.current.add(a.id);
        else if (open.current.delete(a.id) && a.kind === 'no-waiter') {
          // Guests who gave up before a waiter came leave the table as they found it.
          if (sim.state.tables.find((t) => t.id === a.tableId)?.status !== 'served') walkedOut.current.add(a.id);
        }
      }
      setToasts((list) => {
        const kept = list.filter((a) => a.resolvedAt === null);
        if (!fresh.length) return kept.length === list.length ? list : kept;
        return [...fresh, ...kept].slice(0, 2);
      });
    };
    const off = sim.subscribe(onChange);
    const speak = window.setInterval(() => {
      const open = waiting.current.filter((a) => a.resolvedAt === null);
      waiting.current = [];
      if (!open.length) return;
      const more = open.length - 2;
      setSpoken(`${open.slice(0, 2).map((a) => a.title).join('. ')}${more > 0 ? `. And ${more} more ${more === 1 ? 'alert' : 'alerts'}` : ''}.`);
    }, SPEAK_EVERY_MS);
    return () => {
      off();
      window.clearInterval(speak);
      timers.forEach((t) => window.clearTimeout(t));
      setToasts([]);
    };
  }, [sim]);

  const say = useCallback((text: string) => setSpoken((prev) => (prev === text ? `${text}\u00a0` : text)), []);
  const clear = useCallback(() => {
    seen.current = new Set(sim.state.alerts.map((a) => a.id));
    waiting.current = [];
    open.current.clear();
    walkedOut.current.clear();
    setToasts([]);
  }, [sim]);

  const outcome = useCallback((a: Alert) => {
    if (a.kind === 'needs-cleaning') return 'Cleared';
    if (a.kind === 'table-ready') return 'Table taken';
    return walkedOut.current.has(a.id) ? 'Guests left' : 'Waiter came';
  }, []);

  return { toasts, spoken, say, clear, outcome };
}
