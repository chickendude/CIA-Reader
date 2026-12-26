// @vitest-environment node
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const staged: Array<unknown[]> = [];
function stage(rows: unknown[]) {
  staged.push(rows);
}
function nextStaged(): unknown[] {
  const v = staged.shift();
  if (!v) throw new Error('Test bug: no staged result available');
  return v;
}

function makeSelectChain() {
  const chain: Record<string, unknown> = {};
  chain.leftJoin = vi.fn(() => chain);
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.then = (resolve: (v: unknown) => unknown) => resolve(nextStaged());
  return chain;
}

const hindiAnalysis = vi.fn<() => { stale: boolean; language: string }[]>(() => []);
const liveForms = vi.fn();
const selectFn = vi.fn(() => makeSelectChain());
vi.mock('./context-choices.js', () => ({ loadContextChoices: async () => new Map(), canVerifyContextChoice: async () => false, contextVersion: () => 'version' }));

vi.mock('../db/index.js', () => ({
  db: {
    execute: liveForms,
    select: (fields?: Record<string, unknown>) => fields && 'stutters' in fields
      ? { from: () => ({ innerJoin: () => ({ leftJoin: () => ({ where: hindiAnalysis }) }) }) }
      : selectFn(),
  },
  schema: {
    texts: { id: 'texts.id', language: 'texts.language' },
    textChapters: { id: 'text_chapters.id', textId: 'text_chapters.text_id' },
    hindiChapterAnalyses: {
      chapterId: 'hindi_chapter_analyses.chapter_id',
      stats: 'hindi_chapter_analyses.stats',
    },
    textTokens: {
      id: 'text_tokens.id',
      chapterId: 'text_tokens.chapter_id',
      idx: 'text_tokens.idx',
      lemmaId: 'text_tokens.lemma_id',
    },
    userKnownLemmas: {
      userId: 'user_known_lemmas.user_id',
      lemmaId: 'user_known_lemmas.lemma_id',
      status: 'user_known_lemmas.status',
    },
    tokenCorrections: {
      userId: 'token_corrections.user_id',
      tokenId: 'token_corrections.token_id',
    },
    dictionaryEntries: { lemmaId: 'dictionary_entries.lemma_id' },
    lemmas: {
      id: 'lemmas.id',
      glossDefault: 'lemmas.gloss_default',
    },
    translations: {
      targetType: 'translations.target_type',
      targetId: 'translations.target_id',
      source: 'translations.source',
      submittedBy: 'translations.submitted_by',
      body: 'translations.body',
      createdAt: 'translations.created_at',
    },
  },
}));

const { loadChapterTokens, loadKnownStatusMap, listKnownLemmas } =
  await import('./tokens.js');

beforeEach(() => {
  staged.length = 0;
  selectFn.mockClear();
});

afterEach(() => {
  vi.clearAllMocks();
});

function tokenRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tok-1',
    chapterId: 'chap-1',
    idx: 0,
    surface: 'पाठ',
    lemmaId: 'lem-1',
    lemmaCandidates: [],
    features: {},
    isAmbiguous: false,
    isOov: false,
    isWord: true,
    sentenceIdx: 0,
    romanization: null,
    numberForms: null,
    ...overrides,
  };
}

