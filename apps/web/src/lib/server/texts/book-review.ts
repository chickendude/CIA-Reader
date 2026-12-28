import { isLibraryStaff } from '../../roles.js';
import { createHash } from 'node:crypto';
import { reviewReadings } from './review-phrases';
import { analysisStale } from './analysis-stale';
import { supportsContextReview, type ReviewLanguage } from '$lib/dictionary/context-review';
import { lemmaGrammar } from '$lib/dictionary/grammar';
import type { ReviewFilter, ReviewStatus } from '$lib/dictionary/review-status';
import { wordContext } from '$lib/dictionary/word-context';
import { addMergeOptions, reviewHeading } from './word-merges.js';
import { reviewSelection, reviewSeries } from './review-series.js';
import { bookAttention } from './review-index.js';
import type { LanguageCode } from '@ciareader/shared-types';
import type { MediaType } from '$lib/library/media';
import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { User } from '../db/schema.js';
import { canReadText } from '../auth/can-read.js';
import { isModerator } from '../dictionary/permissions.js';
import { ContextChoiceError, currentChoiceStatus, saveContextChoice } from './context-choices.js';
import { loadChapterTokens, type RenderedToken } from './tokens.js';
import { contextPassage, suggestContext } from '../context-ai.js';

type Actor = Pick<User, 'id' | 'role'>;
export async function reviewBooks(actor: Actor, language: LanguageCode = 'hi') {
  if (!isLibraryStaff(actor.role)) throw new ContextChoiceError('Staff access required', 403);
  return db
    .select({
      id: schema.texts.id,
      title: schema.texts.title,
      mediaType: schema.texts.mediaType,
      sourceType: schema.texts.sourceType,
      visibility: schema.texts.visibility,
      canReprocess: sql<boolean>`${actor.role === 'admin'}::boolean OR ${schema.texts.ownerId} = ${actor.id}`,
    })
    .from(schema.texts)
    .where(
      sql`${schema.texts.language}=${language} AND (${schema.texts.ownerId}=${actor.id} OR ${schema.texts.visibility}='official')`,
    )
    .orderBy(schema.texts.title);
}

// Review stores occurrences against individual texts. Only expand chapters visible
// to this reviewer, in the same order as the book's table of contents.
export async function reviewChapterBooks(actor: Actor, language: LanguageCode, collectionId?: string) {
  if (!isLibraryStaff(actor.role)) throw new ContextChoiceError('Staff access required', 403);
  return db.execute<{ id: string; title: string; mediaType: MediaType; textIds: string[] }>(sql`
    SELECT c.id, c.title, c.media_type AS "mediaType",
      jsonb_agg(t.id ORDER BY i.position, t.id) AS "textIds"
    FROM collections c
    JOIN collection_items i ON i.collection_id=c.id
    JOIN texts t ON t.id=i.text_id AND t.language=c.language
    WHERE c.kind='chapter_book' AND c.language=${language}
      AND (c.visibility='official' OR c.owner_id=${actor.id})
      AND (t.visibility='official' OR (c.visibility <> 'official' AND t.owner_id=${actor.id}))
      ${collectionId ? sql`AND c.id=${collectionId}` : sql``}
    GROUP BY c.id ORDER BY c.id
  `);
}

export async function reviewSources(actor: Actor, language: LanguageCode) {
  const [texts, groups, collections] = await Promise.all([
    reviewBooks(actor, language), reviewSeries(actor, language), reviewChapterBooks(actor, language),
  ]);
  const chapters = new Map(collections.flatMap(c => c.textIds.map(id => [id, c] as const)));
  const byText = new Map(groups.flatMap(group =>
    group.parts.flatMap(part => part.textIds.map(id => [id, { part, mediaType: group.mediaType }] as const))));
  const books = texts.map(book => {
    const member = byText.get(book.id);
    const part = member?.part;
    const parent = chapters.get(book.id);
    const label = parent ? (part?.label ?? parent.title) + ' / ' + book.title : part?.label ?? book.title;
    return { ...book, label, collectionId: parent?.id, mediaType: parent?.mediaType ?? member?.mediaType ?? book.mediaType };
  });
  const byId = new Map(books.map(book => [book.id, book]));
  const partLabels = new Map(groups.flatMap(group => group.parts.map(part => [part.id, part.label] as const)));
  const titles = [
    ...books.filter(book => !book.collectionId).map(({ id, label, mediaType }) => ({ id, label, mediaType, chapters: [] })),
    ...collections.map(({ id, title, mediaType, textIds }) => ({
      id, label: partLabels.get(id) ?? title, mediaType,
      chapters: textIds.flatMap(textId => {
        const chapter = byId.get(textId);
        return chapter ? [{ id: textId, label: chapter.title, mediaType }] : [];
      }),
    })),
  ];
  const order = new Intl.Collator(language, { numeric: true });
  titles.sort((a, b) => order.compare(a.label, b.label));
  return { books, groups, titles };
}

