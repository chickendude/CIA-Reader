import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';

import WordPopup from './WordPopup.svelte';
import type { ServerToken, ServerNumberForms } from './types.js';

const page = vi.hoisted(() => ({ data: { user: { id: 'reader' } as { id: string } | null } }));
vi.mock('$app/state', () => ({ page }));

const { pushToast } = vi.hoisted(() => ({ pushToast: vi.fn() }));
vi.mock('$lib/components/toast/toast-store.js', () => ({
  getToastStore: () => ({ pushToast }),
}));

beforeAll(() => {
  // jsdom doesn't ship matchMedia; the popup uses it to switch between
  // mobile-sheet and desktop-static layouts. Stub a desktop matcher so the $effect doesn't throw.
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query === '(min-width: 960px)',
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
        onchange: null,
      }),
    });
  }
});

afterEach(() => {
  cleanup();
  // Belt + braces: clear any portaled popup the cleanup didn't.
  document.body
    .querySelectorAll('[data-testid="word-popup"], [data-testid="word-popup-empty"]')
    .forEach((el) => el.remove());
});

function makeNumberForms(
  overrides: Partial<ServerNumberForms> = {},
): ServerNumberForms {
  return {
    value: '123',
    digitsLatin: '123',
    digitsDeva: '१२३',
    digitsOrya: '୧୨୩',
    hi: { spelled: 'एक सौ तेईस', romanized: 'ek sau teīs' },
    mr: { spelled: 'एकशे तेवीस', romanized: 'ēkaśē tēvīsa' },
    odia: { spelled: 'ଏକ ଶହ ତେଇଶ', romanized: 'ēka śaha tēiśa' },
    eu: { spelled: 'ehun eta hogeita hiru', romanized: '' },
    ...overrides,
  };
}

function makeToken(overrides: Partial<ServerToken> = {}): ServerToken {
  return {
    id: 't1',
    idx: 0,
    surface: '123',
    isWord: true,
    isAmbiguous: false,
    isOov: false,
    lemmaId: null,
    romanization: null,
    glossDefault: null,
    personalGloss: null,
    candidates: [],
    features: {},
    numberForms: null,
    status: 'unknown',
    ...overrides,
  };
}