describe('loadChapterTokens', () => {
  it('returns null when no tokens have been written for the chapter yet', async () => {
    stage([]);
    const result = await loadChapterTokens('chap-1', 'user-1');
    expect(result).toBeNull();
  });

  it('resolves a saved Hindi form for previously unmatched occurrences', async () => {
    const unseen = { surface: 'खोजियों', lemmaId: null, isOov: true };
    stage([tokenRow({ ...unseen, id: 'first' }), tokenRow({ ...unseen, id: 'second', idx: 2 })]);
    hindiAnalysis.mockReturnValueOnce([{ stale: true, language: 'hi' }]);
    liveForms.mockResolvedValueOnce([{ surface: unseen.surface, id: 'new-lemma' }]);
    stage([]);
    stage([{ lemmaId: 'new-lemma', status: 'known' }]);
    stage([{ id: 'new-lemma', language: 'hi', headword: 'खोजी', pos: 'NOUN', glossDefault: 'seeker' }]);
    stage([]);
    const tokens = await loadChapterTokens('chap-1', 'user-1');
    expect(tokens?.map((t) => t.id)).toEqual(['first', 'second']);
    for (const t of tokens!) {
      expect(t).toMatchObject({ lemmaId: 'new-lemma', headword: 'खोजी', glossDefault: 'seeker',
        isOov: false, hasDefinition: true, status: 'known', canVerifyContext: false });
    }
  });

  it('maps stored number_forms onto the reader numberForms payload', async () => {
    stage([
      tokenRow({
        id: 'num-1',
        surface: '123',
        lemmaId: null,
        numberForms: {
          value: '123',
          digits_latin: '123',
          digits_deva: '१२३',
          digits_orya: '୧୨୩',
          hi: { spelled: 'एक सौ तेईस', romanized: 'ek sau teīs' },
          mr: { spelled: 'एकशे तेवीस', romanized: 'ēkaśē tēvīsa' },
          odia: { spelled: 'ଏକ ଶହ ତେଇଶ', romanized: 'ēka śaha tēiśa' },
          eu: { spelled: 'ehun eta hogeita hiru', romanized: '' },
        },
      }),
    ]);
    const result = await loadChapterTokens('chap-1', null);
    expect(result![0]).toMatchObject({
      id: 'num-1',
      numberForms: {
        value: '123',
        digitsLatin: '123',
        digitsDeva: '१२३',
        digitsOrya: '୧୨୩',
        hi: { spelled: 'एक सौ तेईस', romanized: 'ek sau teīs' },
      },
    });
  });

  it('returns tokens with status=unknown when the viewer has no known-lemma rows', async () => {
    stage([tokenRow({ id: 't1', idx: 0 }), tokenRow({ id: 't2', idx: 1 })]);
    stage([]); // token_corrections, none
    stage([]); // user_known_lemmas → empty
    stage([]); // lemmas (gloss lookup) → empty
    stage([]); // personal translations → empty
    const result = await loadChapterTokens('chap-1', 'user-1');
    expect(result).not.toBeNull();
    expect(result!.every((t) => t.status === 'unknown')).toBe(true);
  });

  it('joins user_known_lemmas to colour matching lemmas', async () => {
    stage([
      tokenRow({ id: 't1', idx: 0, lemmaId: 'lem-known' }),
      tokenRow({ id: 't2', idx: 1, lemmaId: 'lem-learning' }),
      tokenRow({ id: 't3', idx: 2, lemmaId: 'lem-other' }),
    ]);
    stage([]); // token_corrections, none
    stage([
      { userId: 'user-1', lemmaId: 'lem-known', status: 'known' },
      { userId: 'user-1', lemmaId: 'lem-learning', status: 'learning' },
    ]);
    stage([]); // lemmas (gloss lookup) — none on file for these lemmas
    stage([]); // personal translations
    const result = await loadChapterTokens('chap-1', 'user-1');
    expect(result).toEqual([
      expect.objectContaining({ id: 't1', status: 'known' }),
      expect.objectContaining({ id: 't2', status: 'learning' }),
      expect.objectContaining({ id: 't3', status: 'unknown' }),
    ]);
  });

  it('attaches glossDefault from the lemmas table for the hover tooltip', async () => {
    stage([
      tokenRow({ id: 't1', idx: 0, lemmaId: 'lem-a' }),
      tokenRow({ id: 't2', idx: 1, lemmaId: 'lem-b' }),
      tokenRow({ id: 't3', idx: 2, lemmaId: null, isWord: false, surface: ' ' }),
    ]);
    stage([]); // token_corrections
    stage([]); // user_known_lemmas
    stage([
      { id: 'lem-a', language: 'hi', headword: 'सुबह', glossDefault: 'morning' },
      { id: 'lem-b', language: 'hi', headword: 'rare', glossDefault: null },
    ]);
    stage([]); // personal translations
    stage([]); // sibling fallback — no rows
    const result = await loadChapterTokens('chap-1', 'user-1');
    expect(result![0]).toMatchObject({ id: 't1', glossDefault: 'morning' });
    // Lemma row exists but the gloss column is null AND no sibling has
    // a gloss — should pass through as null.
    expect(result![1]).toMatchObject({ id: 't2', glossDefault: null });
    // Whitespace token has no lemma id; glossDefault defaults to null.
    expect(result![2]).toMatchObject({ id: 't3', glossDefault: null });
  });

  it('sets hasDefinition from the effective gloss for the admin overlay', async () => {
    stage([
      tokenRow({ id: 't1', idx: 0, lemmaId: 'lem-a' }),
      tokenRow({ id: 't2', idx: 1, lemmaId: 'lem-b' }),
      // OOV word: no lemma id at all → no definition.
      tokenRow({ id: 't3', idx: 2, lemmaId: null, isOov: true }),
    ]);
    stage([]); // token_corrections
    stage([]); // user_known_lemmas
    stage([
      { id: 'lem-a', language: 'hi', headword: 'पानी', glossDefault: 'water' },
      { id: 'lem-b', language: 'hi', headword: 'rare', glossDefault: null },
    ]);
    stage([]); // personal translations
    stage([]); // sibling fallback — no rows for lem-b
    const result = await loadChapterTokens('chap-1', 'user-1');
    // Lemma with a gloss → defined.
    expect(result![0]).toMatchObject({ id: 't1', hasDefinition: true });
    // Lemma exists but gloss is null and no sibling → undefined.
    expect(result![1]).toMatchObject({ id: 't2', hasDefinition: false });
    // OOV word (no lemma) → undefined.
    expect(result![2]).toMatchObject({ id: 't3', hasDefinition: false });
  });

  it('does not borrow another Hindi POS entry’s definition', async () => {
    stage([tokenRow({ id: 't1', idx: 0, lemmaId: 'lem-propn' })]);
    stage([]); // token_corrections
    stage([]); // user_known_lemmas
    stage([
      { id: 'lem-propn', language: 'hi', headword: 'पार्क', glossDefault: null },
    ]);
    stage([]); // personal translations
    const result = await loadChapterTokens('chap-1', 'user-1');
    // HindiDB's lexical identities remain separate even when spelling matches.
    expect(result![0]).toMatchObject({
      id: 't1',
      glossDefault: null,
      hasDefinition: false,
    });
  });

  it('falls back to a sibling lemma\'s gloss when the linked lemma has none', async () => {
    // Common case: NLP tagged "पार्क" as PROPN with no gloss; the
    // dictionary entry is under "पार्क/NOUN" with the actual gloss.
    stage([tokenRow({ id: 't1', idx: 0, lemmaId: 'lem-propn' })]);
    stage([]); // token_corrections
    stage([]); // user_known_lemmas
    stage([
      { id: 'lem-propn', language: 'mr', headword: 'पार्क', glossDefault: null },
    ]);
    stage([]); // personal translations
    stage([
      { language: 'mr', headword: 'पार्क', glossDefault: 'park' },
    ]);
    const result = await loadChapterTokens('chap-1', 'user-1');
    expect(result![0]).toMatchObject({ id: 't1', glossDefault: 'park' });
  });

  it('skips the sibling fallback query entirely when every lemma has its own gloss', async () => {
    stage([tokenRow({ id: 't1', idx: 0, lemmaId: 'lem-a' })]);
    stage([]); // token_corrections
    stage([]); // user_known_lemmas
    stage([{ id: 'lem-a', language: 'hi', headword: 'पानी', glossDefault: 'water' }]);
    stage([]); // personal translations
    // No further stage — fallback query must not fire.
    await loadChapterTokens('chap-1', 'user-1');
    // 1 (tokens) + 1 (token_corrections) + 1 (user_known_lemmas) +
    // 1 (gloss lookup) + 1 (personal translations) = 5, no sibling
    // fallback.
    expect(selectFn).toHaveBeenCalledTimes(5);
  });

  it('populates token.candidates with metadata pulled from the lemmas table', async () => {
    stage([
      tokenRow({
        id: 't1',
        idx: 0,
        lemmaId: 'lem-primary',
        isAmbiguous: true,
        lemmaCandidates: [
          { lemmaId: 'lem-primary', features: { Case: 'Nom' }, score: 0.6 },
          { lemmaId: 'lem-alt', features: { Case: 'Acc' }, score: 0.3 },
          // Candidate with no resolved lemma — must be filtered out.
          { lemmaId: null, features: {}, score: 0.1 },
        ],
      }),
    ]);
    stage([]); // token_corrections
    stage([]); // user_known_lemmas
    stage([
      {
        id: 'lem-primary',
        language: 'hi',
        headword: 'कोट',
        pos: 'NOUN',
        glossDefault: 'fort',
      },
      {
        id: 'lem-alt',
        language: 'hi',
        headword: 'कोट',
        pos: 'NOUN',
        englishLoan: true,
        glossDefault: 'coat',
      },
    ]);
    stage([]); // personal translations
    const result = await loadChapterTokens('chap-1', 'user-1');
    expect(result![0]).toMatchObject({
      id: 't1',
      isAmbiguous: true,
      glossDefault: 'fort',
    });
    expect(result![0]!.englishLoan).toBeFalsy();
    // The primary's lemma is excluded from the candidate list (the
    // popup never offers the user their already-active pick), the
    // null-lemmaId candidate is dropped, and what remains carries
    // headword + POS + gloss for the popup.
    expect(result![0]!.candidates).toEqual([
      {
        lemmaId: 'lem-alt',
        headword: 'कोट',
        pos: 'NOUN',
        englishLoan: true,
        glossDefault: 'coat',
        personalGloss: null,
        status: 'unknown',
        score: 0.3,
        features: { Case: 'Acc' },
      },
    ]);
  });

  it('applies a pick_candidate correction at read time, swapping the active lemma', async () => {
    stage([
      tokenRow({
        id: 't1',
        idx: 0,
        lemmaId: 'lem-original',
        isAmbiguous: true,
        lemmaCandidates: [
          { lemmaId: 'lem-original', features: {}, score: 0.6 },
          { lemmaId: 'lem-corrected', features: {}, score: 0.3 },
        ],
      }),
    ]);
    stage([
      {
        userId: 'user-1',
        tokenId: 't1',
        type: 'pick_candidate',
        chosenLemmaId: 'lem-corrected',
      },
    ]);
    stage([]); // user_known_lemmas
    stage([
      {
        id: 'lem-original',
        language: 'hi',
        headword: 'मूल',
        pos: 'NOUN',
        glossDefault: 'original',
      },
      {
        id: 'lem-corrected',
        language: 'hi',
        headword: 'सही',
        pos: 'VERB',
        glossDefault: 'corrected',
      },
    ]);
    stage([]); // personal translations
    const result = await loadChapterTokens('chap-1', 'user-1');
    expect(result![0]).toMatchObject({
      id: 't1',
      lemmaId: 'lem-corrected',
      glossDefault: 'corrected',
    });
    // The previous primary now appears in the candidate list so the
    // user can flip back without leaving the popup.
    const cands = result![0]!.candidates.map((c) => c.lemmaId);
    expect(cands).toContain('lem-original');
    expect(cands).not.toContain('lem-corrected');
  });

  it('mark_proper_noun clears the lemma + sets status=ignored', async () => {
    stage([
      tokenRow({ id: 't1', idx: 0, lemmaId: 'lem-x', isOov: false }),
    ]);
    stage([
      {
        userId: 'user-1',
        tokenId: 't1',
        type: 'mark_proper_noun',
        chosenLemmaId: null,
      },
    ]);
    stage([]); // user_known_lemmas
    stage([
      {
        id: 'lem-x',
        language: 'hi',
        headword: 'X',
        pos: 'NOUN',
        // Non-null gloss so the sibling-fallback SELECT doesn't fire.
        glossDefault: 'placeholder',
      },
    ]);
    stage([]); // personal translations
    const result = await loadChapterTokens('chap-1', 'user-1');
    expect(result![0]).toMatchObject({
      id: 't1',
      lemmaId: null,
      status: 'ignored',
      isWord: false,
      isOov: false,
    });
  });

  it("attaches the viewer's own translation as personalGloss for the hover tooltip", async () => {
    stage([
      tokenRow({ id: 't1', idx: 0, lemmaId: 'lem-a' }),
      tokenRow({ id: 't2', idx: 1, lemmaId: 'lem-b' }),
    ]);
    stage([]); // token_corrections
    stage([]); // user_known_lemmas
    stage([
      { id: 'lem-a', language: 'hi', headword: 'पानी', glossDefault: 'water' },
      { id: 'lem-b', language: 'hi', headword: 'सुबह', glossDefault: 'morning' },
    ]);
    // The viewer has translated lem-a but not lem-b. Two rows for
    // lem-a — the loader should pick the OLDER one to stay in sync
    // with the popup's oldest-first personal ordering.
    stage([
      {
        targetId: 'lem-a',
        body: 'newer mine',
        createdAt: new Date('2026-04-30T12:00:00Z'),
      },
      {
        targetId: 'lem-a',
        body: 'older mine',
        createdAt: new Date('2026-04-01T12:00:00Z'),
      },
    ]);
    const result = await loadChapterTokens('chap-1', 'user-1');
    expect(result![0]).toMatchObject({
      id: 't1',
      glossDefault: 'water',
      personalGloss: 'older mine',
    });
    expect(result![1]).toMatchObject({
      id: 't2',
      glossDefault: 'morning',
      personalGloss: null,
    });
  });

  it('skips the personal-translations SELECT for anonymous viewers', async () => {
    stage([tokenRow({ id: 't1', idx: 0, lemmaId: 'lem-a' })]);
    stage([
      { id: 'lem-a', language: 'hi', headword: 'पानी', glossDefault: 'water' },
    ]);
    const result = await loadChapterTokens('chap-1', null);
    expect(result![0]).toMatchObject({
      id: 't1',
      personalGloss: null,
    });
    // tokens (1) + lemmas (1) = 2. Personal-translations SELECT does
    // not fire when there's no viewer.
    expect(selectFn).toHaveBeenCalledTimes(2);
  });

  it('handles anonymous viewers (no user_known_lemmas SELECT, every status=unknown)', async () => {
    stage([tokenRow({ id: 't1', idx: 0 })]);
    stage([]); // lemmas (gloss lookup) — only this second SELECT runs
    const result = await loadChapterTokens('chap-1', null);
    expect(result).not.toBeNull();
    expect(result![0]!.status).toBe('unknown');
    // Two SELECTs total — the user_known_lemmas query was skipped, but
    // the lemmas-for-gloss query still runs.
    expect(selectFn).toHaveBeenCalledTimes(2);
  });
});

