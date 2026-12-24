import type { TableDef, TableStatus } from '../sim/types';

/** The words that always go with a table colour. */
export const STATUS_WORD: Record<TableStatus, string> = {
  free: 'Free',
  waiting: 'Seated, no waiter yet',
  served: 'Seated',
  dirty: 'To clear',
};

/** A table seen from above, chairs included. The top takes the state colour, the chairs take the text colour. */
export function TableGlyph({ table, status, size = 44 }: { table: TableDef; status?: TableStatus; size?: number }) {
  const long = table.shape === 'long';
  const w = long ? 40 : table.seats === 2 ? 20 : 26;
  const h = long ? 22 : w;
  const cx = 32;
  const cy = 24;
  const chairs: Array<[number, number, number, number]> = [];
  if (long) {
    for (const dx of [-13, 0, 13]) {
      chairs.push([cx + dx - 4.5, cy - h / 2 - 6, 9, 4], [cx + dx - 4.5, cy + h / 2 + 2, 9, 4]);
    }
  } else {
    chairs.push([cx - w / 2 - 6, cy - 5, 4, 10], [cx + w / 2 + 2, cy - 5, 4, 10]);
    if (table.seats === 4) chairs.push([cx - 5, cy - h / 2 - 6, 10, 4], [cx - 5, cy + h / 2 + 2, 10, 4]);
  }
  return (
    <svg className="l-table-glyph" width={(size * 64) / 48} height={size} viewBox="0 0 64 48" aria-hidden="true">
      {chairs.map(([x, y, cw, ch]) => (
        <rect key={`${x} ${y}`} x={x} y={y} width={cw} height={ch} rx="2" fill="currentColor" />
      ))}
      <rect
        x={cx - w / 2} y={cy - h / 2} width={w} height={h}
        rx={table.shape === 'round' ? w / 2 : 3}
        className={status ? `l-fill-${status}` : 'l-fill-plain'}
      />
    </svg>
  );
}

/** One head per guest, seen from above like the tables. */
export function PartyGlyph({ size }: { size: number }) {
  return (
    <span className="l-party-glyph" aria-hidden="true">
      {Array.from({ length: size }, (_, i) => <i key={i} />)}
    </span>
  );
}
