import { memo, useId, useState } from 'react';
import type { TableStatus } from '../sim/types';
import { TABLE_BY_ID, tone } from './words';

interface GlyphProps { id: string; status: TableStatus; guests: number; scale?: number }

/** The table drawn from above in its real shape. One bar per chair, dark when someone is sitting on it. */
export const TableGlyph = memo(function TableGlyph({ id, status, guests, scale = 1 }: GlyphProps) {
  const clip = useId();
  const now = tone(status);
  // Keep the last colour underneath while the new one sweeps across it.
  const [seen, setSeen] = useState({ now, was: null as string | null });
  if (seen.now !== now) setSeen({ now, was: seen.now });

  const def = TABLE_BY_ID.get(id)!;
  const long = def.shape === 'long';
  const w = long ? 44 : def.seats === 2 ? 24 : 28;
  const h = long ? 26 : def.seats === 2 ? 24 : 28;
  const cx = 30;
  const cy = 21;
  const top = cy - h / 2 - 5.5;
  const bottom = cy + h / 2 + 2;
  const chairs: Array<[number, number, number, number]> = long
    ? [-14, 0, 14].flatMap((dx): Array<[number, number, number, number]> => [[cx + dx - 5, top, 10, 3.5], [cx + dx - 5, bottom, 10, 3.5]])
    : [
        [cx - w / 2 - 5.5, cy - 6, 3.5, 12],
        [cx + w / 2 + 2, cy - 6, 3.5, 12],
        ...(def.seats === 4 ? ([[cx - 6, top, 12, 3.5], [cx - 6, bottom, 12, 3.5]] as Array<[number, number, number, number]>) : []),
      ];
  const body = { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
  return (
    <svg className="d-glyph" width={60 * scale} height={42 * scale} viewBox="0 0 60 42" aria-hidden="true">
      <clipPath id={clip}><rect {...body} rx={def.shape === 'round' ? w / 2 : 4} /></clipPath>
      {chairs.map(([x, y, cw, ch], i) => (
        <g key={i}>
          <rect x={x} y={y} width={cw} height={ch} rx={1.75} fill="var(--grey-200)" />
          <rect className="d-chair" data-taken={i < guests || undefined} style={{ transitionDelay: `${i * 45}ms` }} x={x} y={y} width={cw} height={ch} rx={1.75} fill="var(--ink)" />
        </g>
      ))}
      <g clipPath={`url(#${clip})`}>
        <rect {...body} fill={`var(--${seen.was ?? now})`} />
        <rect key={now} className={seen.was ? 'd-sweep' : undefined} {...body} fill={`var(--${now})`} />
      </g>
      <text x={cx} y={cy + 5.2} textAnchor="middle" className="d-glyph-n">
        {id.slice(1)}
      </text>
    </svg>
  );
});
