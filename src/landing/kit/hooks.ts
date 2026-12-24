import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (fn) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', fn);
      return () => media.removeEventListener('change', fn);
    },
    () => window.matchMedia(query).matches,
  );
}

export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)');

/** True while the element is within `margin` of the viewport. */
export function useNear(ref: RefObject<Element | null>, margin = '0px'): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: margin });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, margin]);
  return near;
}

export type Phase = 'rest' | 'armed' | 'play';

/**
 * Plays an entrance once. Everything is drawn in its final state ('rest') until the observer itself reports that the
 * element is still below the screen, so if it never reports, nothing stays hidden.
 */
export function useEntrance(ref: RefObject<Element | null>): Phase {
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<Phase>('rest');
  useEffect(() => {
    if (!ref.current || reduced) { setPhase('rest'); return; }
    let armed = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        if (armed) setPhase('play');
        observer.disconnect();
      } else if (entry.boundingClientRect.top > 0) {
        armed = true;
        setPhase('armed');
      } else {
        // Jumped past it: leave it finished.
        armed = false;
        setPhase('rest');
      }
    }, { rootMargin: '0px 0px -28% 0px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, reduced]);
  return phase;
}
