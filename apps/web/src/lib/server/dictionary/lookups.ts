/**
 * Keep a reader's personal translations together and give curator-reviewed definitions priority
 * over raw dictionary imports.
 */
import { supportsContextReview } from '$lib/dictionary/context-review';
import { lemmaGrammar, type LemmaGrammar } from '../../dictionary/grammar.js';
import { and, eq, ne, sql } from 'drizzle-orm';

import { stripNukta } from '@ciareader/shared-types';

import { db, schema } from '../db/index.js';
import { englishLoanColumn } from './english-loan.js';
import { alternativeHeadwordColumns, visibleAlternatives, type StoredHeadwords } from './alternative-headwords.js';
import type { Lemma, Translation, User } from '../db/schema.js';
import type { TranslationVoteValue } from './votes.js';

/**
 * A personal translation belongs to the current reader, including copies they made of official
 * translations.
 */
export type TranslationProvenance =
  | { kind: 'personal'; attribution: null }
  | { kind: 'curator'; attribution: string | null }
  | { kind: 'imported'; attribution: string | null }
  | { kind: 'community'; attribution: null };

export type PublicTranslation = {
  id: string;
  source: Translation['source'];
  submittedBy: string | null;
  parentTranslationId: string | null;
  body: string;
  targetLanguage: string;
  sourceAttribution: string | null;
  provenance: TranslationProvenance;
  hidden: boolean;
  /** True for the author's own private notes — surfaced so the client can
   *  show the toggle state. Other viewers never receive private rows. */
  isPrivate: boolean;
  voteScore: number;
  viewerVote: TranslationVoteValue | null;
  createdAt: Date;
  updatedAt: Date;
};

export type LemmaTranslationBuckets = {
  lemma: PublicLemma;
  translations: {
    personal: PublicTranslation[];
    official: PublicTranslation[];
    community: PublicTranslation[];
  };
  /**
   * Distinct definition languages (`translations.targetLanguage`) present
   * across the visible buckets, sorted. Drives the reader popup's
   * per-definition-language filter chips: a Basque lemma may carry English
   * + Spanish + monolingual-Basque glosses, and the reader can toggle each.
   * Empty when the lemma has no visible translations.
   */
  definitionLanguages: string[];
};

export type PublicLemma = LemmaGrammar & {
  id: string;
  language: Lemma['language'];
  headword: string;
  englishLoan: boolean;
  alternativeHeadwords: string[];
  pos: string;
  script: string;
  glossDefault: string | null;
  frequencyRank: number | null;
};

function toPublicLemma(row: Pick<Lemma, 'id' | 'language' | 'headword' | 'pos' | 'script' | 'glossDefault' | 'frequencyRank'> & LemmaGrammar & StoredHeadwords & { englishLoan: boolean }): PublicLemma {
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
  };
}

export function deriveProvenance(
  row: Translation,
  viewer: { id: string } | null,
): TranslationProvenance {
  if (viewer && row.source === 'user' && row.submittedBy === viewer.id) {
    return { kind: 'personal', attribution: null };
  }
  if (row.source === 'curator') {
    return { kind: 'curator', attribution: row.sourceAttribution };
  }
  if (row.source === 'official_dictionary') {
    return { kind: 'imported', attribution: row.sourceAttribution };
  }
  return { kind: 'community', attribution: null };
}

