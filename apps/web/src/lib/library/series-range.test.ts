import { expect, it } from 'vitest';
import { seriesRange } from './series-range';

const positions = Array.from({ length: 388 }, (_, i) => i + 1);

it('uses inclusive episode numbers, without counting repeated or overlapping positions twice', () => {
  const result = seriesRange('001-10, 15, 17-20, 8 - 9, 19', positions);
  expect(result.error).toBe('');
  expect([...result.selected]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 17, 18, 19, 20]);
});

it('uses the actual positions in a series with gaps and treats an empty filter as all parts', () => {
  expect([...seriesRange('10-14', [10, 12, 14, 15]).selected]).toEqual([10, 12, 14]);
  expect([...seriesRange('  ', positions).selected]).toEqual(positions);
});

it.each(['0', '-2', '10-4', '1-', '1,,2', '1, banana', '1.5', '389', '1-9999999999999999'])(
  'rejects an invalid selection %s',
  (input) => expect(seriesRange(input, positions).error).not.toBe(''),
);