async function reviewBook(textId: string, actor: Actor, language?: ReviewLanguage) {
  if (!isModerator(actor)) throw new ContextChoiceError('Staff access required', 403);
  const [text] = await db
    .select()
    .from(schema.texts)
    .where(and(eq(schema.texts.id, textId), language && eq(schema.texts.language, language)))
    .limit(1);
  if (!text || !supportsContextReview(text.language) || !(await canReadText(actor, text)))
    throw new ContextChoiceError('Book not found', 404);
  return text;
}

type AiCheck = { id: string; version: string };

// Splitting a phrase can change the target without changing the candidates
// stored on its first word. Bind the queued check to the displayed span.
function aiVersion(token: RenderedToken, end: number, ids: string[]) {
  if (token.features.Compound !== 'Yes' && !token.candidates.some(c => c.features.Compound === 'Yes'))
    return token.contextVersion!;
  return createHash('sha256').update(JSON.stringify([token.contextVersion, end, [...ids].sort()])).digest('hex');
}

function aiCheck(token: RenderedToken, status: ReviewStatus, ids: string[], end: number): AiCheck | undefined {
  if (status !== 'unconfirmed' && status !== 'needs_review') return;
  if (!token.canVerifyContext || !token.contextVersion || !token.lemmaId || token.ignoredHere || ids.length < 2) return;
  const available = [token, ...token.candidates];
  if (available.some(c => c.selectedBy === 'human')) return;
  if (ids.length !== available.length && !available.some(c => c.features.Compound === 'Yes')) return;
  if (ids.every(id => available.some(c => c.lemmaId === id && !c.selectedBy)))
    return { id: token.id, version: aiVersion(token, end, ids) };
}

// Take a snapshot before any checks change the filtered list or its pagination.
export async function reviewAiQueue(textId: string, actor: Actor, query: string, filter: ReviewFilter) {
  const text = await reviewBook(textId, actor);
  const { rows } = await bookAttention(textId, actor.id, query, 'ai', filter);
  if (!rows.length) return [];
  const current = await db.execute<{ id: string }>(sql`
    SELECT ch.id FROM text_chapters ch JOIN hindi_chapter_analyses a ON a.chapter_id=ch.id
    JOIN hindi_dictionary_state d ON d.language=${text.language} AND d.revision=a.revision WHERE ch.text_id=${textId}`);
  const currentChapters = new Set(current.map(ch => ch.id));
  const byChapter = Map.groupBy(rows.filter(row => currentChapters.has(row.chapter_id)), row => row.chapter_id);
  const checks = new Map<string, AiCheck>();
  for (const [chapterId, chapterRows] of byChapter) {
    // Limit the token IDs in each database query for books with many unresolved entries.
    for (let i = 0; i < chapterRows.length; i += 250) {
      const batch = chapterRows.slice(i, i + 250);
      const starts = new Map(batch.map(row => [row.id, row.start]));
      const tokens = await loadChapterTokens(chapterId, actor.id, undefined, false, starts);
      const byId = new Map(tokens?.map(token => [token.id, token]));
      for (const row of batch) {
        const token = byId.get(row.id);
        const check = token && aiCheck(token, row.status, row.ids ?? [], row.stop);
        if (check) checks.set(row.id, check);
      }
    }
  }
  // Follow review order even when the same chapter has several different statuses.
  return [...new Set(rows.map(row => row.id))].flatMap(id => checks.get(id) ?? []);
}

export async function reviewCatalog(
  actor: Actor, language: ReviewLanguage, anchor: string | null, grouped: boolean,
  offset: number, query: string, filter: ReviewFilter, episodeId: string | null = null,
) {
  const { books, groups, titles } = await reviewSources(actor, language);
  // Use the originating title as the URL anchor so switching back restores it.
  // Membership always comes from the current staff member's visible catalog.
  const textId = anchor ?? (grouped ? groups[0]?.textIds[0] : titles[0]?.id);
  const title = titles.find(item => item.id === textId && item.chapters.length);
  const seriesAnchor = title?.chapters[0]?.id ?? textId;
  const series = groups.map(group => ({
    id: seriesAnchor && group.textIds.includes(seriesAnchor) ? seriesAnchor : group.textIds[0]!,
    title: group.title, mediaType: group.mediaType, official: group.official, count: group.parts.length,
  }));
  const catalog = { books, titles, series, grouped };
  if (!textId) return { ...catalog, selection: null, result: null };
  if (!grouped && !title) {
    const result = await reviewPage(textId, actor, offset, query, filter, language);
    return { ...catalog, selection: null, result };
  }
  const selection = title && !grouped
    ? { title: title.label, textIds: title.chapters.map(c => c.id), episodeId: null, parts: [], reprocess: null }
    : reviewSelection(groups, textId, episodeId);
  if (!selection) throw new ContextChoiceError('Series or episode not found', 404);
  const result = await renderReview({ id: textId, title: selection.title }, selection.textIds, actor, offset, query, filter, language);
  return { ...catalog, selection, result };
}

