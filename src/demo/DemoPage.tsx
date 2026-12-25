import { AnimatePresence, MotionConfig } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { createSim } from '../sim/engine';
import { useSimClock } from '../sim/useSim';
import './demo.css';
import { Alerts, Door } from './Rail';
import { FIRST_VIEW, Stage, type StageView } from './Stage';
import { TableDetail, Tables } from './Tables';
import { TopBar } from './TopBar';
import { useAlertFeed } from './useAlertFeed';
import { useFloorActions } from './useFloorActions';
import { Week } from './Week';

export default function DemoPage() {
  const [sim] = useState(() => createSim({ speed: 20 }));
  useSimClock(sim);

  const [params] = useSearchParams();
  const tab = params.get('tab') === 'week' ? 'week' : 'live';

  const [visited, setVisited] = useState(tab === 'live');
  if (tab === 'live' && !visited) setVisited(true);

  const [selected, setSelected] = useState<string | null>(null);
  const [stage, setStage] = useState<StageView>(FIRST_VIEW);
  const { toasts, spoken, say, outcome, clear: clearFeed } = useAlertFeed(sim);
  const actions = useFloorActions(sim, say);
  const { clear: clearActions } = actions;

  const reset = useCallback(() => {
    sim.reset();
    clearFeed();
    clearActions();
    setSelected(null);
    say('The evening starts again');
  }, [sim, clearFeed, clearActions, say]);

  const deselect = useCallback(() => setSelected(null), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelected(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const before = document.title;
    document.title = tab === 'week' ? 'This week, Housecount demo' : 'Live floor, Housecount demo';
    return () => {
      document.title = before;
    };
  }, [tab]);

  // The room builds itself and the panels slide in around it once, not every time the tab comes back.
  // Coming from the landing page the room is already standing, so it is not built a second time.
  const roomBuilt = Boolean(useLocation().state?.roomBuilt);
  const [opening, setOpening] = useState(tab === 'live' && !roomBuilt);
  useEffect(() => {
    if (!opening) return;
    if (tab !== 'live') return setOpening(false);
    const t = window.setTimeout(() => setOpening(false), 2500);
    return () => window.clearTimeout(t);
  }, [opening, tab]);

  return (
    <MotionConfig reducedMotion="user">
    <div className="d-app" data-tab={tab} data-opening={opening || undefined}>
      <TopBar sim={sim} tab={tab} onReset={reset} />
      {tab === 'week' && <Week />}
      {/* Kept once built, and only hidden: the 3D rooms take a moment to make and pause by themselves out of sight. */}
      {(tab === 'live' || visited) && (
        <main className="d-live" hidden={tab !== 'live'}>
          <h1 className="sr-only">Live floor</h1>
          <Stage sim={sim} value={stage} onChange={setStage} selected={selected} onSelect={setSelected} toasts={toasts} intro={opening}>
            <AnimatePresence>
              {selected && <TableDetail key="detail" sim={sim} tableId={selected} actions={actions} onClose={deselect} />}
            </AnimatePresence>
          </Stage>
          <Alerts sim={sim} outcome={outcome} selected={selected} onSelect={setSelected} actions={actions} />
          <Tables sim={sim} selected={selected} onSelect={setSelected} />
          <Door sim={sim} onSelect={setSelected} actions={actions} />
        </main>
      )}
      <p className="sr-only" role="status" aria-live="polite">{spoken}</p>
    </div>
    </MotionConfig>
  );
}
