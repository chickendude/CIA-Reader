// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const knownLemmaCountsByLanguage = vi.fn();
vi.mock('$lib/server/learning-stats.js', () => ({ knownLemmaCountsByLanguage: (id: string) => knownLemmaCountsByLanguage(id) }));

const addUserLanguage = vi.fn();
const setUserLanguageVisibility = vi.fn();

vi.mock('$lib/server/user-languages.js', () => ({
  addUserLanguage: (...a: unknown[]) => addUserLanguage(...a),
  setUserLanguageVisibility: (...a: unknown[]) => setUserLanguageVisibility(...a),
}));

type Mod = typeof import('./+page.server.js');
const USER = { id: 'u1' };

function makeCookies() {
  return { set: vi.fn(), get: vi.fn(), delete: vi.fn(), serialize: vi.fn() };
}

async function callLoad(user: typeof USER | null) {
  const { load } = (await import('./+page.server.js')) as Mod;
  const event = {
    locals: { user },
    url: new URL('http://x/languages/new'),
  } as unknown as Parameters<Mod['load']>[0];
  try {
    return await load(event);
  } catch (e) {
    return e as { status: number; location?: string };
  }
}

async function callAction(
  fields: { language?: string; baseline?: string; visibility?: string; popup?: string },
  user: typeof USER | null = USER,
  cookies = makeCookies(),
) {
  const { actions } = (await import('./+page.server.js')) as Mod;
  const fd = new FormData();
  if (fields.language !== undefined) fd.append('language', fields.language);
  if (fields.popup !== undefined) fd.append('popup', fields.popup);
  if (fields.visibility !== undefined) fd.append('visibility', fields.visibility);
  if (fields.baseline !== undefined) fd.append('baseline', fields.baseline);
  const event = {
    locals: { user },
    cookies,
    url: new URL('http://x/languages/new'),
    request: { formData: () => Promise.resolve(fd) } as unknown as Request,
  } as unknown as Parameters<Mod['actions']['default']>[0];
  try {
    return { res: await actions.default!(event), cookies };
  } catch (e) {
    return { res: e as { status: number; location?: string }, cookies };
  }
}

beforeEach(() => {
  setUserLanguageVisibility.mockReset();
  addUserLanguage.mockReset();
  addUserLanguage.mockResolvedValue(undefined);
});

afterEach(() => vi.resetModules());

describe('/languages/new loader', () => {
  it('loads the signed-in reader’s word counts for a direct visit', async () => {
    const knownCounts = new Map([['hi', 42]]);
    knownLemmaCountsByLanguage.mockResolvedValue(knownCounts);
    expect(await callLoad(USER)).toEqual({ knownCounts });
    expect(knownLemmaCountsByLanguage).toHaveBeenCalledWith('u1');
  });

  it('redirects anonymous visitors to /login with a next param', async () => {
    const res = (await callLoad(null)) as { status: number; location: string };
    expect(res.status).toBe(303);
    expect(res.location).toBe('/login?next=%2Flanguages%2Fnew');
  });
});

describe('/languages/new add action', () => {
  it('adds the chosen language, switches, and redirects to /library', async () => {
    const { res, cookies } = await callAction({ language: 'mr' });
    expect((res as { status: number; location: string }).status).toBe(303);
    expect((res as { location: string }).location).toBe('/library');
    expect(addUserLanguage).toHaveBeenCalledWith('u1', 'mr');
    expect(cookies.set).toHaveBeenCalledWith(
      'cia_lang',
      'mr',
      expect.objectContaining({ path: '/' }),
    );
  });

  it('switches from the popup without redirecting the underlying page', async () => {
    const { res, cookies } = await callAction({ language: 'mr', popup: 'true' });
    expect(res).toEqual({ ok: true, current: 'mr' });
    expect(addUserLanguage).toHaveBeenCalledWith('u1', 'mr');
    expect(cookies.set).toHaveBeenCalledWith('cia_lang', 'mr', expect.any(Object));
  });

  it('ignores the starting level from an older form', async () => {
    await callAction({ language: 'mr', baseline: 'intermediate' });
    expect(addUserLanguage).toHaveBeenCalledWith('u1', 'mr');
  });

  it('rejects an unsupported language with 400', async () => {
    const { res } = await callAction({ language: 'xx' });
    expect((res as { status: number }).status).toBe(400);
    expect(addUserLanguage).not.toHaveBeenCalled();
  });

  it('bounces an anonymous submitter to /login', async () => {
    const { res } = await callAction({ language: 'mr' }, null);
    expect((res as { status: number; location: string }).status).toBe(303);
    expect((res as { location: string }).location).toContain('/login');
  });
});

describe('/languages/new visibility', () => {
  it.each(['hide', 'show'])('keeps the selected language on %s', async (visibility) => {
    const cookies = makeCookies();
    cookies.get.mockReturnValue('hi');
    setUserLanguageVisibility.mockResolvedValue({ ok: true });
    const { res } = await callAction({ language: 'hi', visibility, popup: 'true' }, USER, cookies);
    expect(res).toEqual({ ok: true });
    expect(setUserLanguageVisibility).toHaveBeenCalledWith('u1', 'hi', visibility);
    expect(cookies.set).not.toHaveBeenCalled();
    expect(addUserLanguage).not.toHaveBeenCalled();
  });

  it('leaves the cookie alone if hiding the last language fails', async () => {
    setUserLanguageVisibility.mockResolvedValue({ ok: false, message: 'Keep at least one language visible.' });
    const { res, cookies } = await callAction({ language: 'hi', visibility: 'hide' });
    expect(res).toMatchObject({ status: 400, data: { language: 'hi', ok: false } });
    expect(cookies.set).not.toHaveBeenCalled();
  });

  it('rejects invalid changes without adding a language', async () => {
    const { res } = await callAction({ language: 'hi', visibility: 'remove' });
    expect(res).toMatchObject({ status: 400 });
    expect(setUserLanguageVisibility).not.toHaveBeenCalled();
    expect(addUserLanguage).not.toHaveBeenCalled();
  });
});
