import { motion, type Transition } from 'motion/react';

/** One curve and a few lengths for the whole page, so everything moves like one object. */
export const EASE = [0.2, 0.7, 0.2, 1] as const;
export const QUICK: Transition = { duration: 0.2, ease: EASE };
export const MOVE: Transition = { duration: 0.34, ease: EASE };
/** For things that land: alerts, parties. */
export const LAND: Transition = { type: 'spring', stiffness: 520, damping: 34, mass: 0.9 };

export const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The marker behind the chosen item of a group. It slides from the last choice to the new one. */
export function Mark({ group, at, className }: { group: string; at: string | number; className: string }) {
  return <motion.span className={className} layoutId={`d-mark-${group}`} layoutDependency={at} transition={{ duration: 0.26, ease: EASE }} aria-hidden="true" />;
}

/** A count that rolls when it changes. */
export function Roll({ n }: { n: number }) {
  return <span key={n} className="d-roll">{n}</span>;
}

export function Check() {
  return (
    <svg className="d-tick" width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
      <motion.path d="M8 17.5l6.2 6.2L26.5 11" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"
        initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: 1 }} transition={{ duration: 0.3, ease: EASE, delay: 0.08, opacity: { duration: 0.01, delay: 0.08 } }} />
    </svg>
  );
}

/** A party leaves the line: its number travels to the table it was given. Purely visual, so it lives outside React. */
export function flyTo(from: Element, to: Element): void {
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  if (isCalm() || !a.width || !b.width || b.bottom < 0 || b.top > innerHeight || a.top > innerHeight) return;
  const ghost = from.cloneNode(true) as HTMLElement;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.classList.add('d-ghost');
  Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px` });
  document.querySelector('.d-app')?.append(ghost);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const run = ghost.animate(
    [
      { transform: 'translate(0, 0) scale(1)', opacity: 1, easing: 'cubic-bezier(0.3, 0, 0.6, 1)' },
      { transform: `translate(${dx * 0.5}px, ${Math.min(0, dy) * 0.5 - 46}px) scale(1.15)`, opacity: 1, offset: 0.5, easing: 'cubic-bezier(0.4, 0, 0.4, 1)' },
      { transform: `translate(${dx}px, ${dy}px) scale(0.7)`, opacity: 0.9 },
    ],
    { duration: 620 },
  );
  run.onfinish = run.oncancel = () => ghost.remove();
}
