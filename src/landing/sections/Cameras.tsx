import { animate, useMotionValue, useMotionValueEvent } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { CAMERAS, DOOR, PASS, ROOM, SEATS, TABLES, type CameraDef } from '../../sim/layout';
import { useEntrance, useReducedMotion } from '../kit/hooks';
import { EASE_IN_OUT, SLOW } from '../kit/motion';

type Vec = [number, number, number];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

const ASPECT = 16 / 9;
const TABLE_TOP = 0.75;

/** Does this camera have the middle of the table inside its picture? */
function sees(camera: CameraDef, x: number, z: number): boolean {
  const forward = unit(sub(camera.target, camera.position));
  const right = unit(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const to = sub([x, TABLE_TOP, z], camera.position);
  const depth = dot(to, forward);
  const half = Math.tan((camera.fov * Math.PI) / 360);
  return depth > 0 && Math.abs(dot(to, up)) < depth * half && Math.abs(dot(to, right)) < depth * half * ASPECT;
}

const TAU = Math.PI * 2;

/** Direction and half width of the camera's view on the floor plan, in radians. */
function spread(camera: CameraDef) {
  const [x, , z] = camera.position;
  return {
    heading: Math.atan2(camera.target[2] - z, camera.target[0] - x),
    half: Math.atan(Math.tan((camera.fov * Math.PI) / 360) * ASPECT),
  };
}

/** The view, opened from its left edge by `open` (0 to 1). The room outline clips the far end. */
function wedge(camera: CameraDef, open: number): string {
  const [x, , z] = camera.position;
  const { heading, half } = spread(camera);
  const rays = [0, 0.25, 0.5, 0.75, 1].map((k) => {
    const angle = heading - half + 2 * half * open * k;
    return `${x + 30 * Math.cos(angle)},${z + 30 * Math.sin(angle)}`;
  });
  return `${x},${z} ${rays.join(' ')}`;
}

/** How far the view must have opened before it reaches this table. */
function reachedAt(camera: CameraDef, x: number, z: number): number {
  const { heading, half } = spread(camera);
  const angle = Math.atan2(z - camera.position[2], x - camera.position[0]);
  const fromEdge = (((angle - (heading - half)) % TAU) + TAU) % TAU;
  return fromEdge / (2 * half);
}

const STEPS = [
  { title: 'Check the camera views', text: 'Go through the pictures your security cameras give you today and see which tables are in them.' },
  { title: 'Draw the tables once', text: 'Mark each table on the picture and give it the number your staff already use. Then lay the tables and save a picture of each one set for service, so Housecount knows what ready looks like.' },
  { title: 'Choose who gets alerts, and when', text: 'Five minutes without a waiter is where we start. Pick the number that suits your room, and who should hear about it.' },
  { title: 'Run it during service', text: 'Keep the floor plan open at the host stand or the pass. At the end of the week, look at the hours before you write the next rota.' },
];

export function Cameras() {
  const [on, setOn] = useState<string[]>([CAMERAS[0].id]);
  const active = CAMERAS.filter((c) => on.includes(c.id));
  const hidden = TABLES.filter((t) => !active.some((c) => sees(c, t.x, t.z)));
  const toggle = (id: string) => setOn(on.includes(id) ? on.filter((x) => x !== id) : [...on, id]);

  return (
    <section className="l-cameras" id="cameras">
      <div className="l-wrap">
        <h2>Start with the cameras on your ceiling</h2>
        <div className="l-cameras-grid">
          <ol className="l-setup">
            {STEPS.map((s) => (
              <li key={s.title}>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
          <div className="l-cover">
            <h3>When you do need another camera</h3>
            <p>
              Housecount can only follow a table that a camera can see. Switch the cameras in our demo restaurant on and off
              to see which tables drop out.
            </p>
            <div className="l-cover-switches" role="group" aria-label="Cameras in the demo restaurant">
              {CAMERAS.map((c) => (
                <button key={c.id} type="button" aria-pressed={on.includes(c.id)} onClick={() => toggle(c.id)}>
                  <i aria-hidden="true" />{c.label}
                </button>
              ))}
            </div>
            <Plan active={active} />
            <p className="l-cover-result" aria-live="polite">{result(hidden.map((t) => t.id.slice(1)), active.length)}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

function list(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function result(hidden: string[], cameras: number) {
  if (cameras === 0) return <><b>All cameras are off.</b> Housecount has nothing to read.</>;
  if (hidden.length === 0) return <><b>All {TABLES.length} tables are in view.</b> No extra camera needed.</>;
  return (
    <>
      <b>{hidden.length === 1 ? `Table ${hidden[0]} is` : `Tables ${list(hidden)} are`} out of view.</b> You would have to
      turn a camera towards {hidden.length === 1 ? 'it' : 'them'} or add one.
    </>
  );
}

function Plan({ active }: { active: CameraDef[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const waiting = useEntrance(ref) === 'armed';
  // Which tables each camera's opening view has passed so far.
  const [reached, setReached] = useState<Record<string, string[]>>({});
  const lit = (id: string) => Object.values(reached).some((ids) => ids.includes(id));
  const { width, depth } = ROOM;
  return (
    <svg ref={ref} className="l-plan" viewBox={`${-width / 2 - 0.07} ${-depth / 2 - 0.07} ${width + 0.14} ${depth + 1.05}`} role="img" aria-label="Floor plan with the area each camera covers">
      <defs>
        <clipPath id="l-room"><rect x={-width / 2} y={-depth / 2} width={width} height={depth} /></clipPath>
      </defs>
      <rect className="l-plan-floor" x={-width / 2} y={-depth / 2} width={width} height={depth} />
      <g clipPath="url(#l-room)">
        {CAMERAS.map((c) => (
          <View
            key={c.id} camera={c} on={active.includes(c) && !waiting}
            onReach={(ids) => setReached((now) => ({ ...now, [c.id]: ids }))}
          />
        ))}
      </g>
      <rect className="l-plan-wall" x={-width / 2} y={-depth / 2} width={width} height={depth} />
      <line className="l-plan-gap" x1={DOOR.x - DOOR.width / 2} x2={DOOR.x + DOOR.width / 2} y1={DOOR.z} y2={DOOR.z} />
      <line className="l-plan-gap" x1={PASS.x - PASS.width / 2} x2={PASS.x + PASS.width / 2} y1={-depth / 2} y2={-depth / 2} />
      <text className="l-plan-label" x={DOOR.x} y={DOOR.z + 0.75}>Door</text>
      <text className="l-plan-label" x={PASS.x} y={-depth / 2 + 0.85}>Kitchen</text>
      {TABLES.map((t) => (
        <g key={t.id} className="l-plan-table" data-lit={lit(t.id)}>
          {(['is-hidden', 'is-seen'] as const).map((look) => (
            <g key={look} className={look}>
              {SEATS.filter((s) => s.tableId === t.id).map((s) => <circle key={s.index} cx={s.x} cy={s.z} r="0.2" />)}
              <rect x={t.x - t.w / 2} y={t.z - t.d / 2} width={t.w} height={t.d} rx={t.shape === 'round' ? t.w / 2 : 0.1} />
              <text x={t.x} y={t.z}>{t.id.slice(1)}</text>
            </g>
          ))}
        </g>
      ))}
      {CAMERAS.map((c) => (
        <circle
          key={c.id} r="0.34" cx={c.position[0]} cy={c.position[2]}
          className={active.includes(c) ? 'l-plan-camera' : 'l-plan-camera is-off'}
        />
      ))}
    </svg>
  );
}

/** One camera's view. It sweeps open and closed, and reports the tables it has reached on the way. */
function View({ camera, on, onReach }: { camera: CameraDef; on: boolean; onReach: (ids: string[]) => void }) {
  const reduced = useReducedMotion();
  const shape = useRef<SVGPolygonElement>(null);
  const open = useMotionValue(0);
  const last = useRef('');
  useMotionValueEvent(open, 'change', (k) => {
    shape.current?.setAttribute('points', wedge(camera, k));
    const ids = TABLES.filter((t) => sees(camera, t.x, t.z) && reachedAt(camera, t.x, t.z) <= k).map((t) => t.id);
    if (ids.join() !== last.current) {
      last.current = ids.join();
      onReach(ids);
    }
  });
  useEffect(() => {
    if (reduced) { open.set(Number(on)); return; }
    const sweep = animate(open, Number(on), { duration: on ? SLOW * 1.3 : SLOW * 0.6, ease: EASE_IN_OUT });
    return () => sweep.stop();
  }, [on, open, reduced]);
  return <polygon ref={shape} className="l-plan-view" />;
}