export async function reviewPage(
  textId: string,
  actor: Actor,
  offset = 0,
  query = '',
  filter: ReviewFilter = 'attention',
  language: ReviewLanguage = 'hi',
) {
  const text = await reviewBook(textId, actor, language);
  return renderReview(text, [textId], actor, offset, query, filter, language);
}

async function renderReview(
  text: { id: string; title: string }, textIds: string[], actor: Actor,
  offset: number, query: string, filter: ReviewFilter, language: ReviewLanguage,
) {
  const [state] = await db.execute<{ stale: boolean }>(sql`
    SELECT ${analysisStale(sql`SELECT unnest(${sql.param(textIds)}::uuid[])`)} AS stale`);
  const { rows, counts, total, hasNext, offset: pageOffset, hasAiAlternatives } =
    await bookAttention(textIds, actor.id, query, offset, filter);
  const chapters = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const starts = chapters.get(row.chapter_id) ?? new Map<string, number>();
    starts.set(row.id, row.start);
    chapters.set(row.chapter_id, starts);
  }

  const details = new Map(await Promise.all([...chapters].map(async ([chapterId, starts]) => {
    const [rendered, words] = await Promise.all([
      loadChapterTokens(chapterId, actor.id, undefined, false, starts),
      db.select({ idx: schema.textTokens.idx, surface: schema.textTokens.surface, isWord: schema.textTokens.isWord })
        .from(schema.textTokens).where(eq(schema.textTokens.chapterId, chapterId)).orderBy(schema.textTokens.idx),
    ]);
    if (rendered?.some(t => t.canVerifyContext)) {
      await addMergeOptions(db, language, rendered, { view: 'review', words });
    }
    return [chapterId, { tokens: new Map(rendered?.map(token => [token.id, token])), words }] as const;
  })));

  // Decisions for an individual word and a phrase can start at the same letter.
  // Look up the explanation for the exact occurrence shown on this page.
  const reasons = rows.length ? await db.execute<{ id: string; stop: number; reason: string }>(sql`
    SELECT DISTINCT ON (r.id,r.stop) r.id,r.stop,coalesce(history.reason,nullif(c.metadata->>'reason','')) AS reason
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      r(id uuid, chapter_id uuid, start int, stop int, ids jsonb, status text)
    JOIN hindi_context_choices c ON c.chapter_id=r.chapter_id AND c.source_start=r.start AND c.source_end=r.stop
    JOIN text_chapters ch ON ch.id=r.chapter_id
    LEFT JOIN LATERAL (
      SELECT nullif(review->>'reason','') AS reason
      FROM jsonb_array_elements(c.metadata->'context_reviews') WITH ORDINALITY item(review,ord)
      WHERE nullif(review->>'reason','') IS NOT NULL ORDER BY ord DESC LIMIT 1
    ) history ON true
    WHERE ${currentChoiceStatus(sql`coalesce(r.ids,'[]')`, sql`md5(ch.body)`)}=r.status
    ORDER BY r.id,r.stop,reason NULLS LAST,c.source_occurrence_id`) : [];
  const reasonBySpan = new Map(reasons.map(r => [r.id + ':' + r.stop, r.reason]));
  const occurrences = rows.flatMap(row => {
    const chapter = details.get(row.chapter_id)!;
    const token = chapter.tokens.get(row.id);
    const context = token && wordContext(chapter.words, token.idx);
    if (!token || !context) return [];
    const canMergeNext = !!token.canMergeNext && row.surface === token.surface;
    const heading = reviewHeading(language, row.surface, token.confirmedMerge);
    if (row.surface.startsWith(context.match) && row.surface.length > context.match.length) {
      // A period inside a merged word can end the first fragment's context early.
      context.after = token.confirmedMerge
        ? wordContext(chapter.words, token.confirmedMerge.last)?.after ?? ''
        : context.after.slice(row.surface.length - context.match.length);
      context.match = row.surface;
    }
    return [{ token, context, heading, canMergeNext, textId: row.textId, sourceEnd: row.stop, surface: row.surface, status: row.status, spanEntries: row.ids ?? [],
      reason: reasonBySpan.get(token.id + ':' + row.stop), chapterIdx: row.chapter_idx, key: token.id + ':' + row.stop }];
  });
  const next = new Map<string, AiCheck>();
  for (const row of occurrences) {
    const check = aiCheck(row.token, row.status, row.spanEntries, row.sourceEnd);
    if (check) next.set(check.id, check);
    if (next.size === 5) break;
  }
  return {
    book: { id: text.id, title: text.title }, stale: state?.stale,
    nextAiChecks: [...next.values()], hasAiAlternatives,
    attentionCounts: counts, total, hasNext, offset: pageOffset, occurrences,
  };
}

