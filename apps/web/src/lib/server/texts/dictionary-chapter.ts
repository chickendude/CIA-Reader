import { createHash } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { supportsContextReview } from '$lib/dictionary/context-review';
import { canReadText } from '../auth/can-read.js';
import { schema, type DB } from '../db/index.js';
import type { User } from '../db/schema.js';
import { isModerator } from '../dictionary/permissions.js';
import { chapterStutters } from './hindi-stutters.js';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];

export async function lockChapter(tx: Tx, chapterId: string) {
  const [chapter] = await tx
    .select()
    .from(schema.textChapters)
    .where(eq(schema.textChapters.id, chapterId))
    .for('update');
  if (!chapter) error(404, 'Chapter not found');
  const [analysis] = await tx
    .select()
    .from(schema.hindiChapterAnalyses)
    .where(eq(schema.hindiChapterAnalyses.chapterId, chapterId));
  const hash = createHash('sha256').update(chapter.body).digest('hex');
  const spans = analysis?.stats.stutter_text_hash === hash ? chapterStutters(analysis.stats) : [];
  return { chapter, hash, spans, analysis };
}

export async function editableChapter(tx: Tx, chapterId: string, actor: Pick<User, 'id' | 'role'>) {
  const locked = await lockChapter(tx, chapterId);
  const [book] = await tx
    .select()
    .from(schema.texts)
    .where(eq(schema.texts.id, locked.chapter.textId))
    .for('share');
  if (!book || !supportsContextReview(book.language) || !(await canReadText(actor, book)))
    error(404, 'Book not found');
  if (book.visibility === 'official' ? !isModerator(actor) : actor.id !== book.ownerId)
    error(403, 'Only the owner or Official library staff can change this grouping.');
  return { ...locked, language: book.language };
}
