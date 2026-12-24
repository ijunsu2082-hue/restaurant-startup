import { AnimatePresence, motion } from 'motion/react';
import { memo, type Ref, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Alert, Sim, SimState, TableState } from '../sim/types';
import { useSimState } from '../sim/useSim';
import { mmss, tableName } from '../ui/format';
import { Check, flyTo, LAND, MOVE, QUICK, Roll } from './fx';
import type { FloorActions } from './useFloorActions';
import { about, alertDetail, byUrgency, took } from './words';

const RESOLVED_MS = 1400;

/** Alerts that were just dealt with stay in place for a moment, with a check, before they move to the history. */
function useJustResolved(alerts: Alert[]): Set<string> {
  const open = useRef(new Set<string>());
  const until = useRef(new Map<string, number>());
  const [, refresh] = useState(0);
  const now = performance.now();
  for (const a of alerts) {
    if (a.resolvedAt === null) open.current.add(a.id);
    else if (open.current.delete(a.id)) until.current.set(a.id, now + RESOLVED_MS);
  }
  for (const [id, end] of until.current) if (end <= now) until.current.delete(id);
  const key = [...until.current.keys()].join();
  useEffect(() => {
    if (!key) return;
    const t = window.setTimeout(() => refresh((n) => n + 1), RESOLVED_MS + 20);
    return () => window.clearTimeout(t);
  }, [key]);
  return new Set(until.current.keys());
}

export const alertTone = (kind: Alert['kind']) => (kind === 'no-waiter' ? 'seated' : kind === 'needs-cleaning' ? 'dirty' : 'free');

interface AlertsProps {
  sim: Sim;
  selected: string | null;
  onSelect: (id: string | null) => void;
  actions: FloorActions;
  outcome: (a: Alert) => string;
}