function toPublicTranslation(
  row: TranslationWithVotes,
  viewer: { id: string } | null,
): PublicTranslation {
  return {
    id: row.id,
    source: row.source,
    submittedBy: row.submittedBy,
    parentTranslationId: row.parentTranslationId,
    body: row.body,
    targetLanguage: row.targetLanguage,
    sourceAttribution: row.sourceAttribution,
    provenance: deriveProvenance(row, viewer),
    hidden: row.hidden,
    isPrivate: row.isPrivate,
    voteScore: row.voteScore ?? 0,
    viewerVote: row.viewerVote ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

type TranslationWithVotes = Translation & {
  voteScore?: number;
  viewerVote?: TranslationVoteValue | null;
};

/**
 * Bucket + sort translations for a single lemma under the rules
 * described at the top of this file. Exposed separately so the sorter
 * has unit tests that don't need to wire the DB mock.
 */
export function bucketTranslations(
  rows: TranslationWithVotes[],
  viewer: { id: string; role: User['role'] } | null,
): LemmaTranslationBuckets['translations'] {
  const canSeeHidden = viewer?.role === 'curator' || viewer?.role === 'admin';
  const visible = rows.filter((r) => {
    // Moderation: hidden rows are curator/admin-only.
    if (r.hidden && !canSeeHidden) return false;
    // Privacy: a private note is visible only to its author — never to
    // other viewers, and never to curators/admins (it's not moderation).
    if (r.isPrivate && (!viewer || r.submittedBy !== viewer.id)) return false;
    return true;
  });

  const personal: TranslationWithVotes[] = [];
  const official: TranslationWithVotes[] = [];
  const community: TranslationWithVotes[] = [];

  for (const row of visible) {
    if (viewer && row.source === 'user' && row.submittedBy === viewer.id) {
      personal.push(row);
    } else if (row.source === 'official_dictionary' || row.source === 'curator') {
      official.push(row);
    } else {
      community.push(row);
    }
  }

  const byCreatedAtAsc = (a: TranslationWithVotes, b: TranslationWithVotes) =>
    a.createdAt.getTime() - b.createdAt.getTime();
  const byCreatedAtDesc = (a: TranslationWithVotes, b: TranslationWithVotes) =>
    b.createdAt.getTime() - a.createdAt.getTime();

  // a curator-set `displayRank` overrides the bucket's default
  // tiebreaker. NULL ranks sort after any non-NULL rank within the same
  // bucket, then fall through to the bucket-specific secondary sort.
  // The personal bucket doesn't accept curator reordering — it's
  // viewer-private — so it ignores displayRank entirely.
  const byDisplayRankThen =
    (fallback: (a: TranslationWithVotes, b: TranslationWithVotes) => number) =>
    (a: TranslationWithVotes, b: TranslationWithVotes): number => {
      const ar = a.displayRank;
      const br = b.displayRank;
      if (ar !== null && br !== null) {
        if (ar !== br) return ar - br;
        return fallback(a, b);
      }
      if (ar !== null) return -1;
      if (br !== null) return 1;
      return fallback(a, b);
    };

  personal.sort(byCreatedAtAsc);
  official.sort(
    byDisplayRankThen((a, b) => {
      // Curator edits sort ahead of raw imports; within each tier,
      // oldest-first keeps the reader pop-up stable across renders.
      const sourceRank = (s: Translation['source']) => (s === 'curator' ? 0 : 1);
      const diff = sourceRank(a.source) - sourceRank(b.source);
      return diff !== 0 ? diff : byCreatedAtAsc(a, b);
    }),
  );
  community.sort(
    byDisplayRankThen((a, b) => {
      const scoreDiff = (b.voteScore ?? 0) - (a.voteScore ?? 0);
      return scoreDiff !== 0 ? scoreDiff : byCreatedAtDesc(a, b);
    }),
  );

  return {
    personal: personal.map((r) => toPublicTranslation(r, viewer)),
    official: official.map((r) => toPublicTranslation(r, viewer)),
    community: community.map((r) => toPublicTranslation(r, viewer)),
  };
}

function unwrapRows<T>(out: unknown): T[] {
  if (Array.isArray(out)) return out as T[];
  if (out && typeof out === 'object' && 'rows' in out) {
    const rows = (out as { rows?: T[] }).rows;
    if (Array.isArray(rows)) return rows;
  }
  return [];
}

async function attachVoteData(
  rows: Translation[],
  viewer: { id: string } | null,
): Promise<TranslationWithVotes[]> {
  const communityIds = rows
    .filter((r) => r.source === 'user')
    .map((r) => r.id);
  if (communityIds.length === 0) return rows;

  const scoreRows = unwrapRows<{
    translation_id: string;
    score: number | string | null;
  }>(
    await db.execute(sql`
      SELECT
        translation_id,
        COALESCE(
          SUM(CASE WHEN value = 'up' THEN 1 WHEN value = 'down' THEN -1 ELSE 0 END),
          0
        )::int AS score
      FROM translation_votes
      WHERE translation_id IN (${sql.join(
        communityIds.map((id) => sql`${id}`),
        sql`, `,
      )})
      GROUP BY translation_id
    `),
  );
  const scores = new Map(
    scoreRows.map((r) => [r.translation_id, Number(r.score ?? 0)]),
  );

  const viewerVotes = new Map<string, TranslationVoteValue>();
  if (viewer) {
    const voteRows = await db
      .select({
        translationId: schema.translationVotes.translationId,
        value: schema.translationVotes.value,
      })
      .from(schema.translationVotes)
      .where(
        and(
          eq(schema.translationVotes.userId, viewer.id),
          sql`${schema.translationVotes.translationId} IN (${sql.join(
            communityIds.map((id) => sql`${id}`),
            sql`, `,
          )})`,
        ),
      );
    for (const row of voteRows) {
      viewerVotes.set(row.translationId, row.value as TranslationVoteValue);
    }
  }

  return rows.map((row) => ({
    ...row,
    voteScore: row.source === 'user' ? (scores.get(row.id) ?? 0) : 0,
    viewerVote: row.source === 'user'
      ? (viewerVotes.get(row.id) ?? null)
      : null,
  }));
}

export class LemmaNotFoundError extends Error {
  constructor(public readonly lemmaId: string) {
    super(`Lemma ${lemmaId} not found`);
    this.name = 'LemmaNotFoundError';
  }
}

export async function getLemmaTranslations(
  lemmaId: string,
  viewer: { id: string; role: User['role'] } | null,
): Promise<LemmaTranslationBuckets> {
  const [lemma] = await db
    .select({
      id: schema.lemmas.id,
      language: schema.lemmas.language,
      headword: schema.lemmas.headword,
      pos: schema.lemmas.pos,
      gender: schema.lemmas.gender,
      animacy: schema.lemmas.animacy,
      aspect: schema.lemmas.aspect,
      motion: schema.lemmas.motion,
      script: schema.lemmas.script,
      glossDefault: schema.lemmas.glossDefault,
      frequencyRank: schema.lemmas.frequencyRank,
      englishLoan: englishLoanColumn,
      ...alternativeHeadwordColumns,
    })
    .from(schema.lemmas)
    .leftJoin(schema.dictionaryEntries, eq(schema.dictionaryEntries.lemmaId, schema.lemmas.id))
    .where(eq(schema.lemmas.id, lemmaId))
    .limit(1);
  if (!lemma) throw new LemmaNotFoundError(lemmaId);

  const primaryRows = await db
    .select()
    .from(schema.translations)
    .where(
      and(
        eq(schema.translations.targetType, 'lemma'),
        eq(schema.translations.targetId, lemmaId),
        // Hidden rows are filtered in memory via `bucketTranslations`
        // so curators still see them. The DB fetch returns everything
        // for this lemma; translations-per-lemma is bounded by
        // the pop-up UX anyway.
      ),
    );

  // For languages that allow fallback, try the exact headword before ignoring nukta marks.
  // A viewer's own definition is stored on the directly-linked lemma, so once
  // they save one the primary is no longer empty. That used to suppress the
  // sibling-lemma dictionary fallback below — making the built-in Wiktionary /
  // community entries the reader had been seeing vanish the moment they added a
  // personal note. A personal note is not a dictionary entry: set it aside,
  // decide the fallback on the remaining (dictionary) rows only, then merge the
  // viewer's notes back in (they live on the primary lemma, never on a sibling).
  // Drop other users' private notes up front — they're never shown to this
  // viewer, and leaving them in would keep the primary set non-empty and
  // wrongly suppress the sibling-dictionary fallback below. The viewer's own
  // private notes stay (they render in the personal bucket).
  const primaryTyped = (primaryRows as Translation[]).filter(
    (r) => !r.isPrivate || r.submittedBy === viewer?.id,
  );
  const personalRows = viewer
    ? primaryTyped.filter((r) => r.source === 'user' && r.submittedBy === viewer.id)
    : [];
  let rows: Translation[] = personalRows.length
    ? primaryTyped.filter((r) => !personalRows.includes(r))
    : primaryTyped;
  if (rows.length === 0 && !supportsContextReview(lemma.language)) {
    const joined = await db
      .select({ translation: schema.translations })
      .from(schema.translations)
      .innerJoin(
        schema.lemmas,
        // join on the polymorphic target_id (with the
        // target_type='lemma' filter) instead of the legacy
        // lemma_id column.
        eq(schema.translations.targetId, schema.lemmas.id),
      )
      .where(
        and(
          eq(schema.translations.targetType, 'lemma'),
          eq(schema.lemmas.language, lemma.language),
          eq(schema.lemmas.headword, lemma.headword),
          ne(schema.lemmas.id, lemmaId),
        ),
      );
    rows = joined.map((r) => r.translation as Translation);
  }
  if (rows.length === 0 && !supportsContextReview(lemma.language)) {
    // Either spelling can be the one with the nukta, so compare the search keys on both sides.
    const stripped = stripNukta(lemma.headword);
    const joinedStripped = await db
      .select({ translation: schema.translations })
      .from(schema.translations)
      .innerJoin(
        schema.lemmas,
        // same target_id-based join as the strict tier
        // above. The stripped tier inherits the type predicate
        // because phrase target rows wouldn't match any
        // `lemmas.id` anyway, but the explicit filter keeps the
        // query plan honest.
        eq(schema.translations.targetId, schema.lemmas.id),
      )
      .where(
        and(
          eq(schema.translations.targetType, 'lemma'),
          eq(schema.lemmas.language, lemma.language),
          eq(schema.lemmas.headwordNuktaStripped, stripped),
          ne(schema.lemmas.id, lemmaId),
        ),
      );
    rows = joinedStripped.map((r) => r.translation as Translation);
  }

  // Re-attach the viewer's own notes from the primary lemma. They were held
  // out of the fallback decision above; bucketTranslations re-sorts each bucket
  // independently, so prepending here doesn't affect display order.
  if (personalRows.length > 0) rows = [...personalRows, ...rows];

  const rowsWithVotes = await attachVoteData(rows, viewer);

  const translations = bucketTranslations(rowsWithVotes, viewer);
  return {
    lemma: toPublicLemma(lemma),
    translations,
    definitionLanguages: distinctDefinitionLanguages(translations),
  };
}

/**
 * Sorted unique `targetLanguage` codes across the three visible buckets.
 * Visibility (hidden-row suppression) is already applied by
 * `bucketTranslations`, so flattening its output is correct here.
 */
export function distinctDefinitionLanguages(
  translations: LemmaTranslationBuckets['translations'],
): string[] {
  const seen = new Set<string>();
  for (const bucket of [
    translations.personal,
    translations.official,
    translations.community,
  ]) {
    for (const t of bucket) seen.add(t.targetLanguage);
  }
  return [...seen].sort();
}