describe('Study status on a text owned by someone else', () => {
  afterEach(() => {
    page.data.user = { id: 'reader' };
    vi.unstubAllGlobals();
  });

  function openWord(lemmaId: string | null = 'word') {
    const request = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') return Response.json({});
      if (url.includes('/phrases/')) return Response.json({ translations: [] });
      return Response.json({
        lemma: { id: 'word', headword: 'формирование', pos: 'NOUN' },
        translations: { personal: [], official: [], community: [] },
      });
    });
    vi.stubGlobal('fetch', request);
    const onStatusChange = vi.fn();
    render(WordPopup, {
      token: makeToken({ surface: 'формирования', lemmaId }),
      phrase: { phraseId: 'phrase', startTokenIdx: 0, endTokenIdx: 2, glossDefault: null, status: 'unknown' },
      language: 'ru', isOwner: false, onClose: vi.fn(), onStatusChange,
    });
    return { request, onStatusChange };
  }

  it('lets a signed-in reader use the buttons and shortcuts without granting text edits', async () => {
    const { request, onStatusChange } = openWord();
    const controls = within(screen.getByRole('group', { name: 'Mark status' }));
    expect(screen.queryByRole('button', { name: 'Fix' })).toBeNull();
    await fireEvent.click(controls.getByRole('button', { name: 'Known' }));
    await waitFor(() => expect(onStatusChange).toHaveBeenCalledWith('word', 'known'));
    expect(request).toHaveBeenCalledWith('/api/v1/me/known-lemmas/word', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ status: 'known' }),
    }));
    for (const [key, status] of [['l', 'learning'], ['i', 'ignored'], ['k', 'known']]) {
      await fireEvent.keyDown(window, { key });
      await waitFor(() => expect(onStatusChange).toHaveBeenLastCalledWith('word', status));
    }
  });

  it.each(['word', null])('lets a signed-in reader mark a phrase with selected lemma %s', async (lemmaId) => {
    const { request } = openWord(lemmaId);
    const controls = within(screen.getByRole('group', { name: 'Mark phrase status' }));
    await fireEvent.click(controls.getByRole('button', { name: 'Known' }));
    expect(request).toHaveBeenCalledWith('/api/v1/me/known-phrases/phrase', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ status: 'known' }),
    }));
  });

  it('hides study controls and ignores shortcuts for guests', async () => {
    page.data.user = null;
    const { request } = openWord();
    expect(screen.queryByRole('group', { name: 'Mark status' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Mark phrase status' })).toBeNull();
    await fireEvent.keyDown(window, { key: 'k' });
    expect(request.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });
});

it('opens a counterpart and returns without changing the selected token', async () => {
  const token = makeToken({ lemmaId: 'a', surface: 'иду', status: 'known' });
  const onClose = vi.fn();
  const request = vi.fn(async (url: string) => {
    const first = url.includes('/a/');
    return Response.json({
      lemma: { id: first ? 'a' : 'b', headword: first ? 'идти́' : 'ходи́ть', pos: 'VERB' },
      studyStatus: first ? 'known' : 'learning',
      translations: { official: [], personal: [], community: [] },
      relations: first ? [{
        type: 'motion', targetId: 'b', note: 'On foot',
        target: { id: 'b', lemma: 'ходи́ть', pos: 'VERB', meaning: 'walk', aspect: 'imperfective', motion: 'multidirectional' },
      }, {
        type: 'aspect', targetId: 'c', note: null,
        target: { id: 'c', lemma: 'пойти́', pos: 'VERB', meaning: 'go', aspect: 'perfective' },
      }, {
        type: 'related', targetId: 'd', note: null,
        target: { id: 'd', lemma: 'ход', pos: 'NOUN', meaning: 'movement' },
      }] : [],
    });
  });
  vi.stubGlobal('fetch', request);
  try {
    render(WordPopup, { token, language: 'ru', isOwner: false, onClose });
    const group = await screen.findByRole('region', { name: 'Counterparts' });
    expect(group.querySelectorAll('h3')).toHaveLength(1);
    expect([...group.querySelectorAll('.pos-abbr')].map(el => el.textContent))
      .toEqual(['v perf', 'v imp multi']);
    expect(group.textContent).toContain('On foot');
    const summary = screen.getByText('Related words');
    expect(summary.closest('details')?.open).toBe(false);
    await fireEvent.click(await screen.findByRole('button', { name: 'ходи́ть' }));
    await waitFor(() => expect((screen.getByTestId('headword-input') as HTMLInputElement).value).toBe('ходи́ть'));
    await fireEvent.click(await screen.findByRole('button', { name: 'Back to идти́' }));
    expect(await screen.findByText('Counterparts')).toBeTruthy();
    expect((screen.getByTestId('headword-input') as HTMLInputElement).value).toBe('идти́');
    expect(token).toMatchObject({ lemmaId: 'a', status: 'known' });
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('copies the source sentence for the current selection, including punctuation', async () => {
  const chapterTokens = ['पहले', '।', ' ', 'एक', ' ', 'बात', '!', ' ', 'फिर', '।'].map(
    (surface, idx) => makeToken({ id: String(idx), idx, surface, isWord: /\p{L}/u.test(surface) }),
  );
  const writeText = vi.fn().mockResolvedValue(undefined);
  const props = { chapterTokens, language: 'hi' as const, isOwner: false, onClose: vi.fn() };
  const view = render(WordPopup, { ...props, token: chapterTokens[5]! });
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  try {
    const copy = screen.getByRole('button', { name: 'Copy sentence' });
    await fireEvent.click(copy);
    expect(writeText).toHaveBeenLastCalledWith('एक बात!');
    expect(pushToast).toHaveBeenCalledWith({ kind: 'success', message: 'Sentence copied.' });
    await view.rerender({ ...props, token: chapterTokens[8]! });
    writeText.mockRejectedValueOnce(new Error('Clipboard access denied'));
    await fireEvent.click(copy);
    expect(writeText).toHaveBeenLastCalledWith('फिर।');
    expect(pushToast).toHaveBeenLastCalledWith({ kind: 'error', message: 'Could not copy the sentence.' });
    expect(props.onClose).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('WordPopup number-only token block', () => {
  it.each([
    ['hi', 'Hindi', '१२३', 'एक सौ तेईस', 'ek sau teīs'],
    ['mr', 'Marathi', '१२३', 'एकशे तेवीस', 'ēkaśē tēvīsa'],
    ['or', 'Odia', '୧୨୩', 'ଏକ ଶହ ତେଇଶ', 'ēka śaha tēiśa'],
  ] as const)(
    'renders only the %s number forms with Latin + native digits',
    (language, label, nativeDigits, spelled, romanized) => {
      render(WordPopup, {
        token: makeToken({ numberForms: makeNumberForms() }),
        language,
        isOwner: true,
        onClose: vi.fn(),
      });
      // Sheet portals to <body>, so query document.body rather than the
      // testing-library container.
      const heading = document.body.querySelector('.num-title');
      expect(heading?.textContent).toContain('123');
      expect(heading?.textContent).toContain(nativeDigits);
      expect(heading?.textContent).not.toContain(
        language === 'or' ? '१२३' : '୧୨୩',
      );

      const block = document.body.querySelector('[data-testid="number-forms"]');
      expect(block).not.toBeNull();
      const entries = document.body.querySelectorAll('.num-entry');
      expect(entries).toHaveLength(1);
      const text = block!.textContent ?? '';
      expect(text).toContain(label);
      expect(text).toContain(spelled);
      expect(text).toContain(romanized);
      if (language !== 'hi') expect(text).not.toContain('एक सौ तेईस');
      if (language !== 'mr') expect(text).not.toContain('एकशे तेवीस');
      if (language !== 'or') expect(text).not.toContain('ଏକ ଶହ ତେଇଶ');
    },
  );

  it('hides the status / translations / fix affordances for number tokens', () => {
    // Pass a non-null lemmaId to force the number branch to suppress
    // the status group explicitly (rather than relying on the absent-
    // lemma path that already hides it).
    render(WordPopup, {
      token: makeToken({
        lemmaId: 'should-not-matter',
        features: {},
        numberForms: makeNumberForms(),
      }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    expect(document.body.querySelector('.sp-status')).toBeNull();
    expect(document.body.querySelector('.translations')).toBeNull();
    expect(document.body.querySelector('.add-toggle')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Fix' })).toBeNull();
  });

  it('renders the existing lemma popup when numberForms is null', () => {
    render(WordPopup, {
      token: makeToken({ surface: 'पाठ', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    expect(
      document.body.querySelector('[data-testid="number-forms"]'),
    ).toBeNull();
    expect(
      document.body.querySelector('[data-testid="word-popup"]'),
    ).not.toBeNull();
  });

  it('renders a negative + decimal value end-to-end', () => {
    // The Python parser emits the canonical sign + decimal in
    // digitsLatin / digitsDeva / digitsOrya, and the spelled-out
    // form already includes the language minus / point words. The
    // popup template just renders strings, so a `-3.14` token shows
    // the signed/decimal Latin digits in the heading and the
    // "ऋण ... दशमलव ..." spelled-out block in the body.
    render(WordPopup, {
      token: makeToken({
        surface: '-3.14',
        features: {},
        numberForms: makeNumberForms({
          value: '-3.14',
          digitsLatin: '-3.14',
          digitsDeva: '-३.१४',
          digitsOrya: '-୩.୧୪',
          hi: {
            spelled: 'ऋण तीन दशमलव एक चार',
            romanized: 'r̥ṇ tīn daśamlav ek cār',
          },
          mr: {
            spelled: 'उणे तीन दशांश एक चार',
            romanized: 'uṇē tīna daśāṁśa ēka cāra',
          },
          odia: {
            spelled: 'ଋଣ ତିନି ଦଶମିକ ଏକ ଚାରି',
            romanized: 'r̥ṇa tini daśamika ēka cāri',
          },
        }),
      }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    const heading = document.body.querySelector('.num-title');
    // Latin + native digits both carry the sign + decimal point.
    expect(heading?.textContent).toContain('-3.14');
    expect(heading?.textContent).toContain('-३.१४');
    const block = document.body.querySelector('[data-testid="number-forms"]');
    expect(block?.textContent).toContain('ऋण');
    expect(block?.textContent).toContain('दशमलव');
    expect(block?.textContent).toContain('ऋण तीन दशमलव एक चार');
  });

  it.each([
    ['123', '123', 'сто двадцать три'],
    ['2018-й', '2018', 'две тысячи восемнадцатый'],
    ['2010-м', '2010', 'две тысячи десятом'],
    ['14-ти', '14', 'четырнадцати'],
  ])('reads Russian %s with its printed ending', (surface, value, reading) => {
    render(WordPopup, {
      token: makeToken({ surface, numberForms: makeNumberForms({ value, digitsLatin: value }) }),
      language: 'ru',
      isOwner: true,
      onClose: vi.fn(),
    });
    expect(document.body.querySelector('.num-title')?.textContent?.trim()).toBe(surface);
    expect(screen.getByTestId('number-forms').textContent).toContain(reading);
    expect(screen.queryByTestId('number-needs-reprocess')).toBeNull();
  });

  it('renders the Basque (eu) spelled-out reading, suppressing romanization + duplicate digits', () => {
    // The reader's request: hovering "11" in a Basque text shows
    // "hamaika". Basque is Latin-script (base-20), so there is no
    // separate romanization stripe and the heading shows the Latin
    // digits only once (no native-script duplicate).
    render(WordPopup, {
      token: makeToken({
        surface: '11',
        features: {},
        numberForms: makeNumberForms({
          value: '11',
          digitsLatin: '11',
          eu: { spelled: 'hamaika', romanized: '' },
        }),
      }),
      language: 'eu',
      isOwner: true,
      onClose: vi.fn(),
    });
    const block = document.body.querySelector('[data-testid="number-forms"]');
    expect(block?.textContent).toContain('Basque');
    expect(block?.textContent).toContain('hamaika');
    // No Indic spelling leaks into a Basque reader.
    expect(block?.textContent).not.toContain('एक सौ तेईस');
    // Latin-script: the (empty) romanization stripe is suppressed.
    expect(block?.querySelector('.num-roman')).toBeNull();
    // Heading shows the Latin digits once — no duplicated native copy.
    const heading = document.body.querySelector('.num-title');
    expect(heading?.querySelector('.num-native')).toBeNull();
    expect(heading?.textContent).toContain('11');
  });

  it('shows a reprocess hint for legacy number tokens whose numberForms column is null', () => {
    // An older chapter can link a numeral to a dictionary entry even when the number forms are
    // missing.
    render(WordPopup, {
      token: makeToken({
        surface: '1,013,322',
        lemmaId: 'auto-created-lem',
        features: {},
        numberForms: null,
      }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    expect(
      document.body.querySelector('[data-testid="number-needs-reprocess"]'),
    ).not.toBeNull();
    // No misleading "Lemma 1,013,322" / status / translations / Fix.
    expect(document.body.querySelector('.sp-row')).toBeNull();
    expect(document.body.querySelector('.sp-status')).toBeNull();
    expect(document.body.querySelector('.translations')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Fix' })).toBeNull();
  });
});

describe('WordPopup translation reporting', () => {
  function makePayload() {
    return {
      lemma: { id: 'lem-1', headword: 'पानी', pos: 'NOUN', glossDefault: null },
      translations: {
        personal: [],
        official: [],
        community: [
          {
            id: 'tr-com-1',
            source: 'user',
            submittedBy: 'someone-else',
            body: 'wrong',
            targetLanguage: 'en',
            sourceAttribution: null,
            parentTranslationId: null,
            provenance: { kind: 'community', attribution: null },
            voteScore: 0,
            viewerVote: null,
          },
        ],
      },
    };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders a Report button on each community row when isOwner=true', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(makePayload()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(
        document.body.querySelector('[data-testid="report-button"]'),
      ).not.toBeNull();
    });
  });

  it('hides the Report button when isOwner=false', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(makePayload()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: false,
      onClose: vi.fn(),
    });
    // Wait for the popup payload to render so we know fetch has resolved.
    await waitFor(() => {
      expect(document.body.querySelector('.community-row')).not.toBeNull();
    });
    expect(
      document.body.querySelector('[data-testid="report-button"]'),
    ).toBeNull();
  });
});

describe('WordPopup — admin hide translation', () => {
  function makePayload(hidden = false) {
    return {
      lemma: { id: 'lem-1', headword: 'पानी', pos: 'NOUN', glossDefault: null },
      translations: {
        personal: [],
        official: [],
        community: [
          {
            id: 'tr-com-1',
            source: 'user',
            submittedBy: 'someone-else',
            body: 'wrong',
            targetLanguage: 'en',
            sourceAttribution: null,
            parentTranslationId: null,
            provenance: { kind: 'community', attribution: null },
            voteScore: 0,
            viewerVote: null,
            hidden,
          },
        ],
      },
    };
  }

  function jres(payload: unknown) {
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows a Hide button on community rows for an admin', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jres(makePayload())));
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: false,
      isAdmin: true,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(
        document.body.querySelector('[data-testid="hide-button"]'),
      ).not.toBeNull();
    });
  });

  it('does not show a Hide button for a non-admin', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jres(makePayload())));
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      isAdmin: false,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('.community-row')).not.toBeNull();
    });
    expect(
      document.body.querySelector('[data-testid="hide-button"]'),
    ).toBeNull();
  });

  it('clicking Hide PATCHes the hidden endpoint with hidden:true + a reason', async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      if (String(input).includes('/hidden')) return jres({ translation: {} });
      return jres(makePayload());
    });
    vi.stubGlobal('fetch', fetchMock);
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: false,
      isAdmin: true,
      onClose: vi.fn(),
    });
    const btn = await waitFor(() => {
      const b = document.body.querySelector(
        '[data-testid="hide-button"]',
      ) as HTMLButtonElement | null;
      expect(b).not.toBeNull();
      return b!;
    });
    btn.click();
    await waitFor(() => {
      const call = fetchMock.mock.calls.find((c) =>
        String(c[0]).includes('/api/v1/admin/translations/tr-com-1/hidden'),
      );
      expect(call).toBeTruthy();
      const init = (call as unknown as unknown[])[1] as RequestInit;
      expect(init.method).toBe('PATCH');
      const body = JSON.parse(String(init.body));
      expect(body.hidden).toBe(true);
      expect(typeof body.reason).toBe('string');
      expect(body.reason.length).toBeGreaterThan(0);
    });
  });

  it('keeps a hidden row out of the list, behind a "Show hidden" reveal that unhides', async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      if (String(input).includes('/hidden')) return jres({ translation: {} });
      return jres(makePayload(true));
    });
    vi.stubGlobal('fetch', fetchMock);
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: false,
      isAdmin: true,
      onClose: vi.fn(),
    });
    // The hidden row is NOT in the main list (no inline hide/unhide button),
    // but a collapsed reveal toggle is offered.
    const toggle = await waitFor(() => {
      const b = document.body.querySelector(
        '[data-testid="hidden-reveal-toggle"]',
      ) as HTMLButtonElement | null;
      expect(b).not.toBeNull();
      return b!;
    });
    expect(document.body.querySelector('[data-testid="hide-button"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="unhide-button"]')).toBeNull();
    // Expand → the unhide control appears, and clicking it PATCHes hidden:false.
    toggle.click();
    const unhide = await waitFor(() => {
      const b = document.body.querySelector(
        '[data-testid="unhide-button"]',
      ) as HTMLButtonElement | null;
      expect(b).not.toBeNull();
      return b!;
    });
    unhide.click();
    await waitFor(() => {
      const call = fetchMock.mock.calls.find((c) =>
        String(c[0]).includes('/api/v1/admin/translations/tr-com-1/hidden'),
      );
      expect(call).toBeTruthy();
      const init = (call as unknown as unknown[])[1] as RequestInit;
      expect(JSON.parse(String(init.body)).hidden).toBe(false);
    });
  });

  it('keeps hidden rows out of the visible list but shows visible ones inline', async () => {
    const payload = {
      lemma: { id: 'lem-1', headword: 'पानी', pos: 'NOUN', glossDefault: null },
      translations: {
        personal: [],
        official: [],
        community: [
          {
            id: 'tr-vis',
            source: 'user',
            submittedBy: 'someone-else',
            body: 'visible one',
            targetLanguage: 'en',
            sourceAttribution: null,
            parentTranslationId: null,
            provenance: { kind: 'community', attribution: null },
            voteScore: 0,
            viewerVote: null,
            hidden: false,
          },
          {
            id: 'tr-hid',
            source: 'user',
            submittedBy: 'someone-else',
            body: 'hidden one',
            targetLanguage: 'en',
            sourceAttribution: null,
            parentTranslationId: null,
            provenance: { kind: 'community', attribution: null },
            voteScore: 0,
            viewerVote: null,
            hidden: true,
          },
        ],
      },
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jres(payload)));
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: false,
      isAdmin: true,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.textContent).toContain('visible one');
    });
    // The hidden row's text is not in the main list until the reveal is opened.
    expect(document.body.textContent).not.toContain('hidden one');
    expect(
      document.body.querySelector('[data-testid="hidden-reveal-toggle"]'),
    ).not.toBeNull();
  });
});

