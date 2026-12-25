import { AnimatePresence, motion, useScroll, useTransform } from 'motion/react';
import { lazy, useEffect, useRef, useState, type CSSProperties } from 'react';
import { DOOR, TABLES } from '../../sim/layout';
import type { Alert, Sim, TableState } from '../../sim/types';
import { useSimState } from '../../sim/useSim';
import { useMedia, useNear, useReducedMotion } from '../kit/hooks';
import { SceneSlot } from '../kit/SceneSlot';
import { DemoLink } from '../kit/DemoLink';
import { EASE_OUT, MID } from '../kit/motion';
import { Roll } from '../kit/Roll';

const FloorScene = lazy(() => import('../../scene/FloorScene').then((m) => ({ default: m.FloorScene })));

const TITLE = 'See every table live, from the cameras you already have';

interface HeroProps {
  sim: Sim;
  playing: boolean;
  onPlaying: (playing: boolean) => void;
}

/** How the counts start: in step with the room as it lights up, or at once when the room is late or missing. */
type Opening = 'with-room' | 'at-once' | null;

/** The scene's opening runs for about 3.7 seconds. */
const OPENING = 4200;

export function Hero({ sim, playing, onPlaying, onSettled }: HeroProps & { onSettled: (settled: boolean) => void }) {
  const ref = useRef<HTMLElement>(null);
  const near = useNear(ref, '200px');
  const reduced = useReducedMotion();
  const stacked = useMedia('(max-width: 900px)');
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState<Opening>(null);
  const [onReady] = useState(() => () => setOpen((was) => was ?? 'with-room'));
  // The scene says when its opening starts. If it never does (no WebGL, or it failed to load), show the counts anyway.
  useEffect(() => {
    const timer = window.setTimeout(() => setOpen((was) => was ?? 'at-once'), 7000);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => onSettled(true), OPENING);
    return () => window.clearTimeout(timer);
  }, [open, onSettled]);

  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] });
  const still = reduced || stacked;
  const roomY = useTransform(scrollYProgress, [0, 1], ['0%', still ? '0%' : '16%']);
  const roomScale = useTransform(scrollYProgress, [0, 1], [1, still ? 1 : 1.12]);
  const textY = useTransform(scrollYProgress, [0, 1], [0, still ? 0 : -70]);

  return (
    <section className="l-hero l-on-blue" ref={ref}>
      <motion.div className="l-hero-text" style={{ y: textY }}>
        <Title />
        <p>
          Housecount reads your security cameras and keeps a floor plan up to date. Staff can see which tables are free,
          who has sat 5 minutes without a waiter, and what needs clearing.
        </p>
        <div className="l-actions">
          <DemoLink from=".l-hero-scene" />
          <a href="#how" className="l-quiet l-link">See how it works</a>
        </div>
      </motion.div>
      <motion.div className="l-hero-scene" style={{ y: roomY, scale: roomScale }}>
        <SceneSlot>
          {(near || mounted) && (
            <>
              <FloorScene sim={sim} view="overview" interactive={false} showStatus intro onReady={onReady} className="l-scene" />
              <Mounted onMount={() => setMounted(true)} />
            </>
          )}
        </SceneSlot>
      </motion.div>
      <HeroStatus sim={sim} playing={playing} onPlaying={onPlaying} open={open} reduced={reduced} />
    </section>
  );
}

function Mounted({ onMount }: { onMount: () => void }) {
  useEffect(onMount, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Each word rises out of its own mask, one just after the other, so the lines follow however the title wraps. */
function Title() {
  const words = TITLE.split(' ');
  return (
    <h1>
      {words.map((word, i) => (
        <span className="l-mask" key={i} style={{ '--i': i } as CSSProperties}>
          <span>{word}</span>{i < words.length - 1 ? ' ' : ''}
        </span>
      ))}
    </h1>
  );
}

function newest(alerts: Alert[]): Alert | undefined {
  const shown = alerts.filter((a) => a.kind !== 'table-ready');
  return shown.find((a) => a.resolvedAt === null) ?? shown[0];
}

const count = (tables: TableState[], ...status: Array<TableState['status']>) =>
  String(tables.filter((t) => status.includes(t.status)).length);

/** When the scene's opening lights the tables up, in milliseconds, and in which order: nearest the door first. */
const LIGHTS_FROM = 2450;
const LIGHTS_STEP = 65;
const LIGHTS_ORDER = [...TABLES]
  .sort((a, b) => Math.hypot(a.x - DOOR.x, a.z - DOOR.z) - Math.hypot(b.x - DOOR.x, b.z - DOOR.z))
  .map((t) => t.id);

/** The colour key doubles as the live count, so the first screen teaches the three states. */
function HeroStatus({ sim, playing, onPlaying, open, reduced }: HeroProps & { open: Opening; reduced: boolean }) {
  const { alerts, tables } = useSimState(sim);
  const [lit, setLit] = useState(reduced ? tables.length : 0);
  useEffect(() => {
    if (!open || lit >= tables.length) return;
    const timer = window.setTimeout(() => setLit(lit + 1), lit === 0 && open === 'with-room' ? LIGHTS_FROM : LIGHTS_STEP);
    return () => window.clearTimeout(timer);
  }, [open, lit, tables.length]);

  const seen = tables.filter((t) => LIGHTS_ORDER.indexOf(t.id) < lit);
  const alert = newest(alerts);
  const sorted = alert && alert.resolvedAt !== null;
  return (
    <div className="l-hero-status">
      <ul className="l-key tnum" aria-label="Tables right now">
        <li><i className="l-dot l-dot-free" /><b><Roll>{count(seen, 'free')}</Roll></b> free</li>
        <li><i className="l-dot l-dot-served" /><b><Roll>{count(seen, 'waiting', 'served')}</Roll></b> seated</li>
        <li><i className="l-dot l-dot-dirty" /><b><Roll>{count(seen, 'dirty')}</Roll></b> to clear</li>
      </ul>
      <div className="l-live-alert">
        <AnimatePresence initial={false}>
          <motion.p
            key={alert ? `${alert.id}${sorted}` : 'none'}
            initial={{ y: 28, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -28, opacity: 0 }}
            transition={{ duration: MID, ease: EASE_OUT }}
          >
            {alert ? (
              <>
                {sorted ? <Tick /> : <i className={`l-dot l-dot-${alert.kind === 'no-waiter' ? 'waiting' : 'dirty'}`} />}
                <b>{alert.title}</b>
                <span>{sorted ? 'Sorted' : alert.detail}</span>
              </>
            ) : <span>No alerts right now</span>}
          </motion.p>
        </AnimatePresence>
      </div>
      <button type="button" className="l-pause l-link" onClick={() => onPlaying(!playing)}>
        {playing ? 'Pause the room' : 'Play the room'}
      </button>
    </div>
  );
}

export function Tick() {
  return (
    <svg className="l-tick" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d="m2 7.5 3.4 3.4L12 3.6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
