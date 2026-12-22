import type { ReviewLanguage } from '$lib/dictionary/context-review';
import { error } from '@sveltejs/kit';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { User } from '../db/schema.js';
import type { DictionaryAnalysis, NlpToken, OcrBBox } from '../nlp-client.js';
import { editableChapter, lockChapter } from './dictionary-chapter.js';
import { applyHindiStutters } from './hindi-stutters.js';
import {
  coveredStutters,
  fragmentReading,
  projectWordMerges,
  sameMerge,
  storedWordMerges,
} from './word-merge-projection.js';
import { matchWordMerges } from './word-merges.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type StoredToken = NlpToken & { bbox?: OcrBBox | null };

export async function persistDictionaryTokens(
  chapterId: string,
  tokens: StoredToken[],
  analysis: DictionaryAnalysis,
  language: ReviewLanguage = 'hi',
) {
  return db.transaction(async (tx) => {
    const { chapter, hash, spans, analysis: previous } = await lockChapter(tx, chapterId);
    const [state] = await tx.select({ revision: schema.hindiDictionaryState.revision })
      .from(schema.hindiDictionaryState).where(eq(schema.hindiDictionaryState.language, language)).for('share');
    if (!state || state.revision !== analysis.revision)
      throw new Error('The dictionary changed during processing. Reprocess this text.');
    if (language !== 'hi' || /[-‐‑]/u.test(chapter.body) || storedWordMerges(previous?.stats).length) {
      if (tokens.map((t) => t.surface).join('') !== chapter.body)
        error(409, 'The chapter changed during processing.');
      const reviewed =
        previous?.stats.stutter_text_hash === hash
          ? [...spans, ...coveredStutters(previous.stats)]
          : spans;
      const result = language === 'hi'
        ? applyHindiStutters(tokens, analysis, reviewed, hash)
        : { tokens, analysis };
      const saved =
        previous?.stats.stutter_text_hash === hash ? storedWordMerges(previous.stats) : [];
      if (!saved.length) return writeDictionaryTokens(tx, chapterId, result.tokens, result.analysis);
      const words = result.tokens.map(t => ({ idx: t.idx, surface: t.surface, isWord: t.is_word }));
      const options = await matchWordMerges(tx, language, words, saved);
      const valid = options.filter((m) => saved.some((s) => sameMerge(s, m)));
      const projected = projectWordMerges(
        result.tokens,
        result.analysis.occurrences,
        result.analysis.stats,
        valid,
        fragmentReading,
      );
      return writeDictionaryTokens(tx, chapterId, projected.tokens, {
        ...result.analysis,
        stats: { ...projected.stats, stutter_text_hash: hash },
        occurrences: projected.occurrences,
      });
    }
    return writeDictionaryTokens(tx, chapterId, tokens, analysis);
  });
}

export async function setDictionarySplit(
  chapterId: string,
  first: number,
  last: number,
  surface: string,
  separated: boolean,
  actor: Pick<User, 'id' | 'role'>,
) {
  await db.transaction(async tx => {
    const { chapter } = await editableChapter(tx, chapterId, actor);
    const [match] = await tx.select({ start: schema.hindiOccurrences.sourceStart, end: schema.hindiOccurrences.sourceEnd })
      .from(schema.hindiOccurrences).where(and(eq(schema.hindiOccurrences.chapterId, chapterId),
        eq(schema.hindiOccurrences.startIdx, first), eq(schema.hindiOccurrences.endIdx, last + 1))).limit(1);
    if (!match || last <= first || [...chapter.body].slice(match.start, match.end).join('') !== surface)
      error(409, 'This phrase changed. Reopen it before saving.');
    const remaining = chapter.dictionarySplits.filter(s => s.start !== match.start || s.end !== match.end);
    if (separated) remaining.push({ ...match, surface });
    await tx.update(schema.textChapters).set({ dictionarySplits: remaining }).where(eq(schema.textChapters.id, chapterId));
  });
}

