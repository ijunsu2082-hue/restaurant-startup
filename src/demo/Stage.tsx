import { AnimatePresence, motion } from 'motion/react';
import { memo, type ReactNode, useCallback, useEffect, useState } from 'react';
import { FloorScene } from '../scene/FloorScene';
import type { SceneView } from '../scene/types';
import { CAMERAS } from '../sim/layout';
import type { Alert, Sim } from '../sim/types';
import { EASE, isCalm, LAND, Mark, MOVE, QUICK } from './fx';
import { Layer } from './Layer';
import { alertTone } from './Rail';

const Scene = memo(FloorScene);

type CamView = Extract<SceneView, `CAM ${number}`>;
const CAM_VIEWS = CAMERAS.map((c) => ({ view: c.id as CamView, label: c.label }));
const isCam = (v: SceneView): v is CamView => v.startsWith('CAM');

export interface StageView {
  view: SceneView;
  /** Which camera the small picture is on while the room fills the main view. */
  pip: CamView;
  pipOpen: boolean;
  /** Kept apart for the room and the cameras: the room starts clean, the footage starts with boxes on. */
  room: { status: boolean; boxes: boolean; cameras: boolean };
  cam: { status: boolean; boxes: boolean };
}

export const FIRST_VIEW: StageView = {
  view: 'overview',
  pip: 'CAM 2',
  pipOpen: true,
  room: { status: true, boxes: false, cameras: false },
  cam: { status: false, boxes: true },
};

/** Building the 3D rooms holds the page for a moment, so the panels get to paint, or slide in, before that. */
function useBuildAfter(ms: number): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), ms);
    return () => window.clearTimeout(t);
  }, [ms]);
  return ready;
}

interface StageProps {
  sim: Sim;
  value: StageView;
  onChange: (fn: (v: StageView) => StageView) => void;
  selected: string | null;
  onSelect: (id: string | null) => void;
  toasts: Alert[];
  /** Play the opening of the room. Only the first time the page is seen. */
  intro: boolean;
  children?: ReactNode;
}

