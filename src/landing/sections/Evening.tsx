import { motion, useMotionTemplate, useMotionValueEvent, useScroll, useSpring, useTransform, type MotionValue } from 'motion/react';
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { mmss } from '../../ui/format';
import { useMedia, useReducedMotion } from '../kit/hooks';
import { TableTop } from '../kit/TableTop';
import { Tick } from './Hero';

/** Minutes past 7:00 PM. The no-waiter alert is 5:00 after sitting, the clearing alert 1:00 after leaving. */
const END = 75;
const SEATED = 4;
const ALERT = 9;
const WAITER = 10;
const LEFT = 66;
const CLEAR_ALERT = 67;
const BUSSER = 69;
const FREE = 71;

/** The bar is to scale; the scrolling is not, so the few minutes that matter get most of it. */
const SCROLL = [0, 0.09, 0.32, 0.42, 0.6, 0.67, 0.75, 0.86, 1];
const MINUTE = [0, SEATED, ALERT, WAITER, LEFT, CLEAR_ALERT, BUSSER, FREE, END];

const at = (minute: number) => `${(minute / END) * 100}%`;
const pos = (minute: number) => ({ '--at': at(minute) }) as CSSProperties;

const SPANS = [
  { from: 0, to: SEATED, status: 'free', label: 'Free' },
  { from: SEATED, to: WAITER, status: 'waiting', label: '' },
  { from: WAITER, to: LEFT, status: 'served', label: 'Seated, timer running' },
  { from: LEFT, to: FREE, status: 'dirty', label: 'To clear' },
  { from: FREE, to: END, status: 'free', label: 'Free' },
];

const EVENTS = [
  { minute: SEATED, time: '7:04', text: 'Guests sit down', side: 'start' },
  { minute: WAITER, time: '7:10', text: 'Waiter arrives', side: 'start' },
  { minute: LEFT, time: '8:06', text: 'Guests leave', side: 'end' },
  { minute: FREE, time: '8:11', text: 'Free again', side: 'start' },
];

const ALERTS = [
  { minute: ALERT, done: WAITER, time: '7:09', kind: 'waiting', title: 'Table 7 has waited 5 min', detail: 'Party of 4, no waiter yet', sorted: 'Waiter came at 7:10', side: 'start' },
  { minute: CLEAR_ALERT, done: FREE, time: '8:07', kind: 'dirty', title: 'Table 7 needs clearing', detail: 'Guests left 1 min ago', sorted: 'Clear and laid at 8:11', side: 'end' },
];

const TICKS = [0, 15, 30, 45, 60, 75];
const clock = (minute: number) => `${7 + Math.floor(minute / 60)}:${String(Math.floor(minute % 60)).padStart(2, '0')}`;

/** What is true at the table at a given minute. Changes only at the moments above. */
const MOMENTS = [SEATED, ALERT, WAITER, WAITER + 14, LEFT, CLEAR_ALERT, BUSSER, FREE];
const momentAt = (minute: number) => MOMENTS.filter((m) => minute >= m).length;

export function Evening() {
  const reduced = useReducedMotion();
  const tall = useMedia('(min-height: 600px)');
  const still = reduced || !tall;
  const track = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: track, offset: ['start start', 'end end'] });
  const progress = useSpring(scrollYProgress, { stiffness: 170, damping: 32, mass: 0.5, restDelta: 0.0005 });
  const minute = useTransform(progress, SCROLL, MINUTE);
  const [moment, setMoment] = useState(0);
  useMotionValueEvent(minute, 'change', (m) => setMoment(momentAt(m)));
  // Standing still: the whole evening filled in, with both alerts showing.
  const now = still ? END : MOMENTS[moment - 1] ?? 0;

  return (
    <section className="l-evening" ref={track} data-still={still}>
      <div className="l-evening-stage">
        <div className="l-wrap">
          <div className="l-evening-head">
            <div>
              <h2>An alert at the two points a table gets forgotten</h2>
              <p>
                This is Table 7 on an ordinary evening. It needs you twice: a few minutes after the guests sit down,
                and right after they leave. The rest of the time Housecount keeps quiet.
              </p>
            </div>
            {!still && (
              <div className="l-now" aria-hidden="true">
                <Clock minute={minute} />
                <TableTop
                  number={7}
                  status={now < SEATED || now >= FREE ? 'free' : now < LEFT ? 'seated' : 'dirty'}
                  dishes={now >= WAITER + 14 && now < FREE ? 'used' : 'laid'}
                  guests={now >= SEATED && now < LEFT}
                  staff={now === WAITER ? 'waiter' : now === BUSSER ? 'busser' : null}
                />
              </div>
            )}
          </div>
          <Across minute={minute} now={now} still={still} />
          <Down minute={minute} now={now} still={still} />
        </div>
      </div>
      <Written />
    </section>
  );
}

