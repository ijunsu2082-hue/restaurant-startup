import { useEffect, useRef, useState } from 'react';
import { useEntrance } from '../kit/hooks';
import { TableTop } from '../kit/TableTop';

/**
 * Plates are on the table in all three pictures; only what happened there differs. On arrival the second table goes
 * through a dinner and the third is laid again, piece by piece, back onto the outlines of its set picture.
 */
export function Laid() {
  const ref = useRef<HTMLDivElement>(null);
  const phase = useEntrance(ref);
  // 0: all three laid. 1: guests at the second. 2: they have left. 3: the third is laid again.
  const [beat, setBeat] = useState(3);
  useEffect(() => {
    if (phase === 'armed') setBeat(0);
    if (phase === 'rest') setBeat(3);
    if (phase !== 'play') return;
    const timers = [[1, 350], [2, 2000], [3, 3100]].map(([b, ms]) => window.setTimeout(() => setBeat(b), ms));
    return () => timers.forEach(window.clearTimeout);
  }, [phase]);

  return (
    <section className="l-laid">
      <div className="l-wrap">
        <div className="l-laid-head">
          <h2>A laid table counts as free</h2>
          <p>
            Your plates, glasses and napkins can stay out all day. You save one picture of each table set for service,
            and Housecount compares the table with its own picture. It only asks for a clear after guests have sat there
            and left, and the table no longer looks like its picture.
          </p>
        </div>
        <div className="l-laid-row" ref={ref}>
          <figure>
            <TableTop dishes="laid" status="free" ghost />
            <figcaption><b><i className="l-dot l-dot-free" />Set, free</b>The table matches its set picture.</figcaption>
          </figure>
          <figure>
            <TableTop dishes={beat < 2 ? 'laid' : 'used'} status={beat === 0 ? 'free' : beat === 1 ? 'seated' : 'dirty'} guests={beat === 1} ghost />
            <figcaption><b><i className="l-dot l-dot-dirty" />Guests left, to clear</b>The same plates, but nothing sits where the picture has it.</figcaption>
          </figure>
          <figure>
            <TableTop dishes={beat < 3 ? 'used' : 'laid'} status={beat < 3 ? 'dirty' : 'free'} staff={beat === 2 ? 'busser' : null} ghost />
            <figcaption><b><i className="l-dot l-dot-free" />Set again, free</b>Cleared, laid, and back to matching the picture.</figcaption>
          </figure>
        </div>
        <p className="l-laid-key"><i aria-hidden="true" />Dashed lines are the table’s set picture</p>
      </div>
    </section>
  );
}
