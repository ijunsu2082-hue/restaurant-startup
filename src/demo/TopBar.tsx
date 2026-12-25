import { memo } from 'react';
import { Link } from 'react-router-dom';
import type { Sim } from '../sim/types';
import { useSimState } from '../sim/useSim';
import { clockLabel } from '../ui/format';
import { Logo } from '../ui/Logo';
import { Mark } from './fx';

const SPEEDS = [1, 10, 20, 60];

export const TopBar = memo(function TopBar({ sim, tab, onReset }: { sim: Sim; tab: 'live' | 'week'; onReset: () => void }) {
  const state = useSimState(sim);
  const [time, half] = clockLabel(state.clock).split(' ');
  const open = state.alerts.filter((a) => a.resolvedAt === null).length;
  return (
    <header className="d-top">
      <Link to="/" className="d-home" aria-label="Housecount, back to the home page"><Logo size={24} /></Link>
      <nav className="d-tabs" aria-label="Demo">
        <Link to="/demo" replace aria-current={tab === 'live' ? 'page' : undefined}>
          Live floor
          {tab === 'live' && <Mark group="tab" at={tab} className="d-tab-mark" />}
          {tab === 'week' && open > 0 && <span className="d-tab-n tnum" aria-label={`${open} open alerts`}>{open}</span>}
        </Link>
        <Link to="/demo?tab=week" replace aria-current={tab === 'week' ? 'page' : undefined}>
          This week
          {tab === 'week' && <Mark group="tab" at={tab} className="d-tab-mark" />}
        </Link>
      </nav>
      <p className="d-sample">Simulated data</p>
      {tab === 'live' && <div className="d-time">
        <p className="d-clock tnum"><span className="sr-only">Restaurant time </span>{time}<span> {half}</span></p>
        <button type="button" className="d-icon d-play" onClick={() => sim.setRunning(!state.running)} aria-label={state.running ? 'Pause the evening' : 'Play the evening'}>
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            {state.running ? <path d="M4 3h3.5v12H4zM10.5 3H14v12h-3.5z" fill="currentColor" /> : <path d="M5 2.6v12.8L15.4 9z" fill="currentColor" />}
          </svg>
        </button>
        <div className="d-speeds" role="group" aria-label="Clock speed">
          {SPEEDS.map((s) => (
            <button key={s} type="button" className="tnum" aria-pressed={state.speed === s} onClick={() => sim.setSpeed(s)}>
              {state.speed === s && <Mark group="speed" at={s} className="d-soft-mark" />}
              <span>{s}x</span>
            </button>
          ))}
        </div>
        <button type="button" className="d-link d-reset" onClick={onReset}>Reset</button>
      </div>}
    </header>
  );
});
