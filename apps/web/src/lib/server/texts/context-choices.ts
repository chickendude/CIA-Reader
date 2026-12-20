import { supportsContextReview } from '$lib/dictionary/context-review';
import { createHash } from 'node:crypto';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { canReadText } from '../auth/can-read.js';
import { isModerator } from '../dictionary/permissions.js';
import type { User } from '../db/schema.js';

export type ContextChoice = {
  selectedLemmaIds: string[];
  selectedOrigins: Record<string, 'ai' | 'human'>;
  origin: 'ai' | 'human';
  status: string;
};

export function contextVersion(candidates: string[], choice?: ContextChoice): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        candidates: [...candidates].sort(),
        selected: [...(choice?.selectedLemmaIds ?? [])].sort(),
        origins: Object.entries(choice?.selectedOrigins ?? {}).sort(),
        status: choice?.status ?? 'unconfirmed',
      }),
    )
    .digest('hex');
}

export async function canVerifyContextChoice(
  chapterId: string,
  userId: string | null,
): Promise<boolean> {
  if (!userId) return false;
  const [row] = await db.execute<{
    owner_id: string | null;
    visibility: string;
    role: User['role'];
  }>(sql`SELECT t.owner_id,t.visibility,u.role FROM text_chapters c
    JOIN texts t ON t.id=c.text_id JOIN users u ON u.id=${userId} WHERE c.id=${chapterId} AND t.language IN ('hi','ru')`);
  return Boolean(
    row &&
    (row.visibility === 'official'
      ? isModerator(row)
      : row.owner_id === userId),
  );
}

export class ContextChoiceError extends Error {
  constructor(
    message: string,
    public status: 400 | 403 | 404 | 409,
  ) {
    super(message);
  }
}

