// @vitest-environment node
import { SUPPORTED_LANGUAGE_CODES } from '@ciareader/shared-types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LanguageOption } from '$lib/server/language-context.js';

// Mock the user_languages query — the layout loader pulls active
// languages for the rail picker.
const userLanguageRows = vi.fn<
  () => Promise<Array<{ language: string; hiddenInSwitcher?: boolean }>>
>();
vi.mock('$lib/server/db/index.js', async () => ({
  schema: await import('$lib/server/db/schema.js'),
  db: {
    select() {
      return {
        from() {
          return {
            where: () => userLanguageRows(),
          };
        },
      };
    },
  },
}));

const { load } = await import('./+layout.server.js');

type LoadEvent = Parameters<typeof load>[0];

function englishNames(options: LanguageOption[]) {
  return options.map((lang) => lang.displayName);
}

function makeEvent({
  locals,
  cookie,
}: {
  locals: Record<string, unknown>;
  cookie?: string;
}): LoadEvent {
  return {
    locals,
    cookies: {
      get: (name: string) => (name === 'cia_lang' ? cookie : undefined),
    },
  } as unknown as LoadEvent;
}

beforeEach(() => {
  userLanguageRows.mockReset();
  userLanguageRows.mockResolvedValue([]);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('root +layout.server.ts load', () => {
  it('returns a null user when nobody is signed in', async () => {
    const data = await load(makeEvent({ locals: {} }));
    if (!data) throw new Error('load returned void');
    expect(data.user).toBeNull();
    expect(data.availableLanguages).toContainEqual(expect.objectContaining({ code: 'hi' }));
    const names = englishNames(data.availableLanguages);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
    expect(data.addableLanguages).toEqual([]);
    expect(userLanguageRows).not.toHaveBeenCalled();
  });

  it('serializes only the public user fields when signed in', async () => {
    const data = await load(
      makeEvent({
        locals: {
          user: {
            id: 'u1',
            email: 'a@b.c',
            displayName: 'Alex',
            role: 'user',
            emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
            // Fields that must NOT leak via the layout loader — these live on
            // the full User type but are not safe to send to every page.
            passwordHash: 'secret',
            themePreference: 'dark',
          },
        },
      }),
    );
    if (!data) throw new Error('load returned void');
    expect(data.user).toEqual({
      id: 'u1',
      email: 'a@b.c',
      displayName: 'Alex',
      role: 'user',
      // layout exposes a boolean flag, not the raw timestamp.
      emailVerified: true,
    });
  });

  it("includes the user's active languages in availableLanguages", async () => {
    userLanguageRows.mockResolvedValue([{ language: 'hi' }, { language: 'mr' }]);
    const data = await load(
      makeEvent({
        locals: { user: { id: 'u1', email: 'a@b.c', displayName: null, role: 'user' } },
        cookie: 'mr',
      }),
    );
    if (!data) throw new Error('load returned void');
    expect(data.availableLanguages.map((l: { code: string }) => l.code)).toEqual(['hi', 'mr']);
    expect(data.currentLanguage).toBe('mr');
  });

  it('sorts both language lists by English name without changing the default', async () => {
    userLanguageRows.mockResolvedValue([
      { language: 'hi' },
      { language: 'yi' },
      { language: 'ru' },
      { language: 'eu', hiddenInSwitcher: true },
    ]);
    const data = await load(makeEvent({ locals: { user: { id: 'u1' } } }));
    if (!data) throw new Error('load returned void');
    expect(data.currentLanguage).toBe('hi');
    expect(englishNames(data.availableLanguages)).toEqual(['Hindi', 'Russian', 'Yiddish']);
    const addable = englishNames(data.addableLanguages);
    expect(addable).toContain('Basque');
    expect(addable).toEqual([...addable].sort((a, b) => a.localeCompare(b, 'en')));
  });

  it.each(['hi', undefined])('keeps a hidden language selected with cookie %s', async (cookie) => {
    userLanguageRows.mockResolvedValue([
      { language: 'hi', hiddenInSwitcher: true },
      { language: 'mr' },
      { language: 'unsupported' },
    ]);
    const data = await load(makeEvent({ locals: { user: { id: 'u1' } }, cookie }));
    if (!data) throw new Error('load returned void');
    expect(data.availableLanguages.map((lang: { code: string }) => lang.code)).toEqual(['mr']);
    expect(data.currentLanguage).toBe('hi');
    expect(data.addableLanguages).toContainEqual(expect.objectContaining({ code: 'hi', hidden: true }));
  });

  it('offers hidden languages for restoration even when every language has been added', async () => {
    userLanguageRows.mockResolvedValue(SUPPORTED_LANGUAGE_CODES.map((language) => ({
      language, hiddenInSwitcher: language === 'hi',
    })));
    const data = await load(makeEvent({ locals: { user: { id: 'u1' } } }));
    expect(data).toMatchObject({ addableLanguages: [{ code: 'hi', hidden: true }] });
  });

  it('offers new languages separately from the visible menu', async () => {
    userLanguageRows.mockResolvedValue([{ language: 'hi' }]);
    const data = await load(makeEvent({ locals: { user: { id: 'u1' } } }));
    if (!data) throw new Error('load returned void');
    expect(data.addableLanguages).toHaveLength(SUPPORTED_LANGUAGE_CODES.length - 1);
    expect(data.addableLanguages).toContainEqual(expect.objectContaining({ code: 'ru', hidden: false }));
    expect(data.addableLanguages).not.toContainEqual(expect.objectContaining({ code: 'hi' }));
  });

  it('falls back when the cia_lang cookie does not match an active language', async () => {
    userLanguageRows.mockResolvedValue([{ language: 'hi' }]);
    const data = await load(
      makeEvent({
        locals: { user: { id: 'u1', email: 'a@b.c', displayName: null, role: 'user' } },
        cookie: 'or', // user has no Odia row → cookie ignored, falls back to first active
      }),
    );
    if (!data) throw new Error('load returned void');
    expect(data.currentLanguage).toBe('hi');
  });

  it('does not 500 when the user_languages query throws', async () => {
    userLanguageRows.mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const data = await load(
      makeEvent({
        locals: { user: { id: 'u1', email: 'a@b.c', displayName: null, role: 'user' } },
      }),
    );
    if (!data) throw new Error('load returned void');
    // Picker is empty but the layout still renders.
    expect(data.availableLanguages).toEqual([]);
  });
});
