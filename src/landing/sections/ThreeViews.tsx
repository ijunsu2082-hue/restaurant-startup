import { motion, useMotionTemplate, useMotionValueEvent, useScroll, useSpring, useTransform, type MotionValue } from 'motion/react';
import { lazy, useRef, useState, useSyncExternalStore } from 'react';
import type { Sim, TableState } from '../../sim/types';
import { useSimState } from '../../sim/useSim';
import { TABLES } from '../../sim/layout';
import { clockLabel, mmss, tableName } from '../../ui/format';
import { STATUS_WORD } from '../glyphs';
import { SceneSlot } from '../kit/SceneSlot';
import { useNear, useReducedMotion } from '../kit/hooks';

const FloorScene = lazy(() => import('../../scene/FloorScene').then((m) => ({ default: m.FloorScene })));

/**
 * One scroll through the section, 0 to 1, and what the picture shows along the way (see `story` in scene/types).
 * The flat stretches are pauses, long enough to read the step.
 */
const SCROLL = [0, 0.1, 0.4, 0.55, 0.88, 1];
const STORY = [0, 0, 1, 1, 2, 2];

const STEPS = [
  {
    title: 'What the camera sees', from: 0, to: 0.16, stop: 0.04,
    text: 'This is the ordinary picture from a security camera above the main floor. Everything you need is in it, but nobody on a busy shift has time to stand and watch it.',
  },
  {
    title: 'What Housecount finds', from: 0.16, to: 0.62, stop: 0.48,
    text: 'Housecount picks out the people and the tables in that same picture. When guests sit down, it starts a timer for their table. When a waiter arrives, it notes that too.',
  },
  {
    title: 'What your staff see', from: 0.62, to: 1, stop: 0.95,
    text: 'The floor plan, with a colour and a timer on every table. Green is free, red is seated, amber needs clearing. If a table is waiting too long, its number goes out as an alert.',
  },
];

export function ThreeViews({ sim, speed, prepare }: { sim: Sim; speed: number; prepare: boolean }) {
  const reduced = useReducedMotion();
  const track = useRef<HTMLDivElement>(null);
  const near = useNear(track, '150px');
  const [mounted, setMounted] = useState(false);
  if ((near || prepare) && !mounted) setMounted(true);

  const [active, setActive] = useState(0);
  const followed = useFollowedTable(sim);
  const story = useRef(0);

  // The scroll position is never touched; the picture only follows it with a little weight, so wheel steps look smooth.
  const { scrollYProgress } = useScroll({ target: track, offset: ['start start', 'end end'] });
  const progress = useSpring(scrollYProgress, { stiffness: 170, damping: 32, mass: 0.5, restDelta: 0.0005 });
  const storyAt = useTransform(progress, SCROLL, STORY);
  useMotionValueEvent(storyAt, 'change', (v) => { if (!reduced) story.current = v; });
  useMotionValueEvent(progress, 'change', (p) => {
    if (!reduced) setActive(p < STEPS[1].from ? 0 : p < STEPS[2].from ? 1 : 2);
  });

  // The stage arrives as a smaller, rounded picture and grows to the full width as it reaches the top.
  const { scrollYProgress: enter } = useScroll({ target: track, offset: ['start 90%', 'start start'] });
  const scale = useTransform(enter, [0, 1], [0.8, 1]);
  const round = useTransform(enter, [0, 0.8, 1], [32, 22, 0]);
  const clip = useMotionTemplate`inset(0 round ${round}px)`;

  const choose = (index: number) => {
    if (reduced) {
      story.current = index;
      setActive(index);
      return;
    }
    const box = track.current!.getBoundingClientRect();
    const range = box.height - window.innerHeight;
    window.scrollTo({ top: window.scrollY + box.top + range * STEPS[index].stop, behavior: 'smooth' });
  };

  return (
    <section className="l-how" id="how">
      <div className="l-wrap"><h2>One moment on the floor, seen three ways</h2></div>
      <div className="l-track" ref={track} data-still={reduced}>
        <motion.div className="l-stage" style={reduced ? undefined : { scale, clipPath: clip }}>
          <div className="l-picture">
            <SceneSlot>
              {mounted && (
                <FloorScene
                  sim={sim} view="CAM 2" story={story} interactive={false} className="l-scene"
                  selectedTableId={active === 0 ? null : followed}
                />
              )}
            </SceneSlot>
          </div>
          <div className="l-band">
            <Caption sim={sim} step={active} speed={speed} tableId={followed} />
            <div className="l-steps" role="group" aria-label="Three views of the same moment">
              {STEPS.map((step, i) => (
                <div className="l-step" key={step.title} data-on={i === active}>
                  <StepLine progress={progress} from={step.from} to={step.to} full={reduced ? i <= active : null} />
                  <button type="button" aria-current={i === active ? 'step' : undefined} onClick={() => choose(i)}>{step.title}</button>
                  <p>{step.text}</p>
                </div>
              ))}
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

function StepLine({ progress, from, to, full }: { progress: MotionValue<number>; from: number; to: number; full: boolean | null }) {
  const scaleX = useTransform(progress, [from, to], [0, 1]);
  return <span className="l-step-line" aria-hidden="true"><motion.i style={{ scaleX: full === null ? scaleX : Number(full) }} /></span>;
}

/** Tables in clear sight of CAM 2, best first. */
const IN_VIEW = ['T7', 'T8', 'T11', 'T12', 'T10', 'T6'];
const isSeated = (t?: TableState) => t?.status === 'waiting' || t?.status === 'served';

/** Follow one seated table so the three views can be compared on the same facts. Re-renders only when it changes. */
function useFollowedTable(sim: Sim): string | null {
  const current = useRef<string | null>(null);
  return useSyncExternalStore(sim.subscribe, () => {
    const byId = (id: string | null) => sim.state.tables.find((t) => t.id === id);
    if (!isSeated(byId(current.current))) {
      const seated = IN_VIEW.filter((id) => isSeated(byId(id)));
      current.current = seated.find((id) => byId(id)?.status === 'waiting') ?? seated[0] ?? null;
    }
    return current.current;
  });
}

function Caption({ sim, step, speed, tableId }: { sim: Sim; step: number; speed: number; tableId: string | null }) {
  const state = useSimState(sim);
  const table = state.tables.find((t) => t.id === tableId);
  const seats = TABLES.find((t) => t.id === tableId)?.seats;
  let text = 'No one is seated in this part of the room right now.';
  if (table) {
    const name = tableName(table.id);
    text = [
      `${name} is in this picture. From here it is just people sitting down.`,
      `${name}: ${table.partySize} guests at a table for ${seats}, seated ${mmss(table.timer)} ago.`,
      `${name}: ${STATUS_WORD[table.status].toLowerCase()}, ${mmss(table.timer)} on the timer.`,
    ][step];
  }
  return (
    <p className="l-caption tnum">
      <b>{clockLabel(state.clock)}</b>
      <span key={step}>{text}</span>
      <small>Simulated restaurant, {speed} times real speed</small>
    </p>
  );
}
