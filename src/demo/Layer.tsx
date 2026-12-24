import { cubicBezier } from 'motion/react';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EASE, isCalm } from './fx';

export type Slot = 'main' | 'pip' | 'gone';
interface Box { x: number; y: number; w: number; h: number }

const SECONDS = 0.38;
const ease = cubicBezier(...EASE);

/**
 * Runs 0 to 1. A slow frame (the canvas being resized, say) holds the move back instead of eating it,
 * so the picture always travels and never jumps.
 */
function run(seconds: number, onUpdate: (p: number) => void, onDone: () => void) {
  let raf = 0;
  let t = 0;
  let last = 0;
  const frame = (now: number) => {
    if (last) t += Math.min(0.034, (now - last) / 1000) / seconds;
    last = now;
    onUpdate(ease(Math.min(1, t)));
    if (t < 1) raf = requestAnimationFrame(frame);
    else onDone();
  };
  raf = requestAnimationFrame(frame);
  return { stop: () => cancelAnimationFrame(raf) };
}

/**
 * Holds one live scene and moves it between the main view and the small picture without ever remounting it.
 * The canvas is laid out at its larger size for the whole journey and only transforms change per frame,
 * so it is resized at most once at each end. A new move starts from wherever the picture is right now.
 */
export function Layer({ slot, moveKey, name, children }: { slot: Slot; moveKey: string; name: string; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const seen = useRef<Box | null>(null); // where the picture is on screen, relative to the stage
  const alpha = useRef(slot === 'gone' ? 0 : 1);
  const running = useRef<{ stop: () => void } | null>(null);
  const [settled, setSettled] = useState<Slot>(slot);
  const place = slot === 'main' || (settled !== slot && settled !== 'gone' && slot !== 'gone') || (slot === 'gone' && settled === 'main') ? 'main' : 'pip';

  const slotBox = useCallback((which: 'main' | 'pip'): Box => {
    const stage = outer.current!.parentElement!;
    const s = stage.getBoundingClientRect();
    const r = stage.querySelector(which === 'main' ? '.d-slot.d-at-main' : '.d-slot.d-at-pip')!.getBoundingClientRect();
    return { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height };
  }, []);

  const paint = useCallback((v: Box, laid: Box, opacity: number) => {
    if (!laid.w) return; // the live tab is hidden
    const sx = v.w / laid.w;
    const sy = v.h / laid.h;
    const same = Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001 && Math.abs(v.x - laid.x) < 0.5 && Math.abs(v.y - laid.y) < 0.5;
    const s = Math.max(sx, sy); // fill the frame evenly, so the picture is cropped a little but never stretched
    outer.current!.style.transform = same ? '' : `translate(${v.x - laid.x}px, ${v.y - laid.y}px) scale(${sx}, ${sy})`;
    inner.current!.style.transform = same ? '' : `scale(${s / sx}, ${s / sy})`;
    outer.current!.style.opacity = opacity === 1 ? '' : String(opacity);
    seen.current = v;
    alpha.current = opacity;
  }, []);

  useLayoutEffect(() => {
    const laid = slotBox(place);
    const to = slot === 'gone' ? (seen.current ?? laid) : slotBox(slot);
    const goal = slot === 'gone' ? 0 : 1;
    const from = settled === 'gone' && !running.current ? to : (seen.current ?? to);
    const start = alpha.current;
    const still = Math.abs(from.x - to.x) + Math.abs(from.y - to.y) + Math.abs(from.w - to.w) + Math.abs(from.h - to.h) < 1 && start === goal;
    if (still || !seen.current || isCalm()) {
      running.current = null;
      paint(to, laid, goal);
      if (settled !== slot) setSettled(slot);
      return;
    }
    paint(from, laid, start);
    const mix = (a: number, b: number, p: number) => a + (b - a) * p;
    const move = run(
      start === goal ? SECONDS : 0.2,
      (p) => paint({ x: mix(from.x, to.x, p), y: mix(from.y, to.y, p), w: mix(from.w, to.w, p), h: mix(from.h, to.h, p) }, laid, mix(start, goal, p)),
      () => {
        running.current = null;
        setSettled(slot);
      },
    );
    running.current = move;
    return () => move.stop();
    // `settled` only ends a move. It must not start one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot, moveKey, paint, slotBox]);

  // The move is over: the layout now matches, so drop the transforms in the same frame.
  useLayoutEffect(() => {
    if (settled !== slot || running.current) return;
    paint(slotBox(place), slotBox(place), slot === 'gone' ? 0 : 1);
  }, [settled, slot, place, paint, slotBox]);

  useEffect(() => {
    const onResize = () => {
      if (!running.current) paint(slotBox(place), slotBox(place), alpha.current);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [place, paint, slotBox]);

  return (
    <div
      ref={outer}
      className={`d-layer d-at-${place}`}
      data-layer={name}
      data-slot={slot}
      data-moving={settled !== slot || undefined}
      hidden={slot === 'gone' && settled === 'gone'}
    >
      <div ref={inner} className="d-layer-in">{children}</div>
    </div>
  );
}
