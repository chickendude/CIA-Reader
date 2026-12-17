// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Capture the drizzle insert chain so we can assert the upsert shape
// without a real database. vi.hoisted lets the mock factory reference the
// spies directly (no forwarding wrapper, so no unused-arg lint noise).
const { insert, values, onConflictDoNothing } = vi.hoisted(() => {
  const onConflictDoNothing = vi.fn().mockResolvedValue(undefined);
  const values = vi.fn(() => ({ onConflictDoNothing }));
  const insert = vi.fn(() => ({ values }));
  return { insert, values, onConflictDoNothing };
});

const { lockedRows, set } = vi.hoisted(() => ({
  lockedRows: vi.fn(),
  set: vi.fn(() => ({ where: vi.fn() })),
}));

vi.mock('./db/index.js', () => ({
  db: {
    insert,
    transaction: (run: (tx: unknown) => unknown) => run({
      select: () => ({
        from: () => ({
          where: () => ({ orderBy: () => ({ for: lockedRows }) }),
        }),
      }),
      update: () => ({ set }),
    }),
  },
  schema: {
    userLanguages: {
      userId: 'user_id',
      language: 'language',
      hiddenInSwitcher: 'hidden_in_switcher',
    },
  },
}));

beforeEach(() => {
  set.mockClear();
  lockedRows.mockReset();
  insert.mockClear();
  values.mockClear();
  onConflictDoNothing.mockClear();
});

afterEach(() => vi.resetModules());

describe('addUserLanguage', () => {
  it('keeps preferences and visibility when selecting an existing language', async () => {
    const { addUserLanguage } = await import('./user-languages.js');
    await addUserLanguage('u1', 'mr');

    expect(values).toHaveBeenCalledWith({
      userId: 'u1',
      language: 'mr',
    });
    expect(onConflictDoNothing).toHaveBeenCalledOnce();
  });
});

describe('setUserLanguageVisibility', () => {
  it.each([['hide', true], ['show', false]] as const)('changes only visibility on %s', async (action, hidden) => {
    const { setUserLanguageVisibility } = await import('./user-languages.js');
    lockedRows.mockResolvedValue([
      { language: 'mr', hiddenInSwitcher: !hidden },
      { language: 'or', hiddenInSwitcher: false },
    ]);
    expect(await setUserLanguageVisibility('u1', 'mr', action)).toEqual({ ok: true });
    expect(lockedRows).toHaveBeenCalledWith('update');
    expect(set).toHaveBeenCalledWith({ hiddenInSwitcher: hidden, updatedAt: expect.any(Date) });
  });

  it('rejects hiding the last visible language or changing an unowned one', async () => {
    const { setUserLanguageVisibility } = await import('./user-languages.js');
    lockedRows.mockResolvedValue([
      { language: 'hi', hiddenInSwitcher: false },
      { language: 'mr', hiddenInSwitcher: true },
    ]);
    expect(await setUserLanguageVisibility('u1', 'or', 'show')).toMatchObject({ ok: false });
    expect(await setUserLanguageVisibility('u1', 'hi', 'hide')).toMatchObject({ ok: false });
    expect(set).not.toHaveBeenCalled();
  });
});
