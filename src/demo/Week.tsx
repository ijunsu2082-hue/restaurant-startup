import { AnimatePresence, motion } from 'motion/react';
import { type CSSProperties, type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { weeklyReport } from '../sim/report';
import type { WeeklyReport } from '../sim/types';
import { mmss } from '../ui/format';
import { EASE, Mark } from './fx';
import { changesForDay, dayName, findings, headline, hourName, hourShort, span, waiters } from './weekMath';

export function Week() {
  const report = useMemo(weeklyReport, []);
  const found = useMemo(() => findings(report), [report]);
  const [day, setDay] = useState(found.short?.day ?? found.busiest.day);
  const { busiest } = found;
  return (
    <main className="d-week">
      <header className="d-week-lead">
        <h1>{headline(report, found)}</h1>
        <p>
          Over the week the rota is {found.shortHours} waiter hours short in some places and {found.overHours} over in others.
          The busiest hour was {dayName(report.days[busiest.day])} at {hourName(busiest.hour)}, with {busiest.guests} guests.
          This is sample data for a made-up week.
        </p>
      </header>
      <div className="d-week-charts">
        <Heatmap r={report} peak={busiest} />
        <Staffing r={report} day={day} onDay={setDay} />
      </div>
      <Changes r={report} day={day} onDay={setDay} />
    </main>
  );
}

function Heatmap({ r, peak }: { r: WeeklyReport; peak: { day: number; hour: number } }) {
  const [numbers, setNumbers] = useState(false);
  const peakCell: [number, number] = [peak.day, r.hours.indexOf(peak.hour)];
  const [at, setAt] = useState(peakCell); // the one cell Tab lands on
  const [tip, setTip] = useState<{ d: number; h: number; x: number; y: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const flat = r.guests.flat();
  const max = Math.max(...flat);
  const min = Math.min(...flat);

  const point = (el: HTMLElement, d: number, h: number) => {
    const box = wrap.current!.getBoundingClientRect();
    const cell = el.getBoundingClientRect();
    const x = Math.min(Math.max(cell.left - box.left + cell.width / 2, 70), box.width - 70);
    setTip({ d, h, x, y: cell.top - box.top });
  };
  const onKey = (e: KeyboardEvent<HTMLTableCellElement>, d: number, h: number) => {
    const move = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
    if (!move) return;
    e.preventDefault();
    const to: [number, number] = [
      Math.min(r.days.length - 1, Math.max(0, d + move[0])),
      Math.min(r.hours.length - 1, Math.max(0, h + move[1])),
    ];
    setAt(to);
    wrap.current?.querySelector<HTMLElement>(`[data-cell="${to[0]}-${to[1]}"]`)?.focus();
  };

  return (
    <section className="d-heat" aria-labelledby="d-heat-h">
      <div className="d-week-head">
        <h2 id="d-heat-h" className="d-h">Guests served, by day and hour</h2>
        <div className="d-scale" aria-hidden="true"><span>{min}</span><i /><span>{max} guests</span></div>
        <label className="d-check"><input type="checkbox" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} /><span>Show numbers</span></label>
      </div>
      <div className="d-heat-wrap" ref={wrap} onPointerLeave={() => setTip(null)}>
        <table role="grid" aria-labelledby="d-heat-h">
          <thead>
            <tr>
              <td />
              {r.hours.map((h) => <th key={h} scope="col"><span className="sr-only">{hourName(h)}</span><HourLabel h={h} /></th>)}
              <th scope="col" className="d-heat-greet">First waiter</th>
            </tr>
          </thead>
          <tbody>
            {r.days.map((name, d) => (
              <tr key={name}>
                <th scope="row"><span aria-hidden="true">{name}</span><span className="sr-only">{dayName(name)}</span></th>
                {r.hours.map((hour, h) => {
                  const n = r.guests[d][h];
                  const share = max > min ? (n - min) / (max - min) : 0;
                  const isPeak = d === peakCell[0] && h === peakCell[1];
                  return (
                    <td
                      key={hour}
                      data-cell={`${d}-${h}`}
                      tabIndex={at[0] === d && at[1] === h ? 0 : -1}
                      style={{ '--tint': tint(share), '--wait': `${h * 34 + d * 12}ms` } as CSSProperties}
                      data-dark={share > 0.34 || undefined}
                      data-on={(tip?.d === d && tip.h === h) || undefined}
                      onPointerEnter={(e) => point(e.currentTarget, d, h)}
                      onClick={(e) => { setAt([d, h]); point(e.currentTarget, d, h); }}
                      onFocus={(e) => point(e.currentTarget, d, h)}
                      onBlur={() => setTip(null)}
                      onKeyDown={(e) => onKey(e, d, h)}
                    >
                      <span className={numbers || isPeak ? 'tnum' : 'sr-only'}>{n}</span>
                    </td>
                  );
                })}
                <td className="d-heat-greet tnum">{mmss(r.avgGreetByDay[d])}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {tip && (
          <div className="d-tip" aria-hidden="true" style={{ left: tip.x, top: tip.y }}>
            <strong>{r.guests[tip.d][tip.h]} guests</strong>
            {r.days[tip.d]}, {span(r.hours[tip.h], r.hours[tip.h] + 1)}
          </div>
        )}
      </div>
    </section>
  );
}

/** One hue, light to dark, by way of the brand blue so the middle never goes grey. */
function tint(share: number): string {
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  return share < 0.6
    ? `color-mix(in oklab, var(--blue) ${pct(share / 0.6)}, #e8eefc)`
    : `color-mix(in oklab, var(--blue-night) ${pct((share - 0.6) / 0.4)}, var(--blue))`;
}

const HourLabel = ({ h }: { h: number }) => (
  <span aria-hidden="true" className="d-hour"><span>{hourName(h)}</span><span>{hourShort(h)}</span></span>
);

function gapWord(gap: number): string {
  return gap > 0 ? `${gap} short` : gap < 0 ? `${-gap} over` : 'Fits';
}

function Staffing({ r, day, onDay }: { r: WeeklyReport; day: number; onDay: (d: number) => void }) {
  const peak = Math.max(...r.guests[day]);
  const most = Math.max(...r.staff.flat(), ...r.rota.flat());
  return (
    <section className="d-staff" aria-labelledby="d-staff-h">
      <div className="d-week-head">
        <h2 id="d-staff-h" className="d-h">Waiters needed and waiters on the rota</h2>
        <div className="d-days" role="group" aria-label="Day">
          {r.days.map((name, d) => (
            <button key={name} type="button" aria-pressed={d === day} aria-label={dayName(name)} onClick={() => onDay(d)}>
              {d === day && <Mark group="day" at={d} className="d-day-mark" />}
              <span>{name}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="d-staff-sum" aria-live="polite">
        {dayName(r.days[day])} peaks at {peak} guests served in an hour. Tables wait {mmss(r.avgGreetByDay[day])} for their first waiter on average.
      </p>
      <ul className="d-key" aria-hidden="true">
        <li><i className="d-unit" data-kind="on" />On the rota and needed</li>
        <li><i className="d-unit" data-kind="short" />Short: needed, nobody on the rota</li>
        <li><i className="d-unit" data-kind="over" />Over: on the rota, not needed</li>
      </ul>
      <div className="d-hours" style={{ '--most': most } as CSSProperties}>
        <div className="d-hours-side" aria-hidden="true"><span>Needed</span><span>On the rota</span></div>
        <ol>
          {r.hours.map((hour, h) => {
            const need = r.staff[day][h];
            const have = r.rota[day][h];
            const gap = need - have;
            const kind = gap > 0 ? 'short' : gap < 0 ? 'over' : 'right';
            return (
              <li key={hour} data-kind={kind}>
                <span className="d-units" aria-hidden="true">
                  <AnimatePresence>
                    {Array.from({ length: Math.max(need, have) }, (_, i) => (
                      <motion.i key={i} className="d-unit" data-kind={i < Math.min(need, have) ? 'on' : kind}
                        initial={{ opacity: 0, y: 10, scale: 0.5 }} animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.28, ease: EASE, delay: h * 0.016 + i * 0.04 } }}
                        exit={{ opacity: 0, scale: 0.5, transition: { duration: 0.12 } }} />
                    ))}
                  </AnimatePresence>
                </span>
                <span className="d-hours-h"><span className="sr-only">{hourName(hour)}: </span><HourLabel h={hour} /></span>
                <span className="d-hours-n tnum"><span className="d-on-small">Need </span>{need}<span className="sr-only"> needed, </span></span>
                <span className="d-hours-n tnum"><span className="d-on-small">Rota </span>{have}<span className="sr-only"> on the rota, </span></span>
                <strong>{gapWord(gap)}</strong>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

function Changes({ r, day, onDay }: { r: WeeklyReport; day: number; onDay: (d: number) => void }) {
  const byDay = r.days.map((_, d) => changesForDay(r, d));
  const any = byDay.some((c) => c.length);
  return (
    <section className="d-changes" aria-labelledby="d-changes-h">
      <h2 id="d-changes-h" className="d-h">Suggested rota changes</h2>
      {!any && <p className="d-quiet">None. The rota fits the week.</p>}
      <ul>
        {byDay.map((list, d) =>
          list.length ? (
            <li key={r.days[d]}>
              <button type="button" aria-pressed={d === day} onClick={() => onDay(d)}>
                {d === day && <Mark group="change" at={d} className="d-soft-mark" />}
                <strong>{dayName(r.days[d])}</strong>
                {list.map((c) => (
                  <span key={`${c.from}-${c.to}-${c.by}`} data-kind={c.by > 0 ? 'add' : 'less'}>
                    <span>{span(c.from, c.to)}</span>
                    <span>{c.by > 0 ? `Add ${waiters(c.by)}` : `Take off ${waiters(-c.by)}`}</span>
                  </span>
                ))}
              </button>
            </li>
          ) : null,
        )}
      </ul>
    </section>
  );
}
