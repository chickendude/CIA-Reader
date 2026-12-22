import { error } from '@sveltejs/kit';
import { and, between, eq, inArray, sql } from 'drizzle-orm';
import type { ReviewLanguage } from '$lib/dictionary/context-review';
import type { MergeSelection, MergeToken, WordMerge } from '$lib/dictionary/word-merge';
import { db, schema, type DB } from '../db/index.js';
import type { User } from '../db/schema.js';
import { nlpClient, type DictionaryAnalysis } from '../nlp-client.js';
import { editableChapter } from './dictionary-chapter.js';
import { addHindiMergeOptions, matchHindiSelections } from './hindi-merges.js';
import { chapterStutters, detectStutters } from './hindi-stutters.js';
import { addRussianMergeOptions, matchRussianSelections } from './russian-merges.js';
import type { RenderedToken } from './tokens.js';
import {
  fragmentReading,
  mergeOriginals,
  originalForMerge,
  projectWordMerges,
  sameMerge,
  storedWordMerges,
  wordMergeStats,
} from './word-merge-projection.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Check both new selections and saved merges against the current dictionary.
export async function matchWordMerges(
  connection: Pick<DB, 'execute'>,
  language: ReviewLanguage,
  tokens: MergeToken[],
  selections: MergeSelection[],
  lock = false,
): Promise<WordMerge[]> {
  switch (language) {
    case 'hi':
      return matchHindiSelections(connection, tokens, selections, lock);
    case 'ru':
      return matchRussianSelections(connection, tokens, selections);
  }
}

// The reader has grouped tokens. Review loads only the visible rows, so it
// needs the full chapter to look up adjacent source words.
export type MergeSource = { view: 'reader'; saved: WordMerge[] } | { view: 'review'; words: MergeToken[] };

export async function addMergeOptions(
  connection: Pick<DB, 'execute'>,
  language: ReviewLanguage,
  tokens: RenderedToken[],
  source: MergeSource,
) {
  switch (language) {
    case 'hi':
      return addHindiMergeOptions(connection, tokens, source);
    case 'ru':
      return addRussianMergeOptions(tokens, source);
  }
}

export function reviewHeading(language: ReviewLanguage, surface: string, merge?: WordMerge) {
  return language === 'hi' ? merge?.joined ?? surface : surface;
}

async function mergeChapter(tx: Tx, chapterId: string, actor: Pick<User, 'id' | 'role'>) {
  const { chapter, hash, analysis, language } = await editableChapter(tx, chapterId, actor);
  if (!analysis) error(409, 'Process the chapter before merging its words.');
  if (language === 'ru') {
    const [state] = await tx.select().from(schema.hindiDictionaryState)
      .where(eq(schema.hindiDictionaryState.language, language)).for('share');
    if (state?.revision !== analysis.revision)
      error(409, 'Reprocess this book before changing its words.');
  }
  const tokens = await tx
    .select({
      idx: schema.textTokens.idx,
      surface: schema.textTokens.surface,
      isWord: schema.textTokens.isWord,
      isOov: schema.textTokens.isOov,
      isAmbiguous: schema.textTokens.isAmbiguous,
      lemmaId: schema.textTokens.lemmaId,
      lemmaCandidates: schema.textTokens.lemmaCandidates,
      features: schema.textTokens.features,
    })
    .from(schema.textTokens)
    .where(eq(schema.textTokens.chapterId, chapterId))
    .orderBy(schema.textTokens.idx);
  if (tokens.map((t) => t.surface).join('') !== chapter.body)
    error(409, 'The chapter text changed.');
  return { chapter, hash, analysis, tokens, language };
}

function chapterOccurrences(tx: Tx, chapterId: string) {
  return tx
    .select({
      start_idx: schema.hindiOccurrences.startIdx,
      end_idx: schema.hindiOccurrences.endIdx,
      source_start: schema.hindiOccurrences.sourceStart,
      source_end: schema.hindiOccurrences.sourceEnd,
      lemma_id: schema.hindiOccurrences.lemmaId,
      rules: schema.hindiOccurrences.rules,
    })
    .from(schema.hindiOccurrences)
    .where(eq(schema.hindiOccurrences.chapterId, chapterId));
}