describe('WordPopup — definition-language filter (Basque dictionary)', () => {
  function official(id: string, body: string, targetLanguage: string) {
    return {
      id,
      source: 'official_dictionary',
      submittedBy: null,
      body,
      targetLanguage,
      sourceAttribution: 'Wiktionary',
      parentTranslationId: null,
      provenance: { kind: 'imported', attribution: 'Wiktionary' },
      voteScore: 0,
      viewerVote: null,
    };
  }

  function basquePayload() {
    return {
      lemma: { id: 'lem-eu', headword: 'etxe', pos: 'NOUN', glossDefault: 'house' },
      translations: {
        personal: [],
        official: [
          official('off-en', 'house', 'en'),
          official('off-es', 'casa', 'es'),
          official('off-eu', 'eraikin bat', 'eu'),
        ],
        community: [],
      },
      definitionLanguages: ['en', 'es', 'eu'],
    };
  }

  function res(payload: unknown) {
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders a chip + badge per definition language and shows all by default', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res(basquePayload())));
    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('.official-row')).not.toBeNull();
    });
    for (const code of ['en', 'es', 'eu']) {
      expect(
        document.body.querySelector(`[data-testid="def-lang-chip-${code}"]`),
      ).not.toBeNull();
    }
    const list = document.body.querySelector('.translations')!;
    expect(list.textContent).toContain('house');
    expect(list.textContent).toContain('casa');
    expect(list.textContent).toContain('eraikin bat');
    expect(list.textContent).not.toContain('Wiktionary');
    // Each row is badged with its definition language.
    expect(list.textContent).toContain('Spanish');
    expect(list.textContent).toContain('Euskara');
  });

  it('hides a language when its chip is toggled off', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res(basquePayload())));
    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('.official-row')).not.toBeNull();
    });
    const esChip = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="def-lang-chip-es"]',
    )!;
    esChip.click();
    await waitFor(() => {
      expect(document.body.querySelector('.translations')!.textContent).not.toContain(
        'casa',
      );
    });
    const list = document.body.querySelector('.translations')!;
    expect(list.textContent).toContain('house');
    expect(list.textContent).toContain('eraikin bat');
    expect(esChip.getAttribute('data-active')).toBe('0');
  });

  function fakeStorage(seed: Record<string, string> = {}) {
    const store = new Map<string, string>(Object.entries(seed));
    return {
      store,
      api: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
        clear: () => store.clear(),
        key: () => null,
        length: 0,
      },
    };
  }

  const PREF_KEY = 'ciareader:hidden-definition-languages';

  it('persists a toggled-off language to localStorage', async () => {
    const storage = fakeStorage();
    vi.stubGlobal('localStorage', storage.api);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res(basquePayload())));

    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('.official-row')).not.toBeNull();
    });
    document.body
      .querySelector<HTMLButtonElement>('[data-testid="def-lang-chip-es"]')!
      .click();
    await waitFor(() => {
      expect(storage.store.get(PREF_KEY)).toBeDefined();
    });
    expect(JSON.parse(storage.store.get(PREF_KEY)!)).toContain('es');
  });

  it('re-applies a persisted hidden language from the start', async () => {
    const storage = fakeStorage({ [PREF_KEY]: JSON.stringify(['es']) });
    vi.stubGlobal('localStorage', storage.api);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res(basquePayload())));

    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('.official-row')).not.toBeNull();
    });
    // Spanish is hidden from the first render; English/Basque remain.
    const list = document.body.querySelector('.translations')!;
    expect(list.textContent).not.toContain('casa');
    expect(list.textContent).toContain('house');
    expect(
      document.body
        .querySelector('[data-testid="def-lang-chip-es"]')!
        .getAttribute('data-active'),
    ).toBe('0');
  });

  it('omits the filter entirely when only one definition language is present', async () => {
    const payload = basquePayload();
    payload.translations.official = [official('off-en', 'house', 'en')];
    payload.definitionLanguages = ['en'];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res(payload)));
    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('.official-row')).not.toBeNull();
    });
    expect(document.body.querySelector('[data-testid="def-lang-filter"]')).toBeNull();
    // No per-row badge either, since there's nothing to disambiguate.
    expect(document.body.querySelector('.def-lang-badge')).toBeNull();
  });
});