export async function saveContextChoice(
  tokenId: string,
  selected: string[],
  expectedVersion: string,
  actor: Pick<User, 'id' | 'role'>,
  ai?: { model: string; reason: string; outcome: 'selected' | 'uncertain' | 'none_fit' },
  sourceEnd?: number,
) {
  return db.transaction(async (tx) => {
    const [token] = await tx
      .select()
      .from(schema.textTokens)
      .where(eq(schema.textTokens.id, tokenId))
      .limit(1)
      .for('update');
    if (!token) throw new ContextChoiceError('Word not found', 404);
    const [row] = await tx
      .select({ chapter: schema.textChapters, text: schema.texts })
      .from(schema.textChapters)
      .innerJoin(schema.texts, eq(schema.texts.id, schema.textChapters.textId))
      .where(eq(schema.textChapters.id, token.chapterId))
      .limit(1);
    if (!row || !supportsContextReview(row.text.language) || !(await canReadText(actor, row.text)))
      throw new ContextChoiceError('Word not found', 404);
    if (
      row.text.visibility === 'official' ? !isModerator(actor) : row.text.ownerId !== actor.id
    )
      throw new ContextChoiceError(
        'Only the owner or Official library staff can verify this occurrence',
        403,
      );
    if (ai && !isModerator(actor)) throw new ContextChoiceError('Staff access required', 403);
    const [analysis] =
      await tx.execute(sql`SELECT a.revision=d.revision AS current FROM hindi_chapter_analyses a
      JOIN hindi_dictionary_state d ON d.language=${row.text.language} WHERE a.chapter_id=${token.chapterId} FOR SHARE OF d`);
    if (!analysis?.current)
      throw new ContextChoiceError('Reprocess this chapter before verifying its entries', 409);
    const [offset] = await tx.execute(sql`SELECT COALESCE(sum(char_length(surface)),0)::int AS start
      FROM text_tokens WHERE chapter_id=${token.chapterId} AND idx<${token.idx}`);
    const start = Number(offset?.start ?? 0);
    const choices = await loadContextChoices(token.chapterId, [start], tx);
    const candidateIds = token.lemmaCandidates.flatMap((c) => (c.lemmaId ? [c.lemmaId] : []));
    if (contextVersion(candidateIds, choices.get(start)) !== expectedVersion)
      throw new ContextChoiceError('This selection changed. Reopen the word before saving.', 409);
    const existing = await tx
      .select()
      .from(schema.hindiContextChoices)
      .where(
        and(
          eq(schema.hindiContextChoices.chapterId, token.chapterId),
          eq(schema.hindiContextChoices.sourceStart, start),
        ),
      );
    if (ai && existing.some((c) => c.origin === 'human' && c.status === 'confirmed'))
      throw new ContextChoiceError('A human has already confirmed this occurrence', 409);
    const occurrences = await tx
      .select()
      .from(schema.hindiOccurrences)
      .where(
        and(
          eq(schema.hindiOccurrences.chapterId, token.chapterId),
          eq(schema.hindiOccurrences.sourceStart, start),
        ),
      );
    // A review row addresses just one span. Leave overlapping readings and their history alone.
    const target = sourceEnd === undefined ? occurrences : occurrences.filter(o => o.sourceEnd === sourceEnd);
    if (sourceEnd !== undefined && !target.length)
      throw new ContextChoiceError('This occurrence changed. Refresh Book review.', 409);
    const supported = new Set(target.map(o => o.lemmaId));
    const ids = [...new Set(selected)];
    if (ids.some((id) => !supported.has(id)))
      throw new ContextChoiceError('Choose a supported dictionary entry', 400);
    if (ai && ids.length !== (ai.outcome === 'selected' ? 1 : 0))
      throw new ContextChoiceError('An AI suggestion requires exactly one entry. Abstentions require none.', 400);
    const spans = new Map<number, string[]>();
    for (const o of target)
      spans.set(o.sourceEnd, [...(spans.get(o.sourceEnd) ?? []), o.lemmaId]);
    if (sourceEnd === undefined) {
      for (const old of existing) if (!spans.has(old.sourceEnd)) spans.set(old.sourceEnd, []);
    }
    const hash = createHash('md5').update(row.chapter.body).digest('hex');
    for (const [end, candidates] of spans) {
      const chosen = ids.filter((id) => candidates.includes(id));
      const previous = existing.filter((c) => c.sourceEnd === end);
      const rows = previous.length
        ? previous
        : [
            {
              sourceOccurrenceId: `parhiba:${start}:${end}`,
              metadata: {} as Record<string, unknown>,
              selectedLemmaIds: [],
              status: 'unconfirmed',
            },
          ];
      for (const old of rows) {
        const reviews = Array.isArray(old.metadata.context_reviews)
          ? old.metadata.context_reviews
          : [];
        const metadata = {
          ...old.metadata,
          chapter_hash: hash,
          context_reviews: [
            ...reviews,
            {
              actor_id: actor.id,
              at: new Date().toISOString(),
              selected_lemma_ids: chosen,
              previous_selected_lemma_ids: old.selectedLemmaIds,
              previous_status: old.status,
              origin: ai ? 'ai' : 'human',
              ...(ai ?? {}),
            },
          ],
        };
        const values = {
          chapterId: token.chapterId,
          sourceOccurrenceId: old.sourceOccurrenceId,
          sourceStart: start,
          sourceEnd: end,
          selectedLemmaIds: chosen,
          candidateLemmaIds: candidates,
          origin: ai ? 'ai' : 'human',
          status: chosen.length
            ? ai
              ? 'ai_suggested'
              : 'confirmed'
            : ai?.outcome === 'selected'
              ? 'unconfirmed'
              : (ai?.outcome ?? 'unconfirmed'),
          metadata,
        };
        await tx
          .insert(schema.hindiContextChoices)
          .values(values)
          .onConflictDoUpdate({
            target: [
              schema.hindiContextChoices.chapterId,
              schema.hindiContextChoices.sourceOccurrenceId,
            ],
            set: values,
          });
      }
    }
    if (!ai)
      await tx
        .delete(schema.tokenCorrections)
        .where(
          and(
            eq(schema.tokenCorrections.userId, actor.id),
            eq(schema.tokenCorrections.tokenId, tokenId),
          ),
        );
    return { chapterId: token.chapterId, textId: row.text.id };
  });
}

