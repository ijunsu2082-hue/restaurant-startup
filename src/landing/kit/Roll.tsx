import { AnimatePresence, motion } from 'motion/react';
import { EASE_OUT, MID } from './motion';

/** Text whose characters roll over when they change, like a split-flap counter. */
export function Roll({ children: text }: { children: string }) {
  const chars = [...text];
  return (
    <span className="l-roll">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {chars.map((char, i) => (
          <span className="l-roll-slot" key={chars.length - i}>
            <AnimatePresence initial={false}>
              <motion.span
                key={char}
                initial={{ y: '100%', opacity: 0 }}
                animate={{ y: '0%', opacity: 1 }}
                exit={{ y: '-100%', opacity: 0 }}
                transition={{ duration: MID, ease: EASE_OUT }}
              >
                {char === ' ' ? '\u00a0' : char}
              </motion.span>
            </AnimatePresence>
          </span>
        ))}
      </span>
    </span>
  );
}