describe('WordPopup — admin Basque reference panel', () => {
  function jres(payload: unknown) {
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  const TRANSLATIONS = {
    lemma: { id: 'lem-eu', headword: 'etxe', pos: 'NOUN', glossDefault: 'house' },
    translations: { personal: [], official: [], community: [] },
    definitionLanguages: ['en'],
  };
  const REFERENCE = {
    word: 'etxe',
    results: [
      {
        source: 'elhuyar_es',
        label: 'Elhuyar eu-es',
        headword: 'etxe',
        pos: 'iz.',
        definition: 'casa',
        examples: ['etxe handia : casa grande'],
        url: 'https://hiztegiak.elhuyar.eus/eu/etxe',
      },
      {
        source: 'elhuyar_en',
        label: 'Elhuyar eu-en',
        headword: 'etxe',
        pos: 'iz.',
        definition: 'house',
        examples: [],
        url: 'https://hiztegiak.elhuyar.eus/eu/etxe',
      },
      {
        source: 'euskaltzaindia',
        label: 'Euskaltzaindiaren Hiztegia',
        headword: 'etxe',
        pos: 'iz.',
        definition: 'Bizitzeko eraikina.',
        examples: ['etxe berria'],
        url: 'https://www.euskaltzaindia.eus/',
      },
    ],
  };

  function stubFetch() {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/admin/basque-dictionary')) return jres(REFERENCE);
      return jres(TRANSLATIONS);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('auto-loads (no toggle) and shows ES/EN/EU tabs with the active entry, no source label/link', async () => {
    const fetchMock = stubFetch();
    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      isAdmin: true,
      onClose: vi.fn(),
    });
    // Expanded by default: the Spanish entry appears with no click.
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="admin-ref"]')!.textContent).toContain(
        'casa',
      );
    });
    expect(
      fetchMock.mock.calls.some((c) =>
        String(c[0]).includes('/admin/basque-dictionary?word=etxe'),
      ),
    ).toBe(true);
    // The three language tabs render; no collapsible toggle.
    for (const lang of ['es', 'en', 'eu']) {
      expect(document.body.querySelector(`[data-testid="ref-tab-${lang}"]`)).not.toBeNull();
    }
    expect(document.body.querySelector('[data-testid="admin-ref-toggle"]')).toBeNull();
    // Per-entry source label + "source" link are gone (the tab conveys it).
    const panel = document.body.querySelector('[data-testid="admin-ref"]')!;
    expect(panel.querySelector('.admin-ref-link')).toBeNull();
    expect(panel.textContent).not.toContain('Elhuyar eu-es');
    expect(panel.textContent).not.toContain('source');
  });

  it('shows each part-of-speech once, suppressing it on consecutive same-POS senses', async () => {
    const mkRef = (pos: string, definition: string) => ({
      source: 'elhuyar_es',
      label: 'Elhuyar eu-es',
      headword: 'nabarmen',
      pos,
      definition,
      examples: [] as string[],
      url: 'https://hiztegiak.elhuyar.eus/eu/nabarmen',
    });
    // Five senses under one tab: izond. ×3 then adb. ×2 (mirrors the reader popup).
    const MULTI = {
      word: 'nabarmen',
      results: [
        mkRef('izond.', 'evidente, patente, manifiesto'),
        mkRef('izond.', 'notable, importante, singular'),
        mkRef('izond.', 'extravagante, excéntrico'),
        mkRef('adb.', 'notoriamente, obviamente'),
        mkRef('adb.', 'llamando la atención'),
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('/admin/basque-dictionary')) return jres(MULTI);
        return jres(TRANSLATIONS);
      }),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'nabarmen', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      isAdmin: true,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="admin-ref"]')!.textContent).toContain(
        'evidente, patente, manifiesto',
      );
    });
    // All five senses render…
    expect(document.body.querySelectorAll('[data-testid="admin-ref"] .ext-row').length).toBe(5);
    // …but the POS label appears only when it changes: izond. once, adb. once.
    const poses = Array.from(
      document.body.querySelectorAll('[data-testid="admin-ref"] .ext-pos'),
    ).map((el) => el.textContent);
    expect(poses).toEqual(['izond.', 'adb.']);
  });

  it('switches the upstream source when another tab is selected', async () => {
    stubFetch();
    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      isAdmin: true,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="admin-ref"]')!.textContent).toContain(
        'casa',
      );
    });
    document.body.querySelector<HTMLButtonElement>('[data-testid="ref-tab-en"]')!.click();
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="admin-ref"]')!.textContent).toContain(
        'house',
      );
    });
    // Spanish entry is no longer shown under the English tab.
    expect(document.body.querySelector('[data-testid="admin-ref"]')!.textContent).not.toContain(
      'casa',
    );
  });

  it('keeps examples behind a hover trigger (only when an entry has them)', async () => {
    stubFetch();
    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      isAdmin: true,
      onClose: vi.fn(),
    });
    // ES entry has an example → a trigger button whose popover holds the text.
    await waitFor(() => {
      expect(document.body.querySelector('.ext-ex')).not.toBeNull();
    });
    expect(document.body.querySelector('.ext-ex .ext-ex-pop')!.textContent).toContain(
      'casa grande',
    );
    // EN entry has no examples → no trigger.
    document.body.querySelector<HTMLButtonElement>('[data-testid="ref-tab-en"]')!.click();
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="admin-ref"]')!.textContent).toContain(
        'house',
      );
    });
    expect(document.body.querySelector('.ext-ex')).toBeNull();
  });

  it('is absent for a non-admin', async () => {
    stubFetch();
    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      isAdmin: false,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="word-popup"]')).not.toBeNull();
    });
    expect(document.body.querySelector('[data-testid="admin-ref"]')).toBeNull();
  });

  it('is absent for an admin reading a non-Basque language', async () => {
    stubFetch();
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-eu' }),
      language: 'hi',
      isOwner: false,
      isAdmin: true,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="word-popup"]')).not.toBeNull();
    });
    expect(document.body.querySelector('[data-testid="admin-ref"]')).toBeNull();
  });

  it('keeps a manual reference search and does not snap back to the parsed headword', async () => {
    // Reference results vary by the `word=` query param, and carry an entry
    // in every language tab so the assertion holds whichever tab is active.
    const refFor = (word: string) => ({
      word,
      results: ['elhuyar_es', 'elhuyar_en', 'euskaltzaindia'].map((source) => ({
        source,
        label: source,
        headword: word,
        pos: 'iz.',
        definition: `def-${word}`,
        examples: [],
        url: `https://hiztegiak.elhuyar.eus/eu/${word}`,
      })),
    });
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname.includes('/admin/basque-dictionary/autocomplete')) {
        return jres({ term: url.searchParams.get('term'), terms: [] });
      }
      if (url.pathname.includes('/admin/basque-dictionary')) {
        return jres(refFor(url.searchParams.get('word') ?? ''));
      }
      return jres(TRANSLATIONS);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-eu' }),
      language: 'eu',
      isOwner: false,
      isAdmin: true,
      onClose: vi.fn(),
    });

    // Auto-load shows the parsed headword's entry first.
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="admin-ref"]')!.textContent).toContain(
        'def-etxe',
      );
    });

    // Admin searches a different word in the reference box.
    const search = document.body.querySelector<HTMLInputElement>('[data-testid="ref-search"]')!;
    search.value = 'pena';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    // The panel shows the searched word's entry…
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="admin-ref"]')!.textContent).toContain(
        'def-pena',
      );
    });

    // …and does not revert to the parsed headword (the bug). Give any pending
    // auto-load effect a chance to fire, then confirm the search held.
    await new Promise((r) => setTimeout(r, 50));
    const panel = document.body.querySelector('[data-testid="admin-ref"]')!;
    expect(panel.textContent).toContain('def-pena');
    expect(panel.textContent).not.toContain('def-etxe');
    // The parsed headword was fetched exactly once (on open) — no auto-reload
    // stomped the manual search.
    const etxeCalls = fetchMock.mock.calls.filter((c) =>
      String(c[0]).includes('basque-dictionary?word=etxe'),
    );
    expect(etxeCalls.length).toBe(1);
  });
});