async function writeDictionaryTokens(
  tx: Tx,
  chapterId: string,
  tokens: StoredToken[],
  analysis: DictionaryAnalysis,
) {
  const existing = await tx
    .select({
      id: schema.textTokens.id,
      idx: schema.textTokens.idx,
      surface: schema.textTokens.surface,
    })
    .from(schema.textTokens)
    .where(eq(schema.textTokens.chapterId, chapterId))
    .orderBy(schema.textTokens.idx);
  let oldOffset = 0,
    newOffset = 0;
  const starts = tokens.map((token) => {
    const start = newOffset;
    newOffset += token.surface.length;
    return start;
  });
  const stale = existing.filter((token) => {
    const start = oldOffset;
    oldOffset += token.surface.length;
    return starts[token.idx] !== start || tokens[token.idx]?.surface !== token.surface;
  });
  for (let i = 0; i < stale.length; i += 1000)
    await tx.delete(schema.textTokens).where(
      inArray(
        schema.textTokens.id,
        stale.slice(i, i + 1000).map((t) => t.id),
      ),
    );
  await tx
    .delete(schema.phraseChapterSpans)
    .where(eq(schema.phraseChapterSpans.chapterId, chapterId));

  // Send one record set per chapter. Matching tokens keep their IDs and reader annotations.
  const rows = tokens.map((token) => {
    const reading = fragmentReading(token);
    return {
      idx: token.idx, surface: token.surface, lemma_id: reading.lemmaId,
      lemma_candidates: reading.lemmaCandidates, features: reading.features,
      is_ambiguous: reading.isAmbiguous, is_oov: reading.isOov, is_word: reading.isWord,
      sentence_idx: token.sentence_idx ?? 0, romanization: token.romanization,
      number_forms: token.number_forms ?? null, bbox: token.bbox ?? null,
    };
  });
  await tx.execute(sql`
    MERGE INTO text_tokens t
    USING jsonb_populate_recordset(NULL::text_tokens, ${JSON.stringify(rows)}::jsonb) n
    ON t.chapter_id = ${chapterId} AND t.idx = n.idx
    WHEN MATCHED AND (t.lemma_id, t.lemma_candidates, t.features, t.is_ambiguous, t.is_oov,
      t.is_word, t.sentence_idx, t.romanization, t.number_forms, t.bbox) IS DISTINCT FROM
      (n.lemma_id, n.lemma_candidates, n.features, n.is_ambiguous, n.is_oov,
      n.is_word, n.sentence_idx, n.romanization, n.number_forms, n.bbox)
    THEN UPDATE SET lemma_id=n.lemma_id, lemma_candidates=n.lemma_candidates, features=n.features,
      is_ambiguous=n.is_ambiguous, is_oov=n.is_oov, is_word=n.is_word, sentence_idx=n.sentence_idx,
      romanization=n.romanization, number_forms=n.number_forms, bbox=n.bbox
    WHEN NOT MATCHED THEN INSERT (chapter_id, idx, surface, lemma_id, lemma_candidates, features,
      is_ambiguous, is_oov, is_word, sentence_idx, romanization, number_forms, bbox)
    VALUES (${chapterId}, n.idx, n.surface, n.lemma_id, n.lemma_candidates, n.features,
      n.is_ambiguous, n.is_oov, n.is_word, n.sentence_idx, n.romanization, n.number_forms, n.bbox)
  `);
  // Matches can disappear after dictionary edits, including when a chapter becomes empty.
  await tx.execute(sql`
    WITH incoming AS MATERIALIZED (
      SELECT * FROM jsonb_populate_recordset(NULL::hindi_occurrences,
        ${JSON.stringify(analysis.occurrences)}::jsonb)
    ), removed AS (
      DELETE FROM hindi_occurrences o WHERE o.chapter_id=${chapterId}
        AND NOT EXISTS (SELECT FROM incoming n WHERE
          (n.start_idx,n.end_idx,n.lemma_id)=(o.start_idx,o.end_idx,o.lemma_id))
    )
    INSERT INTO hindi_occurrences AS o (chapter_id,start_idx,end_idx,lemma_id,source_start,source_end,rules)
      SELECT ${chapterId},start_idx,end_idx,lemma_id,source_start,source_end,rules FROM incoming
    ON CONFLICT (chapter_id,start_idx,end_idx,lemma_id) DO UPDATE SET
      source_start=excluded.source_start, source_end=excluded.source_end, rules=excluded.rules
      WHERE (o.source_start,o.source_end,o.rules) IS DISTINCT FROM
        (excluded.source_start,excluded.source_end,excluded.rules)
  `);
  const record = {
    chapterId,
    revision: analysis.revision,
    parserVersion: analysis.parser_version,
    sourceWords: analysis.stats.source_words,
    unresolvedWords: analysis.stats.unresolved_occurrences,
    stats: { ...analysis.stats, constructions: analysis.constructions ?? [] },
  };
  await tx
    .insert(schema.hindiChapterAnalyses)
    .values(record)
    .onConflictDoUpdate({
      target: schema.hindiChapterAnalyses.chapterId,
      set: record,
      setWhere: sql`(hindi_chapter_analyses.revision, hindi_chapter_analyses.parser_version,
        hindi_chapter_analyses.source_words, hindi_chapter_analyses.unresolved_words, hindi_chapter_analyses.stats)
        IS DISTINCT FROM (excluded.revision, excluded.parser_version, excluded.source_words,
        excluded.unresolved_words, excluded.stats)`,
    });
  await tx
    .update(schema.textChapters)
    .set({ tokenCount: analysis.stats.source_words })
    .where(eq(schema.textChapters.id, chapterId));
  return tokens.length;
}
