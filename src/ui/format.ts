/** 312 -> "5:12" */
export function mmss(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Seconds since midnight -> "7:42 PM" */
export function clockLabel(seconds: number): string {
  const total = Math.floor(seconds / 60) % (24 * 60);
  const h = Math.floor(total / 60);
  return `${h % 12 || 12}:${String(total % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "T7" -> "Table 7" */
export const tableName = (id: string) => `Table ${id.replace(/^T/, '')}`;
