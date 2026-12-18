// Use the numbers printed on the series, which can start above one or have gaps.
// Check existing positions instead of expanding potentially enormous ranges.
export function seriesRange(input: string, positions: number[]) {
  const selected = new Set<number>();
  if (!input.trim()) return { selected: new Set(positions), error: '' };

  const available = new Set(positions);
  for (const item of input.split(',')) {
    const match = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(item.trim());
    if (!match) return { selected, error: 'Use numbers or ranges, like 1-10, 15, 17-20.' };
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (start < 1 || !Number.isSafeInteger(end)) return { selected, error: 'Enter positive whole numbers.' };
    if (end < start) return { selected, error: 'Put the smaller number first in each range.' };
    for (const n of [start, end]) {
      if (!available.has(n)) return { selected, error: `Number ${n} is missing from this series.` };
    }
    if (start === end) selected.add(start);
    else for (const n of positions) if (n >= start && n <= end) selected.add(n);
  }
  return { selected, error: '' };
}