async function replaceMergeOccurrences(
  tx: Tx,
  chapterId: string,
  merge: MergeSelection,
  occurrences: DictionaryAnalysis['occurrences'],
) {
  await tx
    .delete(schema.hindiOccurrences)
    .where(
      and(
        eq(schema.hindiOccurrences.chapterId, chapterId),
        between(schema.hindiOccurrences.startIdx, merge.first, merge.last),
      ),
    );
  if (occurrences.length)
    await tx.insert(schema.hindiOccurrences).values(
      occurrences.map((o) => ({
        chapterId,
        startIdx: o.start_idx,
        endIdx: o.end_idx,
        sourceStart: o.source_start,
        sourceEnd: o.source_end,
        lemmaId: o.lemma_id,
        rules: o.rules,
      })),
    );
}

async function writeMergeStats(tx: Tx, chapterId: string, stats: DictionaryAnalysis['stats']) {
  await tx
    .update(schema.hindiChapterAnalyses)
    .set({ stats, sourceWords: stats.source_words, unresolvedWords: stats.unresolved_occurrences })
    .where(eq(schema.hindiChapterAnalyses.chapterId, chapterId));
  await tx
    .update(schema.textChapters)
    .set({ tokenCount: stats.source_words })
    .where(eq(schema.textChapters.id, chapterId));
}

export async function confirmWordMerge(
  chapterId: string,
  selection: MergeSelection,
  actor: Pick<User, 'id' | 'role'>,
) {
  await db.transaction(async (tx) => {
    const { hash, analysis, tokens, language } = await mergeChapter(tx, chapterId, actor);
    const saved = storedWordMerges(analysis.stats);
    if (saved.some((m) => sameMerge(m, selection))) return;
    const options = await matchWordMerges(tx, language, tokens, [selection], true);
    const match = options.find((m) => sameMerge(m, selection));
    if (!match || saved.some((m) => m.first <= match.last && match.first <= m.last))
      error(409, 'This dictionary match changed. Reopen the chapter.');
    const occurrences = await chapterOccurrences(tx, chapterId);
    const projected = projectWordMerges(
      tokens.map((t) => ({
        idx: t.idx,
        surface: t.surface,
        is_word: t.isWord,
        is_oov: t.isOov,
        original: t,
      })),
      occurrences,
      {
        ...analysis.stats,
        source_words: analysis.sourceWords,
        unresolved_occurrences: analysis.unresolvedWords,
      },
      [match],
      (t) => t.original,
    );
    const merged = projected.occurrences.find((o) => o.start_idx === match.first)!;
    await replaceMergeOccurrences(tx, chapterId, match, [merged]);
    await tx.execute(sql`UPDATE text_tokens SET is_word=(idx=${match.first}),is_oov=false,is_ambiguous=false,
      lemma_id=CASE WHEN idx=${match.first} THEN ${match.lemmaId}::uuid END,
      lemma_candidates=CASE WHEN idx=${match.first}
        THEN ${JSON.stringify([{ lemmaId: match.lemmaId, features: {}, score: 1 }])}::jsonb ELSE '[]'::jsonb END,
      features='{}' WHERE chapter_id=${chapterId} AND idx BETWEEN ${match.first} AND ${match.last}`);
    await writeMergeStats(tx, chapterId, { ...projected.stats, stutter_text_hash: hash });
  });
}

