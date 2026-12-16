/**
 * The dictionary page and correction editor use the same search. Readers can enter a word in its
 * own script or type a romanized spelling.
 */
import { lemmaGrammar } from '../../dictionary/grammar.js';
import { and, asc, count, eq, getTableColumns, gte, inArray, lte, sql } from 'drizzle-orm';

import { db, schema } from '../db/index.js';
import { dictionarySearch, type SearchPlan } from './search.js';
import { englishLoanColumn } from './english-loan.js';
import { alternativeHeadwordColumns, visibleAlternatives, type StoredHeadwords } from './alternative-headwords.js';
import type { Lemma } from '../db/schema.js';
import {
  latinToNative,
  looksLikeNativeScript,
} from '$lib/components/input/transliterate.js';
import type { LanguageCode } from '@ciareader/shared-types';

/**
 * Default + cap. Browse pages are paginated; the cap keeps a rogue
 * client from asking for the entire language at once (~100k+ rows at
 * maturity).
 */
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;

export type BrowseQuery = {
  matchEntryText?: boolean;
  q?: string | null;
  pos?: readonly string[] | null;
  /** Inclusive lower bound on frequency rank (1 = most frequent). */
  minRank?: number | null;
  /** Inclusive upper bound on frequency rank. */
  maxRank?: number | null;
  /** If true, only return lemmas that already have at least one non-
   * hidden translation from `official_dictionary` or `curator`. */
  hasOfficialTranslation?: boolean | null;
  limit?: number | null;
  offset?: number | null;
};

export type BrowseResult = {
  lemmas: (Lemma & StoredHeadwords & { englishLoan: boolean })[];
  totalCount: number;
  limit: number;
  offset: number;
  /**
   * True when ignoring nukta marks produced the results. The interface uses this to explain why
   * the spelling may differ.
   */
  usedNuktaFallback: boolean;
  /**
   * True when the user submitted a Latin query that we
   * transliterated to the language's native script before searching.
   * The UI surfaces "showing matches for `${effectiveQuery}` (from
   * `${query.q}`)" so the user can see what we actually queried —
   * useful when the ITRANS-style mapping picks an unexpected glyph
   * (e.g. typing `S` instead of `Sh`) and a result list looks off.
   * `effectiveQuery` carries the post-transliteration native string
   * so the UI doesn't need to re-derive it.
   */
  usedRomanizationTransliteration: boolean;
  /**
   * The native-script query the search actually ran against.
   * Equal to the input `q` when no transliteration was needed. Empty
   * string when `q` itself was empty.
   */
  effectiveQuery: string;
};

function clampLimit(raw: number | null | undefined): number {
  if (!raw || raw <= 0) return DEFAULT_PAGE_SIZE;
  if (raw > MAX_PAGE_SIZE) return MAX_PAGE_SIZE;
  return Math.floor(raw);
}

function clampOffset(raw: number | null | undefined): number {
  if (!raw || raw <= 0) return 0;
  return Math.floor(raw);
}

