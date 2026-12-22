import { sql, type SQL } from 'drizzle-orm';
import { hindiConjunctiveSpans, hindiSyllableRuns, matchHindiConjunctives, matchHindiMerges } from '$lib/dictionary/hindi-syllables';
import type { MergeToken } from '$lib/dictionary/word-merge';
import type { DB } from '../db/index';

type Connection = Pick<DB, 'execute'>;

export function hindiMergeEntries(connection: Connection, condition: SQL, lock = false) {
  return connection.execute<{ id: string; headword: string; pos: string }>(sql`
    SELECT l.id, l.headword, l.pos FROM lemmas l JOIN dictionary_entries e ON e.lemma_id=l.id
    WHERE l.language='hi' AND (${condition})
    AND NOT coalesce(e.entry->'excluded_forms','[]') ? l.headword
    ORDER BY l.headword, l.pos, l.id ${lock ? sql`FOR SHARE` : sql``}`);
}

export async function findHindiConjunctives(connection: Connection, tokens: MergeToken[], lock = false) {
  const spans = hindiConjunctiveSpans(tokens);
  if (!spans.length) return [];
  const spellings = [...new Set(spans.map(s => s.joined))];
  const forms = await connection.execute<{ id: string; headword: string; pos: string; surface: string }>(sql`
    SELECT l.id, l.headword, l.pos, f.surface
    FROM (
      SELECT lemma_id, surface FROM lemma_forms WHERE surface=ANY(${sql.param(spellings)}::text[]) AND quarantined_at IS NULL
      UNION SELECT lemma_id, surface FROM dictionary_pattern_forms WHERE surface=ANY(${sql.param(spellings)}::text[])
    ) f JOIN lemmas l ON l.id=f.lemma_id JOIN dictionary_entries e ON e.lemma_id=l.id
    WHERE l.language='hi' AND l.pos='VERB' AND NOT coalesce(e.entry->'excluded_forms','[]') ? f.surface
    ORDER BY l.headword, l.id ${lock ? sql`FOR SHARE OF l,e` : sql``}`);
  return matchHindiConjunctives(spans, forms);
}

export async function findHindiMerges(connection: Connection, tokens: MergeToken[]) {
  const conjunctives = await findHindiConjunctives(connection, tokens);
  const runs = hindiSyllableRuns(tokens);
  if (!runs.length) return conjunctives;
  const prefixes = [...new Set(runs.map((run) => run.prefix))];
  const entries = await hindiMergeEntries(
    connection,
    sql.join(
      prefixes.map((prefix) => sql`l.headword LIKE ${prefix + '%'}`),
      sql` OR `,
    ),
  );
  return [...matchHindiMerges(runs, entries), ...conjunctives];
}