export async function undoWordMerge(
  chapterId: string,
  selection: MergeSelection,
  actor: Pick<User, 'id' | 'role'>,
) {
  type Parse = Awaited<ReturnType<typeof nlpClient.process>>;
  const restore = (fresh?: { body: string; parse: Parse }) =>
    db.transaction(async (tx) => {
      const { chapter, hash, analysis, tokens, language } = await mergeChapter(tx, chapterId, actor);
      const saved = storedWordMerges(analysis.stats);
      const merge = saved.find((m) => sameMerge(m, selection));
      if (!merge) {
        if (saved.some((m) => m.first <= selection.last && selection.first <= m.last))
          error(409, 'This merge changed. Reopen the word.');
        return;
      }
      if (analysis.stats.stutter_text_hash !== hash) error(409, 'The chapter text changed.');
      const originals = { ...mergeOriginals(analysis.stats) };
      let original = originals[merge.first];
      if (fresh) {
        const { parse } = fresh;
        const [dict] = await tx.select().from(schema.hindiDictionaryState).where(eq(schema.hindiDictionaryState.language, language)).for('share');
        if (
          fresh.body !== chapter.body ||
          !parse.hindi_analysis ||
          parse.hindi_analysis.revision !== dict?.revision ||
          tokens.length !== parse.tokens.length ||
          tokens.some(
            (t, i) => t.idx !== parse.tokens[i]?.idx || t.surface !== parse.tokens[i]?.surface,
          )
        )
          error(409, 'The chapter or dictionary changed. Reopen the word and try again.');
        const stutters = language === 'hi' ? detectStutters(
          parse.tokens,
          parse.hindi_analysis.occurrences,
          chapterStutters(analysis.stats),
        ) : [];
        original = originalForMerge(
          merge,
          parse.tokens.map(fragmentReading),
          parse.hindi_analysis.occurrences,
          stutters.map((s) => (s.status === 'auto' ? { ...s, status: 'separate' } : s)),
        );
      } else if (original) {
        const ids = new Set([
          ...original.occurrences.map((o) => o.lemma_id),
          ...original.tokens.flatMap((t) =>
            [t.lemmaId, ...t.lemmaCandidates.map((c) => c.lemmaId)].filter(
              (id): id is string => !!id,
            ),
          ),
        ]);
        if (ids.size) {
          const current = await tx
            .select({ id: schema.lemmas.id })
            .from(schema.lemmas)
            .where(inArray(schema.lemmas.id, [...ids]))
            .for('share');
          if (current.length !== ids.size) original = undefined;
        }
      }
      // Older merges have no saved fragment readings. Parse outside the chapter lock.
      if (!original) return { body: chapter.body, language };
      const restored = new Map(original.tokens.map((t) => [t.idx, t]));
      if (
        restored.size !== merge.last - merge.first + 1 ||
        original.tokens.map((t) => t.surface).join('') !== merge.surface ||
        original.tokens.some((t) => tokens[t.idx]?.surface !== t.surface)
      )
        error(409, 'The source words changed. Reopen the chapter.');
      for (const t of original.tokens) {
        await tx
          .update(schema.textTokens)
          .set({
            isWord: t.isWord,
            isOov: t.isOov,
            isAmbiguous: t.isAmbiguous,
            lemmaId: t.lemmaId,
            features: t.features,
            lemmaCandidates: t.lemmaCandidates,
          })
          .where(and(eq(schema.textTokens.chapterId, chapterId), eq(schema.textTokens.idx, t.idx)));
      }
      await replaceMergeOccurrences(tx, chapterId, merge, original.occurrences);
      delete originals[merge.first];
      const words = tokens.map((t) => {
        const reading = restored.get(t.idx) ?? t;
        return { idx: t.idx, surface: t.surface, is_word: reading.isWord, is_oov: reading.isOov };
      });
      const stats = wordMergeStats(
        words,
        await chapterOccurrences(tx, chapterId),
        {
          ...analysis.stats,
          syllable_merge_originals: originals,
          stutters: [...chapterStutters(analysis.stats), ...original.stutters],
        },
        saved.filter((m) => m !== merge),
      );
      await writeMergeStats(tx, chapterId, stats);
    });
  const source = await restore();
  if (source) {
    const parse = await nlpClient.process(source.language, source.body);
    await restore({ body: source.body, parse });
  }
}