function normalizeQuery(q: string | null | undefined): string | null {
  if (!q) return null;
  const trimmed = q.normalize('NFC').trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * detect a Latin-script query and transliterate to the
 * language's native script using the same ITRANS-flavored mapping
 * the `<ScriptAwareInput>` uses on the client. Pure function — no
 * I/O, no NLP-service round trip — so adding it costs nothing on the
 * happy path where the query is already in the native script.
 *
 * Returns the original query unchanged when (a) the query already
 * contains native-script characters, or (b) the language's script is
 * already Latin (no transliteration target), or (c) the transliterator
 * left the string unchanged (no recognized ITRANS keys hit).
 */
function transliterateLatinQuery(
  q: string,
  language: LanguageCode,
): { value: string; transliterated: boolean } {
  if (looksLikeNativeScript(q, language)) {
    return { value: q, transliterated: false };
  }
  const native = latinToNative(language, q).normalize('NFC');
  if (native === q) {
    // Either the language's script is Latin (function returns input
    // unchanged) or no ITRANS keys matched. Either way the search
    // can run as-is — no point advertising a transliteration that
    // didn't change anything.
    return { value: q, transliterated: false };
  }
  return { value: native, transliterated: true };
}

// Apply the same filters to the first search and any spelling fallback.
function baseConditions(language: LanguageCode, query: BrowseQuery) {
  const conditions = [eq(schema.lemmas.language, language)];
  if (query.pos && query.pos.length > 0) {
    conditions.push(inArray(schema.lemmas.pos, [...query.pos]));
  }
  if (typeof query.minRank === 'number') {
    conditions.push(gte(schema.lemmas.frequencyRank, query.minRank));
  }
  if (typeof query.maxRank === 'number') {
    conditions.push(lte(schema.lemmas.frequencyRank, query.maxRank));
  }
  if (query.hasOfficialTranslation) {
    const t = schema.translations;
    conditions.push(
      sql`EXISTS (
        SELECT 1 FROM ${t}
        WHERE ${eq(t.targetType, 'lemma')}
          AND ${eq(t.targetId, schema.lemmas.id)}
          AND ${eq(t.hidden, false)}
          AND ${inArray(t.source, ['official_dictionary', 'curator'])}
      )`,
    );
  }
  return conditions;
}

async function runSearchTier(
  language: LanguageCode,
  query: BrowseQuery,
  search: SearchPlan | null,
  limit: number,
  offset: number,
) {
  const conditions = baseConditions(language, query);
  if (search) conditions.push(search.matches);
  const where = conditions.length === 1 ? conditions[0] : and(...conditions);

  const rows = await db
    .select({ ...getTableColumns(schema.lemmas), englishLoan: englishLoanColumn, ...alternativeHeadwordColumns })
    .from(schema.lemmas)
    .leftJoin(schema.dictionaryEntries, eq(schema.dictionaryEntries.lemmaId, schema.lemmas.id))
    .where(where)
    .orderBy(
      ...(search?.order ? [search.order] : []),
      // Most-frequent first. NULL ranks fall to the end; Postgres default
      // NULLS LAST for ASC is what we want, but we spell it to avoid
      // surprise if the collation ever changes.
      sql`${schema.lemmas.frequencyRank} ASC NULLS LAST`,
      asc(schema.lemmas.headword),
      asc(schema.lemmas.id),
    )
    .limit(limit)
    .offset(offset);

  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(schema.lemmas)
    .where(where);

  return { rows, totalCount: Number(n) };
}

// Count all matches so the caller can paginate without a second request.
export async function listDictionaryLemmas(
  language: LanguageCode,
  query: BrowseQuery = {},
): Promise<BrowseResult> {
  const limit = clampLimit(query.limit);
  const offset = clampOffset(query.offset);
  const rawQ = normalizeQuery(query.q);

  const { value: q, transliterated } = rawQ
    ? transliterateLatinQuery(rawQ, language)
    : { value: '', transliterated: false };
  const search = rawQ ? dictionarySearch(language, {
    mode: 'browse',
    query: rawQ,
    nativeQuery: q,
    id: schema.lemmas.id,
    headword: schema.lemmas.headword,
    strippedHeadword: schema.lemmas.headwordNuktaStripped,
    gloss: query.matchEntryText ? schema.lemmas.glossDefault : undefined,
  }) : null;
  const strict = await runSearchTier(language, query, search, limit, offset);
  // An empty page past the last match should keep the same search and total.
  const fallback = search?.fallback && strict.totalCount === 0
    ? await runSearchTier(language, query, { ...search, matches: search.fallback }, limit, offset)
    : null;
  const result = fallback ?? strict;

  return {
    lemmas: result.rows,
    totalCount: result.totalCount,
    limit,
    offset,
    usedNuktaFallback: !!fallback?.rows.length,
    usedRomanizationTransliteration: transliterated && (
      !!fallback || !query.matchEntryText || result.rows.some((row) => row.headword.startsWith(q))
    ),
    effectiveQuery: q,
  };
}

/**
 * Public shape for the JSON endpoint / SSR loader. We drop the columns
 * that only matter to internal tooling (`source_id`) and rename
 * `source` to `provenanceSource` to match the reader pop-up badge vocab.
 */
export function publicLemma(row: Lemma & StoredHeadwords & { englishLoan?: boolean }) {
  return {
    id: row.id,
    language: row.language,
    headword: row.headword,
    englishLoan: row.englishLoan,
    alternativeHeadwords: visibleAlternatives(row.headword, row),
    pos: row.pos,
    ...lemmaGrammar(row),
    script: row.script,
    glossDefault: row.glossDefault,
    frequencyRank: row.frequencyRank,
    provenanceSource: row.source,
    sourceAttribution: row.sourceAttribution,
    curatorLocked: row.curatorLocked,
  };
}
