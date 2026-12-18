import { error } from '@sveltejs/kit';
import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { lockChapter } from './dictionary-analysis.js';
import { projectStutters } from './hindi-stutters.js';

export async function reviewHindiStutter(
  actor: string,
  chapterId: string,
  start: number,
  surface: string,
  hash: string,
  confirm: boolean,
) {
  await db.transaction(async (tx) => {
    const locked = await lockChapter(tx, chapterId);
    const [book] = await tx.execute(sql`SELECT id FROM texts WHERE id=${locked.chapter.textId}
      AND language='hi' AND (owner_id=${actor} OR visibility='official') FOR SHARE`);
    if (!book) error(404, 'Book not found');
    const span = locked.spans.find((s) => s.start === start && s.surface === surface);
    if (locked.hash !== hash || span?.status !== 'pending')
      error(409, 'This occurrence changed. Refresh Book review.');
    const analysis = locked.analysis!;
    span.status = confirm ? 'confirmed' : 'separate';
    if (!confirm) {
      await tx
        .update(schema.hindiChapterAnalyses)
        .set({ stats: { ...analysis.stats, stutters: locked.spans } })
        .where(eq(schema.hindiChapterAnalyses.chapterId, chapterId));
      return;
    }
    const tokens = await tx
      .select({
        idx: schema.textTokens.idx,
        surface: schema.textTokens.surface,
        is_word: schema.textTokens.isWord,
        is_oov: schema.textTokens.isOov,
      })
      .from(schema.textTokens)
      .where(eq(schema.textTokens.chapterId, chapterId))
      .orderBy(schema.textTokens.idx);
    if (
      tokens
        .slice(span.first, span.word + 1)
        .map((t) => t.surface)
        .join('') !== span.surface
    )
      error(409, 'The stored words changed. Refresh Book review.');
    const occurrences = await tx
      .select({
        start_idx: schema.hindiOccurrences.startIdx,
        end_idx: schema.hindiOccurrences.endIdx,
        lemma_id: schema.hindiOccurrences.lemmaId,
      })
      .from(schema.hindiOccurrences)
      .where(eq(schema.hindiOccurrences.chapterId, chapterId));
    const { stats } = projectStutters(
      tokens,
      occurrences,
      {
        ...analysis.stats,
        source_words: analysis.sourceWords,
        unresolved_occurrences: analysis.unresolvedWords,
      },
      locked.spans,
      hash,
    );
    await tx.execute(sql`UPDATE text_tokens SET is_word=false, is_oov=false, lemma_id=NULL,
      lemma_candidates='[]', features='{}', is_ambiguous=false
      WHERE chapter_id=${chapterId} AND idx>=${span.first} AND idx<${span.word}`);
    await tx.execute(sql`DELETE FROM hindi_occurrences
      WHERE chapter_id=${chapterId} AND start_idx>=${span.first} AND start_idx<${span.word}`);
    await tx
      .update(schema.hindiChapterAnalyses)
      .set({
        stats,
        sourceWords: stats.source_words,
        unresolvedWords: stats.unresolved_occurrences,
      })
      .where(eq(schema.hindiChapterAnalyses.chapterId, chapterId));
    await tx
      .update(schema.textChapters)
      .set({ tokenCount: stats.source_words })
      .where(eq(schema.textChapters.id, chapterId));
  });
}