export async function reviewTokenWithAi(tokenId: string, actor: Actor, expectedVersion?: string) {
  if (!isModerator(actor)) throw new ContextChoiceError('Staff access required', 403);
  const [row] = await db
    .select({ token: schema.textTokens, text: schema.texts })
    .from(schema.textTokens)
    .innerJoin(schema.textChapters, eq(schema.textChapters.id, schema.textTokens.chapterId))
    .innerJoin(schema.texts, eq(schema.texts.id, schema.textChapters.textId))
    .where(eq(schema.textTokens.id, tokenId))
    .limit(1);
  if (!row || !supportsContextReview(row.text.language) || !(await canReadText(actor, row.text)))
    throw new ContextChoiceError('Word not found', 404);
  const language = row.text.language;
  const [analysis] = await db.execute<{
    current: boolean; spans: { last: number; stop: number; ids: string[] }[] | null;
  }>(sql`
    SELECT a.revision=d.revision AS current, (
      SELECT jsonb_agg(span) FROM (
        SELECT end_idx-1 AS last,source_end AS stop,array_agg(lemma_id) AS ids
        FROM hindi_occurrences WHERE chapter_id=a.chapter_id AND start_idx=${row.token.idx}
        GROUP BY end_idx,source_end
      ) span
    ) AS spans FROM hindi_chapter_analyses a
    JOIN hindi_dictionary_state d ON d.language=${language} WHERE a.chapter_id=${row.token.chapterId}`);
  if (!analysis?.current)
    throw new ContextChoiceError('Reprocess this chapter before verifying its entries', 409);
  const tokens = await loadChapterTokens(row.token.chapterId, actor.id) ?? [];
  const original = tokens.find(t => t.id === tokenId);
  const token = reviewReadings(tokens).get(tokenId);
  // A previous queue may still refer to a word now covered by a phrase.
  if (!original || !token || token.ignoredHere) return null;
  if (!token.canVerifyContext || !token.contextVersion || !token.lemmaId)
    throw new ContextChoiceError('Cannot verify this occurrence', 403);
  const group = token.dictionaryGroup;
  const joined = group && !group.separated;
  const surface = joined ? group.surface : token.surface;
  const last = joined ? group.last : token.lastTokenIdx ?? token.idx;
  const span = analysis.spans?.find(s => s.last === last);
  if (!span || (expectedVersion && aiVersion(original, span.stop, span.ids) !== expectedVersion)) return null;
  if (original.selectedBy === 'human' || original.candidates.some(c => c.selectedBy === 'human'))
    throw new ContextChoiceError('A human has already confirmed this occurrence', 409);

  // A split or a correction can leave phrase entries on a standalone word.
  const candidates = [token, ...token.candidates].flatMap(c => {
    if (!c.lemmaId || !span.ids.includes(c.lemmaId)) return [];
    return [{
      id: c.lemmaId,
      lemma: c.headword ?? surface,
      pos: c.pos ?? '',
      definition: c.glossDefault ?? '',
      ...(language === 'ru' && lemmaGrammar(c)),
    }];
  });
  if (candidates.length !== span.ids.length) return null;
  if (candidates.length < 2) {
    if (expectedVersion || joined) return null;
    throw new ContextChoiceError('This occurrence is not ambiguous', 400);
  }
  const context = contextPassage(tokens, token.idx, last);
  const suggestion = await suggestContext(language, { surface, context, candidates });
  await saveContextChoice(
    tokenId,
    suggestion.entryIds,
    token.contextVersion,
    actor,
    suggestion,
    span.stop,
  );
  // The batch reloads the review page once after saving its checks.
  if (expectedVersion) return { reason: suggestion.reason };
  return {
    token: (await loadChapterTokens(original.chapterId, actor.id, row.text.id))?.find((t) => t.id === tokenId),
    reason: suggestion.reason,
  };
}
