import type { MouseEvent } from 'react';
import { useNavigate } from 'react-router-dom';

const loadDemo = () => import('../../demo/DemoPage');
const preload = () => void loadDemo().catch(() => {});
const NAME = 'housecount-stage';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const until = (done: () => boolean, limit: number) =>
  new Promise<void>((resolve) => {
    const start = performance.now();
    const check = () => (done() || performance.now() - start > limit ? resolve() : setTimeout(check, 16));
    check();
  });

/**
 * The way into the demo. Where the browser has View Transitions, the picture named by `from` grows into the demo's
 * own stage; elsewhere it is an ordinary link.
 */
export function DemoLink({ from }: { from: string }) {
  const navigate = useNavigate();

  const onClick = async (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const still = !document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The page holds still during the change, so only start it once the demo is here. On a slow connection, just go.
    const loaded = !still && (await Promise.race([loadDemo().then(() => true, () => false), wait(800).then(() => false)]));
    if (!loaded) {
      navigate('/demo');
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    const source = document.querySelector<HTMLElement>(from);
    if (source) source.style.viewTransitionName = NAME;
    document.documentElement.dataset.leaving = '';
    let stage: HTMLElement | null = null;
    const transition = document.startViewTransition(async () => {
      // The room is already built on screen, so the demo should not build it a second time.
      navigate('/demo', { state: { roomBuilt: true } });
      await until(() => !!document.querySelector('.d-app'), 1500);
      window.scrollTo({ top: 0, behavior: 'instant' });
      if (source?.isConnected) source.style.viewTransitionName = '';
      stage = document.querySelector<HTMLElement>('.d-canvas');
      if (stage) stage.style.viewTransitionName = NAME;
    });
    transition.ready.catch(() => {}); // the browser may skip the animation; the page change still happens
    await transition.finished.catch(() => {});
    if (stage) (stage as HTMLElement).style.viewTransitionName = '';
    delete document.documentElement.dataset.leaving;
  };

  return (
    <a href="/demo" className="l-button" onClick={onClick} onPointerEnter={preload} onFocus={preload}>
      <span>Open the live demo</span>
      <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
        <path d="M1 7h17M12.5 1.5 18 7l-5.5 5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </a>
  );
}