describe('WordPopup — book frequency', () => {
  function jres(payload: unknown) {
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  afterEach(() => vi.unstubAllGlobals());

  it.each([0, 5])('shows a book frequency of %i for a lemma token', async (count) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('/frequency')) return jres({ book: count, text: count });
        return jres({
          lemma: { id: 'lem-1', headword: 'etxe', pos: 'NOUN', glossDefault: null },
          translations: { personal: [], official: [], community: [] },
        });
      }),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-1' }),
      language: 'eu',
      isOwner: false,
      textId: '11111111-1111-1111-1111-111111111111',
      onClose: vi.fn(),
    });
    await waitFor(() => {
      const el = document.body.querySelector('[data-testid="book-frequency"]');
      expect(el?.querySelector('.sp-freq-count')?.textContent).toBe('x' + count);
    });
  });

  it('shows the lemma (not the surface) as the title with a right-aligned freq badge', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('/frequency')) return jres({ book: 4, text: 1 });
        return jres({
          lemma: { id: 'lem-1', headword: 'pena', pos: 'NOUN', glossDefault: null },
          translations: { personal: [], official: [], community: [] },
        });
      }),
    );
    render(WordPopup, {
      // Clicked the inflected form "Penaren"; the header should show the lemma.
      token: makeToken({ surface: 'Penaren', lemmaId: 'lem-1' }),
      language: 'eu',
      isOwner: false,
      textId: '11111111-1111-1111-1111-111111111111',
      onClose: vi.fn(),
    });
    await waitFor(() => {
      const input = document.body.querySelector<HTMLInputElement>(
        '[data-testid="headword-input"]',
      );
      expect(input?.value).toBe('pena');
    });
    // No "Lemma" label row anymore.
    expect(document.body.querySelector('.sp-head')?.textContent).not.toContain('Lemma');
    const badge = document.body.querySelector('[data-testid="book-frequency"]');
    expect(badge?.textContent).toContain('x4');
    expect(badge?.getAttribute('aria-label')).toBe('this word appears 4 times in the book');
    expect(badge?.querySelector('[role="tooltip"]')?.textContent).toContain(
      'appears 4 times in the book',
    );
  });

  it('omits the frequency row when no textId is supplied', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jres({
          lemma: { id: 'lem-1', headword: 'etxe', pos: 'NOUN', glossDefault: null },
          translations: { personal: [], official: [], community: [] },
        }),
      ),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-1' }),
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('.sp-pos-pill')).not.toBeNull();
    });
    expect(document.body.querySelector('[data-testid="book-frequency"]')).toBeNull();
  });
});

describe('WordPopup — sentence translation', () => {
  function jres(payload: unknown) {
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  const LEMMA = {
    lemma: { id: 'lem-1', headword: 'etxe', pos: 'NOUN', glossDefault: null },
    translations: { personal: [], official: [], community: [] },
  };

  afterEach(() => vi.unstubAllGlobals());

  it('translates from the icon beside Copy without a separate translations heading', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/translate-sentence')) {
          if (JSON.parse(String(init?.body)).cachedOnly) return jres({ translation: null });
          return jres({ sentence: 'Portuetxe kalea.', translation: 'Portuetxe street.' });
        }
        if (url.includes('/frequency')) return jres({ book: 0, text: 0 });
        return jres(LEMMA);
      }),
    );
    const token = makeToken({
      surface: 'etxe',
      lemmaId: 'lem-1',
      chapterId: '22222222-2222-2222-2222-222222222222',
    });
    render(WordPopup, {
      token,
      chapterTokens: [token],
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });
    await screen.findByRole('list', { name: 'Translations' });
    expect(screen.queryByRole('heading', { name: /Translations/ })).toBeNull();
    const translate = screen.getByRole('button', { name: 'Translate sentence' });
    expect(translate.nextElementSibling).toBe(screen.getByRole('button', { name: 'Copy sentence' }));
    expect(translate.querySelector('svg')).not.toBeNull();
    expect(translate.textContent?.trim()).toBe('');
    expect(screen.queryByTestId('sentence-translate')).toBeNull();
    await fireEvent.click(translate);
    expect(await screen.findByText('Portuetxe street.')).toBeTruthy();
    expect(screen.queryByTestId('translate-sentence-btn')).toBeNull();
  });

  it('hides the button for client tokens without a chapter id', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jres(LEMMA)));
    render(WordPopup, {
      token: makeToken({ surface: 'etxe', lemmaId: 'lem-1' }),
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="word-popup"]')).not.toBeNull();
    });
    expect(
      document.body.querySelector('[data-testid="translate-sentence-btn"]'),
    ).toBeNull();
  });
});

describe('WordPopup — feature pills', () => {
  function makePayload() {
    return {
      lemma: { id: 'lem-rahiba', headword: 'ରହିବା', pos: 'VERB', glossDefault: null },
      translations: { personal: [], official: [], community: [] },
    };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders pills for the token features in catalog order', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(makePayload()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    render(WordPopup, {
      token: makeToken({
        surface: 'ରହିଲି',
        lemmaId: 'lem-rahiba',
        features: { Tense: 'Past', Person: '1', Number: 'Sing' },
      }),
      language: 'or',
      isOwner: true,
      onClose: vi.fn(),
    });
    const row = await waitFor(() => {
      const el = document.body.querySelector('[data-testid="feature-pills"]');
      if (!el) throw new Error('no pills row');
      return el;
    });
    const pills = Array.from(row.querySelectorAll('[data-testid="feat-pill"]'));
    // Tense (sortOrder=20) → Person (70) → Number (80) — pills sort by category.
    expect(pills.map((p) => p.getAttribute('data-feat-key'))).toEqual([
      'Tense',
      'Person',
      'Number',
    ]);
    // Hover-tooltip text comes through as the long label.
    expect(pills[0]!.querySelector('[role="tooltip"]')?.textContent).toBe(
      'past tense',
    );
    expect(pills[1]!.querySelector('[role="tooltip"]')?.textContent).toBe(
      'first person',
    );
    expect(pills[2]!.querySelector('[role="tooltip"]')?.textContent).toBe(
      'singular',
    );
  });

  it('hides the pill row when the token has no features', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(makePayload()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    render(WordPopup, {
      token: makeToken({
        surface: 'ରହିବା',
        lemmaId: 'lem-rahiba',
        features: {},
      }),
      language: 'or',
      isOwner: true,
      onClose: vi.fn(),
    });
    // Wait for the lemma row so we know the popup payload resolved.
    await waitFor(() => {
      expect(document.body.querySelector('.sp-pos-pill')).not.toBeNull();
    });
    expect(
      document.body.querySelector('[data-testid="feature-pills"]'),
    ).toBeNull();
  });
});

describe('WordPopup — add-translation form (no buttons, focus, refetch)', () => {
  function emptyPayload() {
    return {
      canEdit: true,
      lemma: { id: 'lem-1', headword: 'पानी', pos: 'NOUN', glossDefault: null },
      translations: { personal: [], official: [], community: [] },
    };
  }

  function payloadWith(personal: { id: string; body: string }[]) {
    return {
      canEdit: true,
      lemma: { id: 'lem-1', headword: 'पानी', pos: 'NOUN', glossDefault: null },
      translations: {
        personal: personal.map((p) => ({
          id: p.id,
          source: 'user',
          submittedBy: 'me',
          body: p.body,
          targetLanguage: 'en',
          sourceAttribution: null,
          parentTranslationId: null,
          provenance: { kind: 'personal', attribution: null },
          voteScore: 0,
          viewerVote: null,
        })),
        official: [],
        community: [],
      },
    };
  }

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('focuses the textarea as soon as "+ Add your translation" is clicked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(emptyPayload())),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    const toggle = await waitFor(() => {
      const el = document.body.querySelector<HTMLButtonElement>('.sp-primary-display');
      if (!el) throw new Error('add-toggle missing');
      return el;
    });
    toggle.click();
    await waitFor(() => {
      const textarea = document.body.querySelector<HTMLTextAreaElement>(
        '.sp-primary-form textarea',
      );
      expect(textarea).not.toBeNull();
      expect(document.activeElement).toBe(textarea);
    });
  });

  it('does not render any Save/Cancel buttons inside the add-translation form', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(emptyPayload())),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    const toggle = await waitFor(() => {
      const el = document.body.querySelector<HTMLButtonElement>('.sp-primary-display');
      if (!el) throw new Error('add-toggle missing');
      return el;
    });
    toggle.click();
    const form = await waitFor(() => {
      const el = document.body.querySelector<HTMLFormElement>('.sp-primary-form');
      if (!el) throw new Error('add-form missing');
      return el;
    });
    expect(form.querySelector('button')).toBeNull();
  });

  it('shows the newly-added translation in the popup after Enter submits', async () => {
    const fetchMock = vi
      .fn()
      // initial GET — empty payload
      .mockResolvedValueOnce(jsonResponse(emptyPayload()))
      // POST /api/v1/translations — server echoes the row back
      .mockResolvedValueOnce(
        jsonResponse({
          translation: {
            id: 'tr-mine',
            source: 'user',
            submittedBy: 'me',
            body: 'water',
            targetLanguage: 'en',
            sourceAttribution: null,
            parentTranslationId: null,
            provenance: { kind: 'personal', attribution: null },
            voteScore: 0,
            viewerVote: null,
          },
        }),
      )
      // refetch GET — payload now contains the personal row
      .mockResolvedValueOnce(
        jsonResponse(payloadWith([{ id: 'tr-mine', body: 'water' }])),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    const toggle = await waitFor(() => {
      const el = document.body.querySelector<HTMLButtonElement>('.sp-primary-display');
      if (!el) throw new Error('add-toggle missing');
      return el;
    });
    toggle.click();
    const textarea = await waitFor(() => {
      const el = document.body.querySelector<HTMLTextAreaElement>(
        '.sp-primary-form textarea',
      );
      if (!el) throw new Error('textarea missing');
      return el;
    });

    // Type via the same mechanism Svelte's bind:value listens for.
    textarea.value = 'water';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );

    // The user sees the new translation immediately — added rows
    // become the new primary slot at the top of the popup. The
    // bottom add form collapses back to the toggle button.
    await waitFor(() => {
      const primary = document.body.querySelector(
        '[data-testid="primary-translation-edit"]',
      );
      expect(primary?.textContent ?? '').toContain('water');
      expect(document.body.querySelector('.sp-primary-form')).toBeNull();
      expect(document.body.querySelector('.sp-primary-display')).not.toBeNull();
    });
  });
});

