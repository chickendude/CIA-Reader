// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const executeFn = vi.fn();

vi.mock('./db/index.js', () => ({
  db: { execute: (...a: unknown[]) => executeFn(...a) },
}));

const { bookComprehensionPct, getActivityCounts, getLanguageStats } = await import('./learning-stats.js');

beforeEach(() => {
  executeFn.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('language totals', () => {
  beforeEach(() => {
    executeFn
      .mockResolvedValueOnce([{ known: 42, learning: 7 }])
      .mockResolvedValueOnce([{ known: 3, learning: 2, ignored: 1 }]);
  });

  it('loads only the known word total and phrase statistics for the web page', async () => {
    executeFn.mockResolvedValueOnce([{ n: 10 }]);
    expect(await getActivityCounts('u1', 'ru')).toEqual({
      knownCount: 42,
      knownPhrasesCount: 3,
      learningPhrasesCount: 2,
      ignoredPhrasesCount: 1,
      encounteredPhrasesCount: 10,
    });
    expect(executeFn).toHaveBeenCalledTimes(3);
  });

  it('keeps the learning and encountered word counts for API clients', async () => {
    executeFn.mockResolvedValueOnce([{ n: 100 }]);
    expect(await getLanguageStats('u1', 'ru')).toEqual({
      knownCount: 42,
      learningCount: 7,
      encounteredCount: 100,
      knownPhrasesCount: 3,
      learningPhrasesCount: 2,
    });
  });
});

describe('bookComprehensionPct', () => {
  it('returns known ÷ total word-tokens as a rounded percent', async () => {
    executeFn.mockResolvedValueOnce([{ total: 100, known: 72 }]);
    expect(await bookComprehensionPct('u1', ['t1', 't2'])).toBe(72);
  });

  it('rounds to the nearest whole percent', async () => {
    executeFn.mockResolvedValueOnce([{ total: 3, known: 1 }]); // 33.33%
    expect(await bookComprehensionPct('u1', ['t1'])).toBe(33);
  });

  it('is null when the texts have no word tokens yet (worker not run)', async () => {
    executeFn.mockResolvedValueOnce([{ total: 0, known: 0 }]);
    expect(await bookComprehensionPct('u1', ['t1'])).toBeNull();
  });

  it('is null (and runs no query) for an empty text set', async () => {
    expect(await bookComprehensionPct('u1', [])).toBeNull();
    expect(executeFn).not.toHaveBeenCalled();
  });
});