describe('loadKnownStatusMap', () => {
  it('returns an empty map for anonymous callers', async () => {
    const map = await loadKnownStatusMap(null, ['l1']);
    expect(map.size).toBe(0);
    expect(selectFn).not.toHaveBeenCalled();
  });

  it('returns an empty map when no lemma ids are requested', async () => {
    const map = await loadKnownStatusMap('user-1', []);
    expect(map.size).toBe(0);
    expect(selectFn).not.toHaveBeenCalled();
  });

  it('requests the specified lemma IDs for the signed-in user', async () => {
    stage([
      { userId: 'user-1', lemmaId: 'l1', status: 'known' },
      { userId: 'user-1', lemmaId: 'l3', status: 'ignored' },
    ]);
    const map = await loadKnownStatusMap('user-1', ['l1', 'l3']);
    expect(map.get('l1')).toBe('known');
    expect(map.get('l3')).toBe('ignored');
    const query = selectFn.mock.results.at(-1)!.value;
    const dialect = new PgDialect();
    const params = ['from', 'where'].flatMap(method => {
      const clause = query[method] as ReturnType<typeof vi.fn>;
      return dialect.sqlToQuery(clause.mock.calls[0]![0]).params;
    });
    expect(params).toEqual(expect.arrayContaining(['user-1', 'l1', 'l3']));
  });
});

describe('listKnownLemmas', () => {
  it('returns every known-lemma row for the user when no status filter is passed', async () => {
    stage([
      { userId: 'user-1', lemmaId: 'l1', status: 'known' },
      { userId: 'user-1', lemmaId: 'l2', status: 'learning' },
    ]);
    const rows = await listKnownLemmas('user-1');
    expect(rows).toHaveLength(2);
  });
});
