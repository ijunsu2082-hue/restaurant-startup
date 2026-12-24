import { motion, useScroll, useTransform } from 'motion/react';
import { useRef } from 'react';
import { DemoLink } from '../kit/DemoLink';
import { useEntrance, useReducedMotion } from '../kit/hooks';
import { TableTop } from '../kit/TableTop';
import { Tick } from './Hero';

/** End of service: the light goes down, the chairs are pushed in, and one table lights up as free. */
export function Closing() {
  const ref = useRef<HTMLElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const phase = useEntrance(table);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 55%', 'end end'] });
  const night = useTransform(scrollYProgress, [0, 0.85], [0, 1]);
  return (
    <section className="l-closing l-on-blue" ref={ref}>
      <motion.div className="l-night" style={{ opacity: reduced ? 1 : night }} aria-hidden="true" />
      <div className="l-wrap">
        <div className="l-closing-text">
          <h2>Try running the floor yourself</h2>
          <p>
            The demo is a made-up restaurant with 12 tables and three security cameras. Look through each camera, send a
            waiter to a table that has waited too long, get one cleared, and add a party at the door.
          </p>
          <DemoLink from=".l-closing-table" />
        </div>
        <div className="l-closing-table" ref={table} data-phase={phase}>
          <TableTop dishes="laid" status="free" phase={phase} number={7} />
          <p className="l-closing-tag"><Tick />Table 7 is free</p>
        </div>
      </div>
    </section>
  );
}
