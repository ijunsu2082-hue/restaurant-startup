import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { weeklyReport } from '../../sim/report';
import type { WeeklyReport } from '../../sim/types';
import { useEntrance } from '../kit/hooks';

const DAY_NAMES: Record<string, string> = {
  Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday',
};
const hourName = (h: number) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five'];
const waiters = (n: number) => `${COUNT[n] ?? n} ${n === 1 ? 'waiter' : 'waiters'}`;

interface Findings {
  peak: { day: number; hour: number };
  friday: number;
  /** Waiters missing per hour on Friday, negative when the rota has more than needed. */
  gaps: number[];
  /** Index of the hour with the largest gap. */
  worst: number;
}

function findings(r: WeeklyReport): Findings {
  let peak = { day: 0, hour: 0 };
  r.guests.forEach((row, day) => row.forEach((n, hour) => {
    if (n > r.guests[peak.day][peak.hour]) peak = { day, hour };
  }));
  const friday = Math.max(0, r.days.indexOf('Fri'));
  const gaps = r.staff[friday].map((need, i) => need - r.rota[friday][i]);
  return { peak, friday, gaps, worst: gaps.indexOf(Math.max(...gaps)) };
}

export function Week() {
  const report = useMemo(weeklyReport, []);
  const found = useMemo(() => findings(report), [report]);
  return (
    <section className="l-week" id="week">
      <div className="l-wrap">
        <h2>{headline(report, found)}</h2>
        <p className="l-week-intro">
          Fourtop counts every seating, so at the end of the week you can see when the room was full and put the right
          number of waiters on. This is a sample week from the demo restaurant.
        </p>
        <div className="l-week-grid">
          <Heatmap report={report} found={found} />
          <Friday report={report} found={found} />
        </div>
      </div>
    </section>
  );
}

/** The point of the section, read off the data: when Friday runs short, or that it does not. */
function headline(r: WeeklyReport, { gaps, worst }: Findings): string {
  if (gaps[worst] <= 0) return 'Friday has enough waiters at every hour';
  let from = worst;
  let to = worst;
  while (gaps[from - 1] > 0) from--;
  while (gaps[to + 1] > 0) to++;
  return `Friday is ${waiters(gaps[worst])} short from ${r.hours[from] % 12 || 12} to ${hourName(r.hours[to] + 1)}`;
}

/** Two steps of one blue, so the middle of the scale stays blue rather than grey. */
function shade(share: number): string {
  return share < 0.6
    ? `color-mix(in oklab, var(--blue) ${Math.round((share / 0.6) * 100)}%, #edf1fb)`
    : `color-mix(in oklab, var(--blue-deep) ${Math.round(((share - 0.6) / 0.4) * 100)}%, var(--blue))`;
}

function Heatmap({ report, found }: { report: WeeklyReport; found: Findings }) {
  const [cell, setCell] = useState(found.peak);
  const [numbers, setNumbers] = useState(false);
  const max = report.guests[found.peak.day][found.peak.hour] || 1;
  const ref = useRef<HTMLTableElement>(null);
  const phase = useEntrance(ref);
  return (
    <figure className="l-heat">
      <figcaption>
        <h3>Guests in the room, by hour</h3>
        <p className="tnum">
          <b>{report.guests[cell.day][cell.hour]} guests</b> on {DAY_NAMES[report.days[cell.day]]} at {hourName(report.hours[cell.hour])}
        </p>
      </figcaption>
      <table ref={ref} data-phase={phase} className={`tnum${numbers ? ' has-numbers' : ''}`} onPointerLeave={() => setCell(found.peak)}>
        <thead>
          <tr>
            <td />
            {report.hours.map((h) => <th key={h} scope="col"><span className="sr-only">{hourName(h)}</span><span aria-hidden="true">{h % 12 || 12}</span></th>)}
          </tr>
        </thead>
        <tbody>
          {report.days.map((day, d) => (
            <tr key={day}>
              <th scope="row">{day}</th>
              {report.guests[d].map((n, h) => {
                const share = n / max;
                return (
                  <td
                    key={report.hours[h]}
                    className={cell.day === d && cell.hour === h ? 'is-on' : undefined}
                    style={{
                      '--shade': shade(share),
                      // The week passes hour by hour, and the busiest hours take longest to reach full strength.
                      '--wait': `${(d * report.hours.length + h) * 15}ms`,
                      '--settle': `${Math.round(260 + share * 1100)}ms`,
                      color: share > 0.44 ? 'var(--white)' : 'var(--ink)',
                    } as CSSProperties}
                    onPointerEnter={() => setCell({ day: d, hour: h })}
                    onClick={() => setCell({ day: d, hour: h })}
                  >
                    <span>{n}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="l-heat-foot">
        <span className="l-scale tnum">0 <i aria-hidden="true" /> {max} guests</span>
        <button type="button" className="l-text-button" aria-pressed={numbers} onClick={() => setNumbers(!numbers)}>
          {numbers ? 'Hide the numbers' : 'Show the numbers'}
        </button>
      </div>
    </figure>
  );
}

function Friday({ report, found }: { report: WeeklyReport; found: Findings }) {
  const need = report.staff[found.friday];
  const have = report.rota[found.friday];
  const [hour, setHour] = useState(found.worst);
  const spare = found.gaps.some((g) => g < 0);
  const ref = useRef<HTMLDivElement>(null);
  const phase = useEntrance(ref);
  return (
    <figure className="l-friday">
      <figcaption>
        <h3>Waiters on Friday, needed and on the rota</h3>
        <p className="tnum"><b>{need[hour]} needed</b>, {have[hour]} on the rota at {hourName(report.hours[hour])}</p>
      </figcaption>
      <div ref={ref} data-phase={phase} className="l-blocks tnum" aria-hidden="true" onPointerLeave={() => setHour(found.worst)}>
        {report.hours.map((h, i) => (
          <div
            key={h} className={`l-block-col${hour === i ? ' is-on' : ''}`} style={{ '--col': i } as CSSProperties}
            onPointerEnter={() => setHour(i)} onClick={() => setHour(i)}
          >
            {found.gaps[i] > 0 && <b>+{found.gaps[i]}</b>}
            {Array.from({ length: Math.max(need[i], have[i]) }, (_, n) => {
              const kind = n >= have[i] ? 'add' : n >= need[i] ? 'spare' : 'have';
              return <i key={n} className={`l-block-${kind}`} style={{ '--row': n } as CSSProperties} />;
            }).reverse()}
            <span>{h % 12 || 12}</span>
          </div>
        ))}
      </div>
      <ul className="l-legend">
        <li><i className="l-block-have" /> On the rota</li>
        <li><i className="l-block-add" /> To add</li>
        {spare && <li><i className="l-block-spare" /> More than needed</li>}
      </ul>
      <table className="sr-only">
        <caption>Waiters on Friday by hour</caption>
        <thead><tr><th>Hour</th><th>Needed</th><th>On the rota</th></tr></thead>
        <tbody>
          {report.hours.map((h, i) => <tr key={h}><th scope="row">{hourName(h)}</th><td>{need[i]}</td><td>{have[i]}</td></tr>)}
        </tbody>
      </table>
    </figure>
  );
}
