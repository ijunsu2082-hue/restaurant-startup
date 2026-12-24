import { motion } from 'motion/react';
import { memo } from 'react';
import { DIRTY_ALERT_SECONDS, type Sim, type TableState, type TableStatus, WAITER_ALERT_SECONDS } from '../sim/types';
import { useSimState } from '../sim/useSim';
import { mmss, tableName } from '../ui/format';
import { Mark, MOVE, Roll } from './fx';
import { TableGlyph } from './TableGlyph';
import type { FloorActions } from './useFloorActions';
import { about, STATE_NOTE, STATE_SENTENCE, STATE_WORD, TABLE_BY_ID, tone } from './words';

interface TablesProps {
  sim: Sim;
  selected: string | null;
  onSelect: (id: string | null) => void;
}

/** All twelve tables on one line, with the service numbers above them. */
export const Tables = memo(function Tables({ sim, selected, onSelect }: TablesProps) {
  const { tables, stats, alerts } = useSimState(sim);
  const late = new Set(alerts.filter((a) => a.resolvedAt === null && a.kind !== 'table-ready').map((a) => a.tableId));
  return (
    <section className="d-tables" aria-labelledby="d-tables-h">
      <div className="d-numbers">
        <h2 id="d-tables-h" className="d-h">Tables</h2>
        <dl className="d-counts">
          <Count tone="free" n={stats.free} word="free" />
          <Count tone="seated" n={stats.seated} word="seated" />
          <Count tone="dirty" n={stats.dirty} word="to clear" />
        </dl>
        <dl className="d-avgs">
          <div><dt>Average wait for a waiter</dt><dd className="tnum">{stats.avgGreetSeconds ? mmss(stats.avgGreetSeconds) : 'None yet'}</dd></div>
          <div><dt>Average time to clear</dt><dd className="tnum">{stats.avgTurnoverSeconds ? mmss(stats.avgTurnoverSeconds) : 'None yet'}</dd></div>
        </dl>
      </div>
      <ul className="d-strip">
        {tables.map((t) => (
          <Cell
            key={t.id}
            id={t.id}
            status={t.status}
            guests={t.partyId ? t.partySize : 0}
            time={t.status === 'free' ? '' : mmss(t.timer)}
            fill={Math.round(towardsAlert(t) * 200) / 200}
            late={late.has(t.id)}
            selected={selected === t.id}
            onSelect={onSelect}
          />
        ))}
      </ul>
    </section>
  );
});

interface CellProps {
  id: string;
  status: TableStatus;
  guests: number;
  time: string;
  fill: number;
  late: boolean;
  selected: boolean;
  onSelect: (id: string | null) => void;
}

const Cell = memo(function Cell({ id, status, guests, time, fill, late, selected, onSelect }: CellProps) {
  const seats = TABLE_BY_ID.get(id)!.seats;
  return (
    <li>
      <button
        type="button"
        className="d-cell"
        data-table={id}
        data-late={late ? tone(status) : undefined}
        aria-pressed={selected}
        aria-label={`${tableName(id)}, ${seats} seats, ${STATE_SENTENCE[status]}${time && `, ${time}`}`}
        onClick={() => onSelect(selected ? null : id)}
      >
        {selected && <Mark group="table" at={id} className="d-soft-mark" />}
        <span className="d-fill" data-tone={tone(status)} style={{ transform: `scaleY(${fill})` }} />
        {late && <span className="d-ring" data-tone={tone(status)} />}
        <TableGlyph id={id} status={status} guests={guests} />
        <span className="d-cell-word">{STATE_WORD[status]}</span>
        <span className="d-cell-time tnum">{time || `${seats} seats`}</span>
      </button>
    </li>
  );
});

/** How far a table is on its way to an alert, 0 to 1. The tile fills up with it. */
function towardsAlert(t: TableState): number {
  if (t.status === 'waiting') return Math.min(1, t.timer / WAITER_ALERT_SECONDS);
  if (t.status === 'dirty') return Math.min(1, t.timer / DIRTY_ALERT_SECONDS);
  return 0;
}

function Count({ tone: color, n, word }: { tone: string; n: number; word: string }) {
  return (
    <div>
      <dt><i className="d-dot" data-tone={color} /><span>{word}</span></dt>
      <dd className="tnum"><Roll n={n} /></dd>
    </div>
  );
}

interface DetailProps {
  sim: Sim;
  tableId: string;
  actions: FloorActions;
  onClose: () => void;
}

/** The selected table: what is going on, and what you can do about it. */
export function TableDetail({ sim, tableId, actions, onClose }: DetailProps) {
  const { tables, time } = useSimState(sim);
  const t = tables.find((x) => x.id === tableId);
  if (!t) return null;
  const seats = TABLE_BY_ID.get(t.id)!.seats;
  const problem = actions.problem('detail');
  return (
    <motion.section className="d-detail" aria-label={`${tableName(t.id)}, selected`}
      initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={MOVE}>
      <div className="d-detail-id">
        <TableGlyph key={t.id} id={t.id} status={t.status} guests={t.partyId ? t.partySize : 0} scale={1.15} />
        <div>
          <h2>{tableName(t.id)}</h2>
          <p><i className="d-dot" data-tone={tone(t.status)} />{STATE_NOTE[t.status]}</p>
        </div>
      </div>
      <dl className="d-facts">{facts(t, seats, time).map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="tnum">{v}</dd></div>)}</dl>
      <div className="d-detail-do">
        {problem && <p className="d-problem">{problem}</p>}
        <DetailActions t={t} actions={actions} />
      </div>
      <button type="button" className="d-icon d-detail-x" onClick={onClose} aria-label="Close table details">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </button>
    </motion.section>
  );
}

function facts(t: TableState, seats: number, now: number): Array<[string, string]> {
  const free: [string, string] = ['Free in about', about(t.freeIn)];
  if (t.status === 'free') return [['Seats', String(seats)], ['Free', 'Now']];
  if (t.status === 'dirty') return [['Seats', String(seats)], ['Guests left', `${mmss(t.timer)} ago`], free];
  const seatedFor = t.seatedAt === null ? t.timer : now - t.seatedAt;
  return [
    ['Party', `${t.partySize} of ${seats} seats`],
    ['Seated for', mmss(seatedFor)],
    ['First waiter', t.greetedAt !== null && t.seatedAt !== null ? `after ${mmss(t.greetedAt - t.seatedAt)}` : 'Not yet'],
    free,
  ];
}

function DetailActions({ t, actions }: { t: TableState; actions: FloorActions }) {
  if (t.status === 'free') return <p className="d-quiet">Ready for up to {TABLE_BY_ID.get(t.id)!.seats} guests.</p>;
  if (t.status === 'dirty') {
    const sent = actions.isSent('busser', t.id);
    return (
      <button type="button" className="d-btn" disabled={sent} onClick={() => actions.act('busser', t.id, 'detail')}>
        {sent ? 'On the way' : 'Send busser'}
      </button>
    );
  }
  const waiter = actions.isSent('waiter', t.id);
  const leaving = actions.isSent('finish', t.id);
  return (
    <>
      {!leaving && (
        <button type="button" className={t.status === 'waiting' ? 'd-btn' : 'd-btn d-btn-2'} disabled={waiter} onClick={() => actions.act('waiter', t.id, 'detail')}>
          {waiter ? 'Waiter on the way' : 'Send waiter'}
        </button>
      )}
      <button type="button" className="d-btn d-btn-2" disabled={leaving} onClick={() => actions.act('finish', t.id, 'detail')}>
        {leaving ? 'Guests are leaving' : 'Guests leave now'}
      </button>
    </>
  );
}
