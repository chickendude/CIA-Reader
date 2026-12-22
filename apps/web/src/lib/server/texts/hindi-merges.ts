import { inArray, sql, type SQL } from 'drizzle-orm';
import { hindiConjunctiveSpans, matchHindiConjunctives } from '$lib/dictionary/hindi-conjunctives';
import { hindiSyllableRuns, matchHindiSyllables } from '$lib/dictionary/hindi-syllables';
import type { MergeSelection, MergeToken, WordMerge, WordMergeSpan } from '$lib/dictionary/word-merge';
import type { DB } from '../db/index';
import type { RenderedToken } from './tokens.js';
import type { MergeSource } from './word-merges.js';

type Connection = Pick<DB, 'execute'>;

function hindiMergeEntries(connection: Connection, condition: SQL, lock = false) {
  return connection.execute<{ id: string; headword: string; pos: string }>(sql`
    SELECT l.id, l.headword, l.pos FROM lemmas l JOIN dictionary_entries e ON e.lemma_id=l.id
    WHERE l.language='hi' AND (${condition})
    AND NOT coalesce(e.entry->'excluded_forms','[]') ? l.headword
    ORDER BY l.headword, l.pos, l.id ${lock ? sql`FOR SHARE` : sql``}`);
}

async function lookupConjunctives(connection: Connection, spans: WordMergeSpan[], lock: boolean) {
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

async function lookupSyllables(
  connection: Connection,
  tokens: MergeToken[],
  selections?: MergeSelection[],
  lock = false,
) {
  const runs = hindiSyllableRuns(tokens);
  if (!runs.length) return [];
  const condition = selections
    ? inArray(sql`l.id`, selections.map(m => m.lemmaId))
    : sql.join([...new Set(runs.map(run => run.prefix))].map(prefix => sql`l.headword LIKE ${prefix + '%'}`), sql` OR `);
  const entries = await hindiMergeEntries(connection, condition, lock);
  return matchHindiSyllables(runs, entries);
}

export async function matchHindiSelections(
  connection: Connection,
  tokens: MergeToken[],
  selections: MergeSelection[],
  lock: boolean,
): Promise<WordMerge[]> {
  if (!selections.length) return [];
  const requested = new Set(selections.map(m => m.first));
  const spans = hindiConjunctiveSpans(tokens).filter(span => requested.has(span.first));
  const conjunctives = await lookupConjunctives(connection, spans, lock);
  const syllables = await lookupSyllables(connection, tokens, selections, lock);
  return [...syllables, ...conjunctives];
}

export async function addHindiMergeOptions(connection: Connection, tokens: RenderedToken[], source: MergeSource) {
  if (source.view === 'reader') {
    const saved = new Map(source.saved.map(m => [m.first, m]));
    for (const token of tokens) {
      const merge = saved.get(token.idx);
      if (merge?.surface === token.surface) token.confirmedMerge = merge;
    }
  }

  // Review shows a conjunctive on either word, even if only the suffix is on this page.
  const words = source.view === 'review' ? source.words : tokens;
  const visible = new Set(tokens.filter(t => t.isWord && t.canVerifyContext && !t.confirmedMerge).map(t => t.idx));
  const spans = hindiConjunctiveSpans(words).filter(span => visible.has(span.first) || visible.has(span.last));
  const conjunctives = await lookupConjunctives(connection, spans, false);
  const syllables = source.view === 'reader' ? await lookupSyllables(connection, words) : [];
  const options = [...syllables, ...conjunctives];
  if (!options.length) return;
  for (const token of tokens) {
    if (!visible.has(token.idx)) continue;
    const matches = options.filter(m => m.first <= token.idx && token.idx <= m.last);
    if (matches.length) token.mergeOptions = matches;
  }
}
