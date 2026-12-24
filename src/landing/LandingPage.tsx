import { useEffect, useState } from 'react';
import { createSim } from '../sim/engine';
import { useSimClock } from '../sim/useSim';
import { Cameras } from './sections/Cameras';
import { Closing } from './sections/Closing';
import { Door } from './sections/Door';
import { Evening } from './sections/Evening';
import { Footer, Header } from './sections/Frame';
import { Hero } from './sections/Hero';
import { Laid } from './sections/Laid';
import { ThreeViews } from './sections/ThreeViews';
import { Week } from './sections/Week';
import { useReducedMotion } from './kit/hooks';
import './landing.css';

/** How much faster than real life the restaurant on this page runs. */
const SPEED = 4;

export function LandingPage() {
  const [sim] = useState(() => createSim({ speed: SPEED }));
  const reduced = useReducedMotion();
  const [playing, setPlaying] = useState(!reduced);
  useEffect(() => { if (reduced) setPlaying(false); }, [reduced]);
  useEffect(() => sim.setRunning(playing), [sim, playing]);
  useSimClock(sim, playing);

  // Set once the hero's room has finished building, so the second 3D scene can be prepared before it is scrolled to.
  const [settled, setSettled] = useState(false);

  // A link such as /#week arrives before the sections exist, so the browser cannot scroll to it by itself.
  // Once more when the font is in, because the headings change height, unless the reader has moved on.
  useEffect(() => {
    const target = document.getElementById(window.location.hash.slice(1));
    if (!target) return;
    const go = () => target.scrollIntoView({ behavior: 'instant' });
    go();
    const at = window.scrollY;
    let gone = false;
    document.fonts.ready.then(() => { if (!gone && Math.abs(window.scrollY - at) < 4) go(); });
    return () => { gone = true; };
  }, []);

  return (
    <div className="l-page">
      <a className="l-skip" href="#main">Skip to content</a>
      <Header />
      <main id="main" tabIndex={-1}>
        <Hero sim={sim} playing={playing} onPlaying={setPlaying} onSettled={setSettled} />
        <ThreeViews sim={sim} speed={SPEED} prepare={settled} />
        <Evening />
        <Laid />
        <Door sim={sim} playing={playing} />
        <Week />
        <Cameras />
        <Closing />
      </main>
      <Footer />
    </div>
  );
}