export const Alerts = memo(function Alerts({ sim, selected, onSelect, actions, outcome }: AlertsProps) {
  const state = useSimState(sim);
  const fading = useJustResolved(state.alerts);
  const open = state.alerts.filter((a) => a.resolvedAt === null || fading.has(a.id)).sort(byUrgency);
  const live = open.filter((a) => a.resolvedAt === null).length;
  const done = state.alerts
    .filter((a) => a.resolvedAt !== null && !fading.has(a.id) && a.kind !== 'table-ready')
    .sort((a, b) => b.resolvedAt! - a.resolvedAt!)
    .slice(0, 12);
  const order = `${open.map((a) => a.id).join()}|${done[0]?.id}|${done.length}`;
  return (
    <section className="d-alerts" aria-labelledby="d-alerts-h">
      <header className="d-rail-head">
        <h2 id="d-alerts-h" className="d-h">{live ? <><Roll n={live} /> {live === 1 ? 'alert' : 'alerts'}</> : 'Alerts'}</h2>
      </header>
      <motion.div className="d-alerts-scroll" layoutScroll>
        <AnimatePresence initial={false} mode="popLayout">
          {open.length === 0 && (
            <motion.div key="calm" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={MOVE}>
              <Calm state={state} />
            </motion.div>
          )}
        </AnimatePresence>
        <ul className="d-open">
          <AnimatePresence initial={false} mode="popLayout">
            {open.map((a) => (
              <OpenAlert key={a.id} alert={a} state={state} order={order} selected={selected === a.tableId} onSelect={onSelect} actions={actions} outcome={outcome} />
            ))}
          </AnimatePresence>
        </ul>
        {done.length > 0 && (
          <motion.div className="d-done" layout="position" layoutDependency={order} transition={MOVE}>
            <h3>Dealt with</h3>
            <ul>
              <AnimatePresence initial={false}>
                {done.map((a) => (
                  <motion.li key={a.id} layout="position" layoutDependency={order} initial={{ opacity: 0, y: -22 }} animate={{ opacity: 1, y: 0 }} transition={MOVE}>
                    <button type="button" onClick={() => onSelect(a.tableId)}>
                      <span>{tableName(a.tableId)}</span>
                      <span>{outcome(a)}</span>
                      <span className="tnum">after {took(a.resolvedAt! - a.raisedAt)}</span>
                    </button>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          </motion.div>
        )}
      </motion.div>
    </section>
  );
});

function Calm({ state }: { state: SimState }) {
  const next = state.tables
    .filter((t) => t.status === 'waiting')
    .sort((a, b) => b.timer - a.timer)[0] as TableState | undefined;
  return (
    <div className="d-calm">
      <p>Nothing needs you right now.</p>
      <p>
        {next
          ? `${tableName(next.id)} has waited longest for a waiter: ${mmss(next.timer)}. You get an alert at 5:00.`
          : 'Every seated table has seen a waiter, and every empty one is being cleared on time.'}
      </p>
    </div>
  );
}

interface OpenAlertProps {
  alert: Alert;
  state: SimState;
  order: string;
  outcome: (a: Alert) => string;
  ref?: Ref<HTMLLIElement>;
  selected: boolean;
  onSelect: (id: string | null) => void;
  actions: FloorActions;
}

function OpenAlert({ alert, state, order, outcome, ref, selected, onSelect, actions }: OpenAlertProps) {
  const table = state.tables.find((t) => t.id === alert.tableId)!;
  const origin = `alert:${alert.id}`;
  const problem = actions.problem(origin);
  const kind = alert.kind === 'no-waiter' ? 'waiter' : alert.kind === 'needs-cleaning' ? 'busser' : null;
  const sent = kind !== null && actions.isSent(kind, alert.tableId);
  const seconds = alert.kind === 'table-ready' ? state.time - alert.raisedAt : table.timer;
  const resolved = alert.resolvedAt !== null;
  return (
    <motion.li ref={ref} className="d-alert" data-tone={alertTone(alert.kind)} data-selected={selected || undefined} data-resolved={resolved || undefined}
      layout="position" layoutDependency={order} initial={{ opacity: 0, x: 56, scale: 0.97 }} animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, y: 26, transition: QUICK }} transition={LAND}>
      <button type="button" className="d-alert-main" onClick={() => onSelect(alert.tableId)} aria-pressed={selected}>
        <span className="d-alert-time tnum">
          {!resolved && alert.kind !== 'table-ready' && <span className="d-ring" data-tone={alertTone(alert.kind)} />}
          {resolved ? <><span className="d-alert-done" /><Check /></> : mmss(seconds)}
        </span>
        <span className="d-alert-text">
          <strong>{tableName(alert.tableId)}</strong>
          <span>{resolved ? `${outcome(alert)} after ${took(alert.resolvedAt! - alert.raisedAt)}` : alertDetail(alert, state)}</span>
        </span>
      </button>
      {resolved ? null : kind ? (
        <button type="button" className="d-btn" disabled={sent} onClick={() => actions.act(kind, alert.tableId, origin)}
          aria-label={sent ? undefined : `Send ${kind} to ${tableName(alert.tableId).toLowerCase()}`}>
          {sent ? 'On the way' : kind === 'waiter' ? 'Send waiter' : 'Send busser'}
        </button>
      ) : (
        <button type="button" className="d-btn d-btn-2" onClick={() => onSelect(alert.tableId)}
          aria-label={`Show ${tableName(alert.tableId).toLowerCase()}`}>
          Show table
        </button>
      )}
      {problem && <p className="d-problem">{problem}</p>}
    </motion.li>
  );
}

interface DoorProps {
  sim: Sim;
  onSelect: (id: string | null) => void;
  actions: FloorActions;
}

export const Door = memo(function Door({ sim, onSelect, actions }: DoorProps) {
  const { queue } = useSimState(sim);
  const problem = actions.problem('door');
  const list = useRef<HTMLOListElement>(null);
  const booked = useRef(new Map<string, string>());
  const ids = queue.map((p) => p.id).join();

  // Whoever has just left the line went to the table they were given: show it.
  useLayoutEffect(() => {
    const here = new Set(queue.map((p) => p.id));
    const gone = [...booked.current].filter(([id]) => !here.has(id));
    for (const [id, table] of gone) {
      const from = list.current?.querySelector(`[data-party="${id}"] .d-line-size`);
      const to = document.querySelector(`[data-table="${table}"] .d-glyph`);
      if (gone.length === 1 && from && to) flyTo(from, to);
      booked.current.delete(id);
    }
    for (const p of queue) if (p.suggestedTableId) booked.current.set(p.id, p.suggestedTableId);
  });

  const guests = queue.reduce((n, p) => n + p.size, 0);
  return (
    <section className="d-door" aria-labelledby="d-door-h">
      <header className="d-rail-head">
        <h2 id="d-door-h" className="d-h">At the door</h2>
        {queue.length > 0 && <p className="d-quiet">{guests} waiting</p>}
        <button type="button" className="d-btn d-btn-2" onClick={actions.addParty}>Add a party</button>
      </header>
      {problem && <p className="d-problem">{problem}</p>}
      {queue.length === 0 && <p className="d-quiet d-door-none">Nobody is waiting for a table.</p>}
      <ol className="d-line" ref={list}>
        <AnimatePresence initial={false} mode="popLayout">
          {queue.map((p) => (
            <motion.li key={p.id} data-party={p.id} layout="position" layoutDependency={ids}
              initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -28, transition: QUICK }} transition={LAND}>
              <span className="d-line-size"><span className="sr-only">Party of </span>{p.size}</span>
              <span className="d-line-text">
                <strong>{forecast(p.suggestedTableId, p.suggestedIn)}</strong>
                <span>Waited <span className="tnum">{mmss(p.waited)}</span></span>
              </span>
              {p.suggestedTableId && (
                <button type="button" className="d-link" onClick={() => onSelect(p.suggestedTableId)}
                  aria-label={`Show ${tableName(p.suggestedTableId).toLowerCase()}`}>
                  Show
                </button>
              )}
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
    </section>
  );
});

function forecast(id: string | null, seconds: number): string {
  if (!id) return 'No table fits yet';
  if (seconds <= 0) return `${tableName(id)} is ready now`;
  return `${tableName(id)} in ${seconds < 45 ? 'under a minute' : `about ${about(seconds)}`}`;
}
