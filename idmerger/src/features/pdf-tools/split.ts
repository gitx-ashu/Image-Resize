/** Pure rules for splitting. Page numbers are positions in the current arrangement, from 1. */
export const MAX_PARTS = 500;

/** "1-3, 5, 8-" gives one group per comma-separated entry. Throws a readable message. */
export function parseRanges(text: string, total: number): number[][] {
  const entries = text.split(',').map((s) => s.trim()).filter(Boolean);
  if (!entries.length) throw new Error('Enter page ranges, for example 1-3, 4, 5-.');
  if (entries.length > MAX_PARTS) throw new Error(`Use at most ${MAX_PARTS} ranges.`);
  return entries.map((entry) => {
    const m = /^(\d+)(\s*[-–]\s*(\d*))?$/.exec(entry);
    if (!m) throw new Error(`"${entry}" is not a page or a range.`);
    const from = Number(m[1]), to = m[2] === undefined ? from : m[3] ? Number(m[3]) : total;
    if (from < 1 || to > total || from > total) throw new Error(`"${entry}" is outside pages 1 to ${total}.`);
    if (to < from) throw new Error(`"${entry}" runs backwards.`);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  });
}

export function everyN(total: number, n: number): number[][] {
  if (!Number.isInteger(n) || n < 1) throw new Error('Pages per file must be a whole number, 1 or more.');
  return Array.from({ length: Math.ceil(total / n) }, (_, f) =>
    Array.from({ length: Math.min(n, total - f * n) }, (_, i) => f * n + i + 1));
}

/** File name part such as "p3" or "p1-4", zero-padded so files sort in order. */
export function partLabel(group: number[], total: number) {
  const pad = (n: number) => String(n).padStart(String(total).length, '0');
  return group.length === 1 ? `p${pad(group[0]!)}` : `p${pad(group[0]!)}-${pad(group[group.length - 1]!)}`;
}
