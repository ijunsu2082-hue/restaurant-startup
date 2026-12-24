import type { CSSProperties } from 'react';
import type { Phase } from './hooks';

const WAY = [0, 90, 180, 270];
/** Clothes and hair from the 3D room's palette. */
const GUESTS = [
  { top: '#58779f', hair: '#2f221c' },
  { top: '#d3b1ad', hair: '#a88356' },
  { top: '#393d49', hair: '#8d8a87' },
  { top: '#e8dfcf', hair: '#4b3324' },
];

/** A place setting, drawn at the bottom edge of the table. The napkin lies on the plate, as it is laid. */
const PLATE = { x: 0, y: 49, r: 18 };

interface TableTopProps {
  /** laid: as in its set picture. used: the same plates and glasses after a meal. */
  dishes: 'laid' | 'used';
  status: 'free' | 'seated' | 'dirty';
  guests?: boolean;
  staff?: 'waiter' | 'busser' | null;
  /** Dashed outlines of the set picture under the real plates. */
  ghost?: boolean;
  number?: number;
  phase?: Phase;
  className?: string;
}

/** Table 7 from straight above. Every part moves with CSS transitions when a prop changes. */
export function TableTop({ dishes, status, guests = false, staff = null, ghost, number, phase = 'rest', className = '' }: TableTopProps) {
  return (
    <svg
      className={`l-top ${className}`} viewBox="-165 -165 330 330" aria-hidden="true"
      data-dishes={dishes} data-status={status} data-guests={guests} data-staff={staff ?? 'none'} data-phase={phase}
    >
      {(['free', 'seated', 'dirty'] as const).map((s) => (
        <circle key={s} r="150" className={`l-top-ring l-top-ring-${s}`} />
      ))}
      {WAY.map((angle, i) => (
        <g key={angle} transform={`rotate(${angle})`} style={{ '--i': i } as CSSProperties}>
          <g className="l-top-chair">
            <rect x="-27" y="86" width="54" height="42" rx="10" fill="#1f47a6" />
            <rect x="-30" y="124" width="60" height="9" rx="4.5" fill="#94683f" />
          </g>
        </g>
      ))}
      <g transform="scale(1.28)">
        <circle r="78" fill="#b98a5a" />
        <circle r="75" fill="#cfa577" />
        {ghost && WAY.map((angle) => (
          <g key={angle} transform={`rotate(${angle})`} className="l-top-ghost">
            <circle cx={PLATE.x} cy={PLATE.y} r={PLATE.r} />
            <circle cx="24" cy="28" r="6.5" />
            <path d="M-25 38v22M25 38v22" />
          </g>
        ))}
        {WAY.map((angle, i) => (
          <g key={angle} transform={`rotate(${angle})`} style={{ '--i': i } as CSSProperties}>
            <g className={`l-top-place l-top-place-${i}`}>
              <g className="l-top-glass">
                <circle cx="24" cy="28" r="6.5" fill="#eef3fb" stroke="#8fa9c9" strokeWidth="1.6" />
                <circle className="l-top-drink" cx="24" cy="28" r="3.6" fill="#8b3a44" />
              </g>
              <g className="l-top-fork"><rect x="-26.3" y="38" width="2.6" height="22" rx="1.3" fill="#5b5e66" /></g>
              <g className="l-top-plate">
                <circle cx={PLATE.x} cy={PLATE.y} r={PLATE.r} fill="#ffffff" />
                <circle cx={PLATE.x} cy={PLATE.y} r="11.5" fill="none" stroke="#d5d8df" strokeWidth="1.6" />
                <g className="l-top-left">
                  <path d="M-6 45c3-4 8-2 9 1s6 2 4 6-9 5-12 2-4-5-1-9z" fill="#9b5b34" />
                  <circle cx="-5" cy="55" r="2.6" fill="#66735f" />
                  <circle cx="8" cy="43" r="1.8" fill="#66735f" />
                </g>
              </g>
              <g className="l-top-knife"><rect x="23.7" y="38" width="2.6" height="22" rx="1.3" fill="#5b5e66" /></g>
              <g className="l-top-napkin"><rect x="-5.5" y="40" width="11" height="18" rx="1.6" fill="#1f47a6" /></g>
            </g>
          </g>
        ))}
        <circle r="13" fill="#ffffff" />
        {number !== undefined && <text className="l-top-number" y="1">{number}</text>}
      </g>
      {WAY.map((angle, i) => (
        <g key={angle} transform={`rotate(${angle})`} style={{ '--i': i } as CSSProperties}>
          <Person className="l-top-guest" {...GUESTS[i]} />
        </g>
      ))}
      <g transform="rotate(-135)"><Person className="l-top-waiter" top="#1f47a6" hair="#1d1917" /></g>
      <g transform="rotate(-45)"><Person className="l-top-busser" top="#393d49" hair="#6d4a31" /></g>
    </svg>
  );
}

/** Head and shoulders from above, facing the table. */
function Person({ className, top, hair }: { className: string; top: string; hair: string }) {
  return (
    <g className={className}>
      <ellipse cy="124" rx="29" ry="16" fill={top} />
      <path d="M-22 120q-4-16 2-20M22 120q4-16-2-20" fill="none" stroke={top} strokeWidth="9" strokeLinecap="round" />
      <circle cy="121" r="14.5" fill={hair} />
    </g>
  );
}
