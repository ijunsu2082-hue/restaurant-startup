import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { TABLES } from '../../sim/layout';
import type { Sim, TableState, TableStatus } from '../../sim/types';
import { useSimState } from '../../sim/useSim';
import { mmss, tableName } from '../../ui/format';
import { PartyGlyph, STATUS_WORD, TableGlyph } from '../glyphs';
import { useEntrance, useNear, useReducedMotion } from '../kit/hooks';
import { EASE_IN_OUT, EASE_OUT, MID, SLOW } from '../kit/motion';
import { Roll } from '../kit/Roll';

interface Match {
  id: string;
  size: number;
  waited: number;
  tableId: string | null;
  freeIn: number;
  status?: TableStatus;
}

const EXAMPLE: Match[] = [
  { id: 'a', size: 2, waited: 260, tableId: 'T11', freeIn: 0, status: 'dirty' },
  { id: 'b', size: 4, waited: 185, tableId: 'T7', freeIn: 380, status: 'served' },
  { id: 'c', size: 5, waited: 70, tableId: 'T10', freeIn: 840, status: 'served' },
];

const ROWS = 3;
const NEXT = 6;

export function Door({ sim, playing }: { sim: Sim; playing: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const near = useNear(ref, '600px');
  const phase = useEntrance(list);

  // Keep the demo room busy enough that there is a line to look at.
  useEffect(() => {
    if (!near || !playing) return;
    const timer = window.setInterval(() => {
      if (sim.state.queue.length < ROWS) sim.addParty();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [sim, near, playing]);

  return (
    <section className="l-door l-on-blue" ref={ref}>
      <div className="l-wrap">
        <div className="l-door-grid">
          <div className="l-door-head">
            <h2>Tell the line which table is theirs, and how long it will be</h2>
            <p>
              When there is a line at the entrance, Housecount matches each party to the table that fits them and should
              free up first. Whoever is on the door can quote a wait they can stand behind.
            </p>
          </div>
          <div ref={list} data-phase={phase} className="l-queue"><Line sim={sim} /></div>
        </div>
        <NextFree sim={sim} />
      </div>
    </section>
  );
}

function Line({ sim }: { sim: Sim }) {
  const reduced = useReducedMotion();
  const { queue, tables } = useSimState(sim);
  const live: Match[] = queue.slice(0, ROWS).map((p) => ({
    id: p.id,
    size: p.size,
    waited: p.waited,
    tableId: p.suggestedTableId,
    freeIn: p.suggestedIn,
    status: tables.find((t) => t.id === p.suggestedTableId)?.status,
  }));
  const rows = live.length ? live : EXAMPLE;
  return (
    <>
      <ul>
        <AnimatePresence initial={false} mode="popLayout">
          {rows.map((row, i) => (
            <motion.li
              key={row.id} className="l-match" layout={reduced ? false : 'position'}
              initial={{ opacity: 0, y: 70 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -50 }}
              transition={{ duration: SLOW * 0.8, ease: EASE_OUT }}
            >
              <QueueRow {...row} index={i} />
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <p className="l-queue-note">
        {live.length ? 'Live from the restaurant at the top of this page.' : 'An example. Nobody is waiting in the live restaurant right now.'}
      </p>
    </>
  );
}

function QueueRow({ size, waited, tableId, freeIn, status, index }: Match & { index: number }) {
  const table = TABLES.find((t) => t.id === tableId);
  return (
    <>
      <div className="l-match-party">
        <PartyGlyph size={size} />
        <span><b>Party of {size}</b><small className="tnum">waiting {mmss(waited)}</small></span>
      </div>
      {/* Keyed by table: a new match draws a new arrow. */}
      <div className="l-match-line" key={`line ${tableId}`} style={{ '--i': index } as React.CSSProperties} aria-hidden="true"><i /><b /></div>
      <div className="l-match-table">
        <Swap id={tableId ?? 'none'}>
          {table ? (
            <>
              <TableGlyph table={table} status={status} size={52} />
              <span><b>{tableName(table.id)}</b><small>{status ? STATUS_WORD[status] : ''}, seats {table.seats}</small></span>
            </>
          ) : <span><b>No table yet</b><small>Nothing that size is close to finishing</small></span>}
        </Swap>
        {table && <strong className="tnum"><Roll>{freeText(freeIn, status)}</Roll></strong>}
      </div>
    </>
  );
}

/** One thing replacing another in the same place. */
function Swap({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span className="l-match-swap">
      <AnimatePresence initial={false}>
        <motion.span
          key={id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -16 }}
          transition={{ duration: MID, ease: EASE_OUT }}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Every table that is free or about to be, soonest first. */
function NextFree({ sim }: { sim: Sim }) {
  const reduced = useReducedMotion();
  const { tables } = useSimState(sim);
  const order = (t: TableState) => (t.status === 'free' ? -1 : t.freeIn);
  const next = [...tables].sort((a, b) => order(a) - order(b)).slice(0, NEXT);
  return (
    <div className="l-next">
      <h3>Next tables to come free</h3>
      <ol>
        <AnimatePresence initial={false} mode="popLayout">
          {next.map((t) => {
            const table = TABLES.find((d) => d.id === t.id)!;
            return (
              <motion.li
                key={t.id} layout={reduced ? false : 'position'}
                initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24 }}
                transition={{ duration: SLOW, ease: EASE_IN_OUT }}
              >
                <TableGlyph table={table} status={t.status} size={46} />
                <span><b>{tableName(t.id)}</b><small>seats {table.seats}</small></span>
                <strong className="tnum"><Roll>{freeText(t.freeIn, t.status)}</Roll></strong>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ol>
    </div>
  );
}

function freeText(seconds: number, status?: TableStatus): string {
  if (status === 'free') return 'Ready';
  if (seconds < 90) return '1 min';
  return `${Math.round(seconds / 60)} min`;
}
