import { error, isHttpError } from '@sveltejs/kit';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { LanguageCode } from '@ciareader/shared-types';
import { db, schema } from '../db/index.js';
import { canEditDictionary } from './permissions';
import { mergeWorkshopWords } from './workshop';

const merges = schema.dictionaryMerges;

export async function queueMerge(
  language: LanguageCode,
  actorId: string,
  { id, target, version }: { id: string; target: string; version: string },
) {
  if (id === target) error(400, 'Choose a different destination');
  const [job] = await db.insert(merges)
    .values({ language, actorId, sourceId: id, targetId: target, version })
    .onConflictDoNothing().returning({ id: merges.id });
  if (!job) error(409, 'This entry is already being merged.');
  return job;
}

export async function mergeStatus(language: LanguageCode, actorId: string, id: string) {
  const [job] = await db.select({ finishedAt: merges.finishedAt, failure: merges.failure })
    .from(merges).where(and(eq(merges.id, id), eq(merges.language, language), eq(merges.actorId, actorId)));
  if (!job) error(404, 'Merge not found');
  return { finished: !!job.finishedAt, failure: job.failure };
}

export async function runNextMerge(): Promise<boolean> {
  return db.transaction(async (tx) => {
    // A restart rolls back the claim, the dictionary writes and their status together.
    const [job] = await tx.select().from(merges).where(isNull(merges.finishedAt))
      .orderBy(merges.requestedAt, merges.id).limit(1).for('update', { skipLocked: true });
    if (!job) return false;
    let failure: string | null = null;
    try {
      await tx.transaction(async (edit) => {
        const [actor] = await edit.select({ id: schema.users.id, role: schema.users.role })
          .from(schema.users).where(eq(schema.users.id, job.actorId));
        if (!(await canEditDictionary(actor, job.language))) error(403, 'Dictionary access changed.');
        await mergeWorkshopWords(job.language, edit, job.sourceId, job.targetId, job.actorId, job.version);
      });
    } catch (cause) {
      if (!isHttpError(cause)) console.error('Dictionary merge failed', job.id, cause);
      failure = isHttpError(cause) ? cause.body.message : 'Merge failed. Reopen the entry and try again.';
    }
    await tx.update(merges).set({ finishedAt: sql`clock_timestamp()`, failure }).where(eq(merges.id, job.id));
    return true;
  });
}

export async function refreshMergeCounts(): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Reuse the normal chapter and book triggers in small transactions.
    // A failed commit also restores the requests for the next worker pass.
    await tx.execute(sql`SET LOCAL parhiba.refresh_counts = 'on'`);
    const rows = await tx.execute(sql`
      WITH batch AS (
        SELECT chapter_id FROM dictionary_frequency_refreshes
        ORDER BY requested_at,chapter_id LIMIT 8 FOR UPDATE SKIP LOCKED
      ), claimed AS (
        DELETE FROM dictionary_frequency_refreshes q USING batch b
        WHERE q.chapter_id=b.chapter_id RETURNING q.chapter_id
      )
      INSERT INTO pending_frequency_chapters SELECT chapter_id FROM claimed ORDER BY chapter_id
      ON CONFLICT DO NOTHING RETURNING chapter_id
    `);
    return rows.length > 0;
  });
}

let running = false;
let requested = false;

export async function processMergeJobs() {
  // A merge can arrive between the last two empty queue checks.
  requested = true;
  if (running) return;
  running = true;
  try {
    do {
      requested = false;
      // Give new edits priority over the next batch of counts.
    } while (await runNextMerge() || await refreshMergeCounts() || requested);
  } catch (cause) {
    console.error('Dictionary queue paused until the next pass', cause);
  } finally {
    running = false;
  }
}
