import { useMotionValueEvent, useScroll } from 'motion/react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../../ui/Logo';

/** Gets out of the way on the way down and comes back as soon as the reader turns around. */
export function Header() {
  const { scrollY } = useScroll();
  const [hidden, setHidden] = useState(false);
  const turn = useRef(0);
  useMotionValueEvent(scrollY, 'change', (y) => {
    const down = y > (scrollY.getPrevious() ?? 0);
    if (down === hidden) { turn.current = y; return; }
    if (y < 80) setHidden(false);
    else if (Math.abs(y - turn.current) > 24) setHidden(down);
  });
  return (
    <header className="l-header l-on-blue" data-hidden={hidden}>
      <div className="l-wrap">
        <Link to="/" className="l-header-logo"><Logo size={28} /></Link>
        <nav aria-label="On this page">
          <a className="l-link" href="#how">How it works</a>
          <a className="l-link" href="#week">Peak hours</a>
          <a className="l-link" href="#cameras">Your cameras</a>
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="l-footer l-on-blue">
      <div className="l-wrap">
        <Logo size={24} />
        <p>The restaurant, its guests and all the figures on this page are simulated.</p>
      </div>
    </footer>
  );
}