export const Stage = memo(function Stage({ sim, value, onChange, selected, onSelect, toasts, intro, children }: StageProps) {
  const { view, pip, pipOpen, room, cam } = value;
  const onCam = isCam(view);
  const [wait] = useState(() => (intro && !isCalm() ? 640 : 40));
  const ready = useBuildAfter(wait);
  const status = onCam ? cam.status : room.status;
  const boxes = onCam ? cam.boxes : room.boxes;

  // Going back to the room leaves the small picture on the camera you were just watching.
  const show = useCallback(
    (next: SceneView) => onChange((v) => ({ ...v, view: next, pip: isCam(next) ? next : v.pip })),
    [onChange],
  );
  const toggle = (key: 'status' | 'boxes' | 'cameras') =>
    onChange((v) => {
      if (key === 'cameras') return { ...v, room: { ...v.room, cameras: !v.room.cameras } };
      return isCam(v.view) ? { ...v, cam: { ...v.cam, [key]: !v.cam[key] } } : { ...v, room: { ...v.room, [key]: !v.room[key] } };
    });
  const step = (by: number) =>
    onChange((v) => {
      const i = CAM_VIEWS.findIndex((c) => c.view === v.pip);
      return { ...v, pip: CAM_VIEWS[(i + by + CAM_VIEWS.length) % CAM_VIEWS.length].view };
    });

  const pipView: SceneView = onCam ? 'overview' : pip;
  const kind = onCam ? 'cam' : view;
  const small = pipOpen ? 'pip' : 'gone';
  // Anything that moves the frames themselves: which view, whether the small picture is up, the table details.
  const moveKey = `${kind}|${pipOpen}|${!!selected}`;
  const pipName = onCam ? '3D room' : pip;
  const pipPlace = onCam ? '' : CAM_VIEWS.find((c) => c.view === pip)!.label;

  return (
    <section className="d-stage" aria-label="The restaurant" data-detail={selected ? '' : undefined}
      data-kind={kind} data-pip={pipOpen || undefined}>
      <div className="d-stage-bar">
        <div className="d-views" role="group" aria-label="View">
          <ViewButton on={view === 'overview'} onClick={() => show('overview')} name="3D room" />
          <ViewButton on={view === 'plan'} onClick={() => show('plan')} name="Floor plan" />
          {CAM_VIEWS.map((c) => (
            <ViewButton key={c.view} on={view === c.view} onClick={() => show(c.view)} name={c.view} place={c.label} />
          ))}
        </div>
        <div className="d-toggles" role="group" aria-label="Show in the picture">
          <Toggle on={status} onChange={() => toggle('status')}>Status labels</Toggle>
          <Toggle on={boxes} onChange={() => toggle('boxes')}>Detection boxes</Toggle>
          <Toggle on={room.cameras && !onCam} disabled={onCam} onChange={() => toggle('cameras')}>Camera coverage</Toggle>
        </div>
      </div>

      <div className="d-canvas">
        <i className="d-slot d-at-main" />
        <i className="d-slot d-at-pip" />

        {!ready && (
          <>
            <p className="d-opening">Opening the floor…</p>
            {pipOpen && <i className="d-pip-wait d-at-pip" />}
          </>
        )}
        {ready && (
          <>
            <Layer name="room" slot={onCam ? small : 'main'} moveKey={moveKey}>
              <Scene
                sim={sim}
                view={onCam ? 'overview' : view}
                intro={intro}
                showStatus={onCam || room.status}
                showDetections={!onCam && room.boxes}
                showCameras={!onCam && room.cameras}
                selectedTableId={selected}
                onSelectTable={onSelect}
                interactive={!onCam}
                quality={onCam ? 'low' : 'high'}
              />
            </Layer>
            <Layer name="cam" slot={onCam ? 'main' : small} moveKey={moveKey}>
              <Scene
                sim={sim}
                view={pip}
                cctv
                showStatus={onCam && cam.status}
                showDetections={!onCam || cam.boxes}
                selectedTableId={selected}
                onSelectTable={onSelect}
                quality={onCam ? 'high' : 'low'}
              />
              <span key={pip} className="d-blink" />
            </Layer>
          </>
        )}

        <div className="d-toasts" aria-hidden="true">
          <AnimatePresence mode="popLayout" initial={false}>
            {toasts.map((a) => (
              <motion.button key={a.id} type="button" tabIndex={-1} className="d-toast" onClick={() => onSelect(a.tableId)}
                layout="position" layoutDependency={toasts.length} initial={{ opacity: 0, y: -18, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, x: -16, transition: QUICK }} transition={LAND}>
                <i className="d-dot" data-tone={alertTone(a.kind)} />
                {a.title}
              </motion.button>
            ))}
          </AnimatePresence>
        </div>

        <AnimatePresence initial={false}>
          {pipOpen ? (
            <motion.aside key={onCam ? 'room' : 'cam'} className="d-pip" aria-label={onCam ? 'Small view of the 3D room' : `Live picture from ${pip}, ${pipPlace}`}
              layout="position" layoutDependency={moveKey} initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1, transition: { duration: 0.2, ease: EASE, delay: 0.2 } }} exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ layout: { ...MOVE, duration: 0.38 } }}>
              <div className="d-pip-bar">
                <p key={pip}><strong>{pipName}</strong> {pipPlace}</p>
                {!onCam && (
                  <>
                    <button type="button" className="d-icon" onClick={() => step(-1)} aria-label="Previous camera"><Arrow d="M10 3L5 8l5 5" /></button>
                    <button type="button" className="d-icon" onClick={() => step(1)} aria-label="Next camera"><Arrow d="M6 3l5 5-5 5" /></button>
                  </>
                )}
                <button type="button" className="d-icon" onClick={() => onChange((v) => ({ ...v, pipOpen: false }))} aria-label="Hide the small picture"><Arrow d="M3 12h10" /></button>
              </div>
            </motion.aside>
          ) : (
            <motion.button key="show" type="button" className="d-pip-show" onClick={() => onChange((v) => ({ ...v, pipOpen: true }))}
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={QUICK}>
              {onCam ? 'Show 3D room' : 'Show camera'}
            </motion.button>
          )}
        </AnimatePresence>
        {pipOpen && (
          <button type="button" className="d-pip-open d-at-pip" onClick={() => show(pipView)} aria-label={`Show ${pipName} in the main view`}>
            <span>Enlarge</span>
          </button>
        )}

        {children}
      </div>
    </section>
  );
});

function ViewButton({ on, onClick, name, place }: { on: boolean; onClick: () => void; name: string; place?: string }) {
  return (
    <button type="button" className="d-view" aria-pressed={on} onClick={onClick} data-view={name}>
      {on && <Mark group="view" at={name} className="d-view-mark" />}
      <span>{name}</span>
      {place && <small>{place}</small>}
    </button>
  );
}

function Toggle({ on, disabled, onChange, children }: { on: boolean; disabled?: boolean; onChange: () => void; children: ReactNode }) {
  return (
    <label className="d-toggle" data-disabled={disabled || undefined}>
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={onChange} />
      <span>{children}</span>
    </label>
  );
}

const Arrow = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