function Clock({ minute }: { minute: MotionValue<number> }) {
  const time = useRef<HTMLSpanElement>(null);
  const timer = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<keyof typeof WORDS>('free');
  useMotionValueEvent(minute, 'change', (m) => {
    if (time.current) time.current.textContent = clock(m);
    const next = m < SEATED || m >= FREE ? 'free' : m < WAITER ? 'waiting' : m < LEFT ? 'served' : 'dirty';
    setState(next);
    if (timer.current) timer.current.textContent = next === 'free' ? '' : mmss((m - (next === 'dirty' ? LEFT : SEATED)) * 60);
  });
  return (
    <div className="l-clock tnum">
      <span className="l-clock-time" ref={time}>7:00</span>
      <span className="l-clock-state"><i className={`l-dot l-dot-${state}`} />{WORDS[state]} <b ref={timer} /></span>
    </div>
  );
}
const WORDS = { free: 'Laid and free', waiting: 'No waiter yet', served: 'Seated', dirty: 'To clear' };

interface LineProps { minute: MotionValue<number>; now: number; still: boolean }

function Spans() {
  return SPANS.map((s) => (
    <div key={s.from} className={`l-span l-bg-${s.status}`} style={{ flexGrow: s.to - s.from }}>
      {s.label && <span>{s.label}</span>}
    </div>
  ));
}

function Across({ minute, now, still }: LineProps) {
  const rest = useTransform(minute, (m) => 100 - (m / END) * 100);
  const clip = useMotionTemplate`inset(0 ${rest}% 0 0)`;
  const x = useTransform(minute, (m) => at(m));
  return (
    <div className="l-line" aria-hidden="true">
      <div className="l-line-alerts">
        {ALERTS.map((a) => (
          <div key={a.minute} className={`l-note l-note-${a.side}`} style={pos(a.minute)} data-on={now >= a.minute}>
            <Note {...a} resolved={!still && now >= a.done} />
          </div>
        ))}
      </div>
      <div className="l-line-track">
        <motion.div className="l-line-fill" style={still ? undefined : { clipPath: clip }}><Spans /></motion.div>
        {!still && <motion.div className="l-playhead" style={{ x }}><i /></motion.div>}
      </div>
      <div className="l-line-events">
        {EVENTS.map((e) => (
          <div key={e.minute} className={`l-event l-event-${e.side}`} style={pos(e.minute)}>
            <b className="tnum">{e.time}</b>
            <span>{e.text}</span>
          </div>
        ))}
      </div>
      <div className="l-line-axis tnum">
        {TICKS.map((t) => <span key={t} style={pos(t)}>{clock(t)}</span>)}
      </div>
    </div>
  );
}

/** Phones and tablets: the same evening running down the screen. */
function Down({ minute, now, still }: LineProps) {
  const rest = useTransform(minute, (m) => 100 - (m / END) * 100);
  const clip = useMotionTemplate`inset(0 0 ${rest}% 0)`;
  const y = useTransform(minute, (m) => at(m));
  if (still) return null;
  return (
    <div className="l-down" aria-hidden="true">
      <div className="l-down-times tnum">
        {EVENTS.map((e) => <b key={e.minute} style={pos(e.minute)}>{e.time}</b>)}
      </div>
      <div className="l-down-track">
        <motion.div className="l-line-fill" style={{ clipPath: clip }}><Spans /></motion.div>
        <motion.div className="l-playhead" style={{ y }}><i /></motion.div>
      </div>
      <div className="l-down-notes">
        {ALERTS.map((a) => (
          <div key={a.minute} className={`l-note l-note-${a.side}`} style={pos(a.minute)} data-on={now >= a.minute}>
            <Note {...a} resolved={now >= a.done} />
          </div>
        ))}
        {EVENTS.filter((e) => e.minute !== WAITER).map((e) => <span key={e.minute} style={pos(e.minute)}>{e.text}</span>)}
      </div>
    </div>
  );
}

/** The same evening in words: for screen readers always, and on small screens when nothing may move. */
function Written() {
  return (
    <div className="l-wrap l-written">
      <ol className="l-list tnum">
        <Row status="free" time="7:00">Laid and free</Row>
        <Row status="waiting" time="7:04">Four guests sit down. The table turns red and the timer starts.</Row>
        <Row status="waiting" time="7:09"><Note {...ALERTS[0]} /></Row>
        <Row status="served" time="7:10" long>Waiter arrives and the alert clears. Dinner takes 56 minutes.</Row>
        <Row status="dirty" time="8:06">Guests leave. The table turns amber.</Row>
        <Row status="dirty" time="8:07"><Note {...ALERTS[1]} /></Row>
        <Row status="free" time="8:11">Cleared, laid and free again</Row>
      </ol>
    </div>
  );
}

function Row({ status, time, long, children }: { status: string; time: string; long?: boolean; children: ReactNode }) {
  return (
    <li className={long ? 'is-long' : undefined}>
      <time>{time}</time>
      <i className={`l-bg-${status}`} />
      <div>{children}</div>
    </li>
  );
}

interface NoteProps { kind: string; time: string; title: string; detail: string; sorted: string; resolved?: boolean }

function Note({ kind, time, title, detail, sorted, resolved = false }: NoteProps) {
  return (
    <div className="l-alert" data-resolved={resolved}>
      <span className="l-alert-mark"><i className={`l-dot l-dot-${kind}`} /><Tick /></span>
      <div>
        <b>{title}</b>
        <span className="l-swap"><span>{detail}</span><span aria-hidden={!resolved}>{resolved ? sorted : ''}</span></span>
      </div>
      <time className="tnum">{time}</time>
    </div>
  );
}