describe('WordPopup — edit + delete personal translations', () => {
  function personalRow(id: string, body: string) {
    return {
      id,
      source: 'user' as const,
      submittedBy: 'me',
      body,
      targetLanguage: 'en',
      sourceAttribution: null,
      parentTranslationId: null,
      provenance: { kind: 'personal' as const, attribution: null },
      voteScore: 0,
      viewerVote: null,
    };
  }

  function payloadOf(personal: { id: string; body: string }[]) {
    return {
      canEdit: true,
      lemma: { id: 'lem-1', headword: 'पानी', pos: 'NOUN', glossDefault: null },
      translations: {
        personal: personal.map((p) => personalRow(p.id, p.body)),
        official: [],
        community: [],
      },
    };
  }

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // The list-row Edit + Delete buttons cover the secondary personal
  // translations only — the primary (oldest) one moved out into its
  // own slot at the top of the popup, so payloads need at least two
  // personal rows to surface a list-row to act on.
  const TWO_PERSONAL = [
    { id: 'tr-1', body: 'water' },
    { id: 'tr-2', body: 'lake' },
  ];

  it('renders Edit + Delete buttons on each non-primary personal row when isOwner=true', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(payloadOf(TWO_PERSONAL))),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(
        document.body.querySelector('[data-testid="edit-personal"]'),
      ).not.toBeNull();
      expect(
        document.body.querySelector('[data-testid="delete-personal"]'),
      ).not.toBeNull();
    });
  });

  it('hides Edit + Delete buttons on non-primary personal rows when isOwner=false', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(payloadOf(TWO_PERSONAL))),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: false,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      expect(document.body.querySelector('[data-testid="personal-row"]')).not.toBeNull();
    });
    expect(document.body.querySelector('[data-testid="edit-personal"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="delete-personal"]')).toBeNull();
  });

  it('Edit swaps the secondary row for a focused textarea and PATCHes the body on Enter', async () => {
    const fetchMock = vi
      .fn()
      // initial GET
      .mockResolvedValueOnce(jsonResponse(payloadOf(TWO_PERSONAL)))
      // PATCH
      .mockResolvedValueOnce(
        jsonResponse({ translation: personalRow('tr-2', 'pond') }),
      )
      // refetch GET
      .mockResolvedValueOnce(
        jsonResponse(
          payloadOf([
            { id: 'tr-1', body: 'water' },
            { id: 'tr-2', body: 'pond' },
          ]),
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const onPersonalTranslationChange = vi.fn();
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
      onPersonalTranslationChange,
    });

    const editBtn = await waitFor(() => {
      const el = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="edit-personal"]',
      );
      if (!el) throw new Error('edit-personal missing');
      return el;
    });
    editBtn.click();

    const textarea = await waitFor(() => {
      const el = document.body.querySelector<HTMLTextAreaElement>(
        '[data-testid="edit-personal-form"] textarea',
      );
      if (!el) throw new Error('edit textarea missing');
      return el;
    });
    expect(document.activeElement).toBe(textarea);
    expect(textarea.value).toBe('lake');

    textarea.value = 'pond';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );

    await waitFor(() => {
      expect(
        document.body.querySelector('[data-testid="edit-personal-form"]'),
      ).toBeNull();
      const list = document.body.querySelector('.translations');
      expect(list?.textContent ?? '').toContain('pond');
      // The primary row didn't change, so the parent gets the
      // unchanged primary body (the live-update channel only carries
      // the primary).
      expect(onPersonalTranslationChange).toHaveBeenCalledWith(
        'lem-1',
        'water',
      );
    });

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        typeof url === 'string' &&
        url.endsWith('/api/v1/translations/tr-2') &&
        (init as RequestInit | undefined)?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
  });

  it('Delete on a secondary row confirms, sends DELETE, and refetches', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(payloadOf(TWO_PERSONAL)))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        jsonResponse(payloadOf([{ id: 'tr-1', body: 'water' }])),
      );
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });

    const delBtn = await waitFor(() => {
      const el = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="delete-personal"]',
      );
      if (!el) throw new Error('delete-personal missing');
      return el;
    });
    delBtn.click();

    await waitFor(() => {
      expect(
        document.body.querySelector('[data-testid="personal-row"]'),
      ).toBeNull();
    });

    const deleteCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        typeof url === 'string' &&
        url.endsWith('/api/v1/translations/tr-2') &&
        (init as RequestInit | undefined)?.method === 'DELETE',
    );
    expect(deleteCall).toBeDefined();
  });

  it('Delete is a no-op when window.confirm is dismissed', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(payloadOf(TWO_PERSONAL)));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });

    const delBtn = await waitFor(() => {
      const el = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="delete-personal"]',
      );
      if (!el) throw new Error('delete-personal missing');
      return el;
    });
    delBtn.click();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      document.body.querySelector('[data-testid="personal-row"]'),
    ).not.toBeNull();
  });

  it('fires onPersonalTranslationChange after a successful add', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(payloadOf([])))
      .mockResolvedValueOnce(jsonResponse({ translation: personalRow('tr-1', 'water') }))
      .mockResolvedValueOnce(jsonResponse(payloadOf([{ id: 'tr-1', body: 'water' }])));
    vi.stubGlobal('fetch', fetchMock);

    const onPersonalTranslationChange = vi.fn();
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
      onPersonalTranslationChange,
    });

    const toggle = await waitFor(() => {
      const el = document.body.querySelector<HTMLButtonElement>('.sp-primary-display');
      if (!el) throw new Error('add-toggle missing');
      return el;
    });
    toggle.click();
    const textarea = await waitFor(() => {
      const el = document.body.querySelector<HTMLTextAreaElement>(
        '.sp-primary-form textarea',
      );
      if (!el) throw new Error('add textarea missing');
      return el;
    });
    textarea.value = 'water';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );

    await waitFor(() => {
      expect(onPersonalTranslationChange).toHaveBeenCalledWith('lem-1', 'water');
    });
  });
});