// Both the reader and the review list evaluate saved choices against the entries
// at the same span. A null status drops an old ambiguity without confirming a choice.
export function currentChoiceStatus(supported: SQL, chapterHash: SQL) {
  return sql`CASE
    WHEN (c.metadata->>'chapter_hash') IS DISTINCT FROM ${chapterHash} THEN 'needs_review'
    WHEN c.selected_lemma_ids='[]' AND jsonb_array_length(${supported})=1
      AND c.candidate_lemma_ids @> ${supported}
      AND ((c.status='uncertain' AND jsonb_array_length(c.candidate_lemma_ids)>1)
        OR (c.status='needs_review' AND c.metadata->>'outcome'='uncertain'
          AND c.metadata->'candidate_snapshot'->1 IS NOT NULL
          AND c.metadata->>'surface'=c.metadata->>'current_surface'
          AND c.metadata->>'sentence_text'=c.metadata->>'current_sentence'))
      THEN NULL
    WHEN NOT (c.candidate_lemma_ids @> ${supported} AND ${supported} @> c.candidate_lemma_ids)
      OR (c.status IN ('ai_suggested','confirmed') AND
        (c.selected_lemma_ids='[]' OR NOT ${supported} @> c.selected_lemma_ids))
      THEN 'needs_review'
    ELSE c.status END`;
}

/** Current source offsets keep imported decisions independent of token row IDs. */
export async function loadContextChoices(
  chapterId: string,
  sourceStarts?: number[],
  connection: Pick<typeof db, 'execute'> = db,
): Promise<Map<number, ContextChoice>> {
  if (sourceStarts?.length === 0) return new Map();
  const rows = await connection.execute(sql`
    WITH spans AS (
      SELECT c.source_start,c.source_end,c.selected_lemma_ids,c.candidate_lemma_ids,c.origin,c.status,c.metadata,
        coalesce(jsonb_agg(DISTINCT o.lemma_id) FILTER (WHERE o.lemma_id IS NOT NULL),'[]') AS supported
      FROM hindi_context_choices c
      LEFT JOIN hindi_occurrences o ON o.chapter_id=c.chapter_id
        AND o.source_start=c.source_start AND o.source_end=c.source_end
      WHERE c.chapter_id=${chapterId}
        ${sourceStarts ? sql`AND ${inArray(sql`c.source_start`, sourceStarts)}` : sql``}
      GROUP BY c.chapter_id,c.source_occurrence_id
    )
    SELECT c.source_start,c.selected_lemma_ids,c.origin,
      ${currentChoiceStatus(sql`c.supported`, sql`(SELECT md5(body) FROM text_chapters WHERE id=${chapterId})`)} AS status
    FROM spans c
    ORDER BY c.source_start,c.source_end
  `);
  const out = new Map<number, ContextChoice>();
  for (const row of rows) {
    if (row.status == null) continue;
    const status = String(row.status);
    const valid = status === 'confirmed' || status === 'ai_suggested';
    const start = Number(row.source_start);
    const previous = out.get(start);
    // At overlapping spans retain every selected entry, including compounds.
    const ids = valid ? row.selected_lemma_ids as string[] : [];
    out.set(start, {
      selectedLemmaIds: [...new Set([...(previous?.selectedLemmaIds ?? []), ...ids])],
      selectedOrigins: {
        ...previous?.selectedOrigins,
        ...Object.fromEntries(ids.map((id) => [id, row.origin === 'human' ? 'human' : 'ai'])),
      },
      origin: previous?.origin === 'human' || row.origin === 'human' ? 'human' : 'ai',
      status: previous?.selectedLemmaIds.length ? previous.status : status,
    });
  }
  return out;
}