describe('WordPopup — primary translation editor (above status buttons)', () => {
  function personalRow(id: string, body: string) {
    return {
      id,
      source: 'user' as const,
      submittedBy: 'me',
      body,
      targetLanguage: 'en',
      sourceAttribution: null,
      parentTranslationId: null,
      provenance: { kind: 'personal' as const, attribution: null },
      voteScore: 0,
      viewerVote: null,
    };
  }

  function payloadOf(personal: { id: string; body: string }[]) {
    return {
      canEdit: true,
      lemma: { id: 'lem-1', headword: 'पानी', pos: 'NOUN', glossDefault: null },
      translations: {
        personal: personal.map((p) => personalRow(p.id, p.body)),
        official: [],
        community: [],
      },
    };
  }

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function awaitElement<T extends Element>(selector: string): Promise<T> {
    return waitFor(() => {
      const el = document.body.querySelector<T>(selector);
      if (!el) throw new Error(`missing ${selector}`);
      return el;
    });
  }

  it('renders an empty primary slot when the viewer has no personal translation', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(payloadOf([]))),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    const slot = await awaitElement<HTMLElement>(
      '[data-testid="primary-translation-edit"]',
    );
    expect(slot.dataset.empty).toBe('1');
    expect(slot.textContent ?? '').toContain('+ Add your translation');
  });

  it('shows the existing personal body in the primary slot above the status buttons', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(payloadOf([{ id: 'tr-1', body: 'water' }])),
      ),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    const slot = await awaitElement<HTMLElement>(
      '[data-testid="primary-translation-edit"]',
    );
    expect(slot.dataset.empty).toBe('0');
    expect(slot.textContent ?? '').toContain('water');

    // Slot must come before the status buttons in document order.
    const status = document.body.querySelector('.sp-status');
    expect(status).not.toBeNull();
    const cmp = slot.compareDocumentPosition(status!);
    expect(cmp & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // The primary row is hidden from the translations list to avoid
    // duplicating itself.
    const personalRows = document.body.querySelectorAll(
      '[data-testid="personal-row"]',
    );
    expect(personalRows.length).toBe(0);
  });

  it('opens the empty editor with one numbered line', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(payloadOf([]))),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    const slot = await awaitElement<HTMLButtonElement>(
      '[data-testid="primary-translation-edit"]',
    );
    slot.click();
    const textarea = await awaitElement<HTMLTextAreaElement>(
      '.sp-primary-form textarea',
    );
    expect(textarea.rows).toBe(1);
  });

  it('clicking the empty slot opens an autofocused textarea and POSTs a new personal translation', async () => {
    const fetchMock = vi
      .fn()
      // initial GET — no personal yet
      .mockResolvedValueOnce(jsonResponse(payloadOf([])))
      // POST /api/v1/translations
      .mockResolvedValueOnce(
        jsonResponse({ translation: personalRow('tr-1', 'water') }),
      )
      // refetch
      .mockResolvedValueOnce(
        jsonResponse(payloadOf([{ id: 'tr-1', body: 'water' }])),
      );
    vi.stubGlobal('fetch', fetchMock);

    const onPersonalTranslationChange = vi.fn();
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
      onPersonalTranslationChange,
    });

    const slot = await awaitElement<HTMLButtonElement>(
      '[data-testid="primary-translation-edit"]',
    );
    slot.click();

    const textarea = await awaitElement<HTMLTextAreaElement>(
      '.sp-primary-form textarea',
    );
    expect(document.activeElement).toBe(textarea);

    textarea.value = 'water';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );

    await waitFor(() => {
      const display = document.body.querySelector<HTMLElement>(
        '[data-testid="primary-translation-edit"]',
      );
      expect(display).not.toBeNull();
      expect(display!.textContent ?? '').toContain('water');
      expect(display!.dataset.empty).toBe('0');
    });

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        typeof url === 'string' &&
        url.endsWith('/api/v1/translations') &&
        (init as RequestInit | undefined)?.method === 'POST',
    );
    expect(postCall).toBeDefined();
    expect(onPersonalTranslationChange).toHaveBeenCalledWith('lem-1', 'water');
  });

  it('clicking an existing primary opens the editor pre-filled and PATCHes on Enter', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(payloadOf([{ id: 'tr-1', body: 'water' }])),
      )
      // PATCH
      .mockResolvedValueOnce(
        jsonResponse({ translation: personalRow('tr-1', 'fresh water') }),
      )
      // refetch
      .mockResolvedValueOnce(
        jsonResponse(payloadOf([{ id: 'tr-1', body: 'fresh water' }])),
      );
    vi.stubGlobal('fetch', fetchMock);

    const onPersonalTranslationChange = vi.fn();
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
      onPersonalTranslationChange,
    });

    const slot = await awaitElement<HTMLButtonElement>(
      '[data-testid="primary-translation-edit"]',
    );
    slot.click();
    const textarea = await awaitElement<HTMLTextAreaElement>(
      '.sp-primary-form textarea',
    );
    expect(textarea.value).toBe('water');
    expect(document.activeElement).toBe(textarea);

    textarea.value = 'fresh water';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );

    await waitFor(() => {
      const display = document.body.querySelector<HTMLElement>(
        '[data-testid="primary-translation-edit"]',
      );
      expect(display?.textContent ?? '').toContain('fresh water');
    });

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        typeof url === 'string' &&
        url.endsWith('/api/v1/translations/tr-1') &&
        (init as RequestInit | undefined)?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
    expect(onPersonalTranslationChange).toHaveBeenCalledWith(
      'lem-1',
      'fresh water',
    );
  });

  it('Esc cancels the primary edit and leaves the existing body in place', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(payloadOf([{ id: 'tr-1', body: 'water' }])),
      ),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });

    const slot = await awaitElement<HTMLButtonElement>(
      '[data-testid="primary-translation-edit"]',
    );
    slot.click();
    const textarea = await awaitElement<HTMLTextAreaElement>(
      '.sp-primary-form textarea',
    );
    textarea.value = 'about to be discarded';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );

    await waitFor(() => {
      const display = document.body.querySelector<HTMLElement>(
        '[data-testid="primary-translation-edit"]',
      );
      expect(display?.textContent ?? '').toContain('water');
      expect(document.body.querySelector('.sp-primary-form')).toBeNull();
    });
  });

  it('does not render the primary slot for non-owner viewers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(payloadOf([]))),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: false,
      onClose: vi.fn(),
    });
    await awaitElement('[data-testid="word-popup"]');
    expect(
      document.body.querySelector('[data-testid="primary-translation"]'),
    ).toBeNull();
  });
});

describe('WordPopup — POS pill in header', () => {
  function payloadOf(pos: string) {
    return {
      canEdit: true,
      lemma: { id: 'lem-1', headword: 'पानी', pos, glossDefault: null },
      translations: { personal: [], official: [], community: [] },
    };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders an abbreviated POS pill next to the headword and exposes the full name via aria-label', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(payloadOf('NOUN')), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    render(WordPopup, {
      token: makeToken({ surface: 'पानी', lemmaId: 'lem-1' }),
      language: 'hi',
      isOwner: true,
      onClose: vi.fn(),
    });
    await waitFor(() => {
      const pill = document.body.querySelector<HTMLElement>(
        '.sp-word [data-testid="pos-pill"]',
      );
      if (!pill) throw new Error('missing pos-pill in header');
      expect(pill.querySelector('.pos-abbr')?.textContent).toBe('n');
      expect(pill.getAttribute('aria-label')).toBe('noun');
      // The expanded name lives in the popover so it can show on hover/focus.
      expect(pill.querySelector('[role="tooltip"]')?.textContent?.trim()).toBe('noun');
    });
  });
});

describe('WordPopup — editable headword search', () => {
  afterEach(() => vi.unstubAllGlobals());

  function jres(payload: unknown) {
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  it('searches the internal dictionary as you type and loads a picked entry', async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/dictionary/eu/lemmas')) {
        return jres({
          lemmas: [{ id: 'lem-pena', headword: 'pena', pos: 'NOUN', glossDefault: 'sorrow' }],
        });
      }
      if (url.includes('/api/v1/lemmas/lem-pena/translations')) {
        return jres({
          canEdit: true,
      lemma: { id: 'lem-pena', headword: 'pena', pos: 'NOUN', glossDefault: 'sorrow' },
          translations: { personal: [], official: [], community: [] },
        });
      }
      // Initial token payload (mis-parsed PROPN) + anything else.
      return jres({
        canEdit: true,
      lemma: { id: 'lem-1', headword: 'Pena', pos: 'PROPN', glossDefault: null },
        translations: { personal: [], official: [], community: [] },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(WordPopup, {
      token: makeToken({ surface: 'Pena', lemmaId: 'lem-1' }),
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });

    const input = await waitFor(() => {
      const el = document.body.querySelector<HTMLInputElement>('[data-testid="headword-input"]');
      if (!el) throw new Error('no headword input');
      return el;
    });

    input.value = 'pena';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    // Internal results appear as you type.
    await waitFor(() => {
      const list = document.body.querySelector('[data-testid="headword-results"]');
      expect(list?.textContent).toContain('pena');
      expect(list?.textContent).toContain('sorrow');
    });

    // Clicking a result loads that lemma's translations.
    document.body.querySelector<HTMLButtonElement>('.sp-word-result')!.click();
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) =>
          String(c[0]).includes('/api/v1/lemmas/lem-pena/translations'),
        ),
      ).toBe(true);
    });
    expect(input.value).toBe('pena');
  });

  it('keeps homographs separate and marks the entry whose definition is on screen', async () => {
    const noun = { id: 'noun', headword: 'में', pos: 'NOUN', glossDefault: 'bleat, baa' };
    const adp = { id: 'adp', headword: 'में', pos: 'ADP', glossDefault: 'in, inside' };
    const request = vi.fn(async (url: string) => {
      if (url.includes('/dictionary/hi/lemmas')) return jres({ lemmas: [noun, adp] });
      return jres({
        lemma: url.includes('/adp/') ? adp : noun,
        translations: { personal: [], official: [], community: [] },
      });
    });
    vi.stubGlobal('fetch', request);
    const onStatusChange = vi.fn();
    const view = render(WordPopup, {
      token: makeToken({ surface: 'में', lemmaId: noun.id, headword: noun.headword, pos: noun.pos }),
      language: 'hi', isOwner: true, onStatusChange, onClose: vi.fn(),
    });
    const input = view.getByTestId('headword-input') as HTMLInputElement;
    input.value = 'में';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const choice = await view.findByRole('option', { name: /in, inside/ });
    expect(view.getAllByRole('option')).toHaveLength(2);
    choice.click();
    await waitFor(() => expect(view.getByTestId('pos-pill').getAttribute('data-pos')).toBe('ADP'));
    view.getByRole('button', { name: 'Known' }).click();
    await waitFor(() => expect(onStatusChange).toHaveBeenCalledWith('adp', 'known'));
    expect(request).toHaveBeenCalledWith('/api/v1/me/known-lemmas/adp', expect.objectContaining({ method: 'PATCH' }));
  });

  it('loads translations on an exact headword match as you type (no click)', async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/dictionary/eu/lemmas')) {
        return jres({
          lemmas: [{ id: 'lem-pena', headword: 'pena', pos: 'NOUN', glossDefault: 'sorrow' }],
        });
      }
      if (url.includes('/api/v1/lemmas/lem-pena/translations')) {
        return jres({
          canEdit: true,
      lemma: { id: 'lem-pena', headword: 'pena', pos: 'NOUN', glossDefault: 'sorrow' },
          translations: { personal: [], official: [], community: [] },
        });
      }
      return jres({
        canEdit: true,
      lemma: { id: 'lem-1', headword: 'Pena', pos: 'PROPN', glossDefault: null },
        translations: { personal: [], official: [], community: [] },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(WordPopup, {
      token: makeToken({ surface: 'Pena', lemmaId: 'lem-1' }),
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });

    const input = await waitFor(() => {
      const el = document.body.querySelector<HTMLInputElement>('[data-testid="headword-input"]');
      if (!el) throw new Error('no headword input');
      return el;
    });

    input.value = 'pena';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    // Typing the exact headword loads that lemma's translations — no click on
    // the suggestion list required.
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) =>
          String(c[0]).includes('/api/v1/lemmas/lem-pena/translations'),
        ),
      ).toBe(true);
    });
    // No suggestion was clicked.
    expect(document.body.querySelector('.sp-word-result')).not.toBeNull();
  });

  it('loads the top suggestion when Enter is pressed (no exact match, no click)', async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/dictionary/eu/lemmas')) {
        return jres({
          lemmas: [{ id: 'lem-pena', headword: 'pena', pos: 'NOUN', glossDefault: 'sorrow' }],
        });
      }
      if (url.includes('/api/v1/lemmas/lem-pena/translations')) {
        return jres({
          canEdit: true,
      lemma: { id: 'lem-pena', headword: 'pena', pos: 'NOUN', glossDefault: 'sorrow' },
          translations: { personal: [], official: [], community: [] },
        });
      }
      return jres({
        canEdit: true,
      lemma: { id: 'lem-1', headword: 'Pena', pos: 'PROPN', glossDefault: null },
        translations: { personal: [], official: [], community: [] },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(WordPopup, {
      token: makeToken({ surface: 'Pena', lemmaId: 'lem-1' }),
      language: 'eu',
      isOwner: false,
      onClose: vi.fn(),
    });

    const input = await waitFor(() => {
      const el = document.body.querySelector<HTMLInputElement>('[data-testid="headword-input"]');
      if (!el) throw new Error('no headword input');
      return el;
    });

    // A prefix that does not exactly match the headword: nothing auto-loads.
    input.value = 'pen';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => {
      expect(
        document.body.querySelector('[data-testid="headword-results"]')?.textContent,
      ).toContain('pena');
    });
    expect(
      fetchMock.mock.calls.some((c) =>
        String(c[0]).includes('/api/v1/lemmas/lem-pena/translations'),
      ),
    ).toBe(false);

    // Enter loads the top suggestion and closes the list.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) =>
          String(c[0]).includes('/api/v1/lemmas/lem-pena/translations'),
        ),
      ).toBe(true);
    });
    expect(document.body.querySelector('[data-testid="headword-results"]')).toBeNull();
    expect(input.value).toBe('pena');
  });
});

describe('Mobile word definitions', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  function openMobile(isAdmin: boolean) {
    const media = window.matchMedia('(min-width: 960px)');
    vi.spyOn(window, 'matchMedia').mockReturnValue({ ...media, matches: false });
    const token = makeToken({
      surface: 'एक', headword: 'एक', pos: 'NUM', lemmaId: 'one', glossDefault: 'one; a',
      canVerifyContext: true, contextVersion: 'v1', selectedBy: 'ai',
      candidates: [{ lemmaId: 'only', headword: 'एक', pos: 'ADJ', glossDefault: 'only',
        score: 1, features: {} }],
    });
    const request = vi.fn(async (_url: string, init?: RequestInit) =>
      Response.json(init?.method === 'PATCH' ? { token } : {
        lemma: { id: 'one', headword: 'एक', pos: 'NUM', glossDefault: 'one; a' },
        canEdit: isAdmin,
        translations: { official: [], personal: [], community: [] },
      }));
    vi.stubGlobal('fetch', request);
    const view = render(WordPopup, { token, language: 'hi', isAdmin, isOwner: true, onClose: vi.fn() });
    return { ...view, request };
  }

  it('keeps the word header and study status on either side of the scrolling definition', async () => {
    const view = openMobile(false);
    const definition = view.getByTestId('selected-definition');
    expect(Array.from(definition.querySelectorAll('ol li'), (item) => item.textContent)).toEqual(['one', 'a']);
    const body = definition.closest('.sheet-body');
    const header = view.getByTestId('headword-input').closest('header');
    expect(body?.previousElementSibling).toBe(header);
    expect(header?.contains(view.getByRole('button', { name: 'Close' }))).toBe(true);
    expect(view.queryByText('only')).toBeNull();
    const controls = view.getByRole('group', { name: 'Mark status' });
    expect(body?.nextElementSibling).toBe(controls.closest('footer'));
    expect(view.queryByRole('button', { name: 'Choose definition' })).toBeNull();
  });

  it('pairs a dictionary headword with its own reading for a conjugated token', async () => {
    const media = window.matchMedia('(min-width: 960px)');
    vi.spyOn(window, 'matchMedia').mockReturnValue({ ...media, matches: false });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      lemma: { id: 'go', headword: 'जाना', romanization: 'jānā', pos: 'VERB', glossDefault: 'to go' },
      translations: { personal: [], official: [], community: [] },
    })));
    const token = makeToken({ surface: 'गई', romanization: 'gaī', lemmaId: 'go', headword: 'जाना',
      pos: 'VERB', selectedBy: 'human' });
    const view = render(WordPopup, { token, language: 'hi', isOwner: true, onClose: vi.fn() });
    const reading = await view.findByText('jānā');
    expect((view.getByTestId('headword-input') as HTMLInputElement).value).toBe('जाना');
    expect(reading.closest('h2')).toBe(view.getByTestId('headword-input').closest('h2'));
    expect(view.queryByText('gaī')).toBeNull();
    expect(view.queryByText('Confirmed')).toBeNull();
  });

  it('lets an admin replace the choice for this occurrence', async () => {
    const view = openMobile(true);
    view.getByRole('button', { name: 'Choose definition' }).click();
    const alternative = await view.findByRole('button', { name: /adj only/i });
    alternative.click();
    await waitFor(() => expect(view.request).toHaveBeenCalledWith('/api/v1/tokens/t1/context', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ selectedLemmaIds: ['only'], expectedVersion: 'v1' }),
    }));
    await waitFor(() => expect(view.queryByRole('dialog', {name: 'Choose definition'})).toBeNull());
  });
});

it('shows common gender and animacy beside the Russian part of speech', async () => {
  const lemma = { id: 'orphan', headword: 'сирота́', pos: 'NOUN', gender: 'common', animacy: 'animate' };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    lemma, translations: { personal: [], official: [], community: [] },
  })));
  try {
    render(WordPopup, {
      token: makeToken({ surface: 'сироту', lemmaId: lemma.id, features: { Case: 'Acc' } }),
      language: 'ru', isOwner: false, onClose: vi.fn(),
    });
    const pill = await screen.findByTestId('pos-pill');
    expect(pill.querySelector('.pos-abbr')?.textContent).toBe('n m/f anim');
    expect(pill.getAttribute('aria-label')).toBe('noun, common, animate');
    const headword = screen.getByTestId('headword-input') as HTMLInputElement;
    expect(headword.closest('[lang]')?.getAttribute('lang')).toBe('ru');
    expect(headword.value).toBe('сирота́');
  } finally {
    vi.unstubAllGlobals();
  }
});
