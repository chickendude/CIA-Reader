import { error } from '@sveltejs/kit';
import { sql } from 'drizzle-orm';
import type { MergeSelection, MergeToken, WordMergePreview, WordMergeSpan, WordMergeStep } from '$lib/dictionary/word-merge';
import { canReadChapter } from '../auth/can-read.js';
import type { User } from '../db/schema.js';
import { db, type DB } from '../db/index.js';
import { liveDictionaryMatches } from '../dictionary/live-matches';
import { canVerifyContextChoice } from './context-choices.js';
import type { RenderedToken } from './tokens.js';
import type { MergeSource } from './word-merges.js';

type Connection = Pick<DB, 'execute'>;

// The tokenizer keeps internal hyphens in words such as по-английски.
const russianWord = /^(?:[а-яё]\u0301?)+(?:-(?:[а-яё]\u0301?)+)*$/iu;

export function addRussianMergeOptions(tokens: RenderedToken[], source: MergeSource) {
  for (const [i, token] of tokens.entries()) {
    if (token.ignoredHere || !token.canVerifyContext) continue;
    const pair = source.view === 'review' ? russianPair(source.words, token.idx) : russianPair(tokens, i);
    if (pair) token.canMergeNext = true;
  }
}

export function matchRussianSelections(connection: Connection, tokens: MergeToken[], selections: MergeSelection[]) {
  return findRussianMerges(connection, selections.flatMap(m => russianMergeSpan(tokens, m.first, m.last) ?? []));
}

export function russianPair(tokens: MergeToken[], position: number) {
  if (!tokens[position]?.isWord) return;
  for (let i = position + 1; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.isWord) return russianMergeSpan(tokens, position, token.idx);
  }
}

// The preview loads a slice of the chapter. The saved indices are chapter-wide.
export function russianMergeSpan(tokens: MergeToken[], position: number, last: number): WordMergeSpan | undefined {
  const first = tokens[position]?.idx;
  if (first === undefined || last <= first || !tokens[position]?.isWord || !tokens[position + (last - first)]?.isWord) return;
  let surface = '', joined = '';
  for (let i = 0; i <= last - first; i++) {
    const token = tokens[position + i];
    if (!token || token.idx !== first + i) return;
    if (token.isWord) {
      if (!russianWord.test(token.surface)) return;
      joined += token.surface;
    } else if (!/^[\p{P}\p{Zs}\t]+$/u.test(token.surface)) return;
    surface += token.surface;
  }
  return { first, last, surface, joined };
}

// Only whitespace can separate dictionary words. Punctuation is allowed when
// repairing a single word printed in fragments, such as про. ду. ло.
function lookupSpellings(span: WordMergeSpan) {
  const phrase = span.surface.replace(/[\p{Zs}\t]+/gu, ' ');
  return phrase.includes(' ') && phrase.split(' ').every(word => russianWord.test(word)) ? [phrase, span.joined] : [span.joined];
}

// Only look up requested spans. A partial spelling may have no dictionary entry.
export async function findRussianMerges(connection: Connection, spans: WordMergeSpan[]): Promise<WordMergePreview[]> {
  if (!spans.length) return [];
  const spellings = [...new Set(spans.flatMap(lookupSpellings))];
  const rows = await connection.execute<{
    surface: string; id: string; headword: string; pos: string; definition: string | null;
  }>(sql`
    SELECT m.surface, l.id, l.headword, l.pos, l.gloss_default AS definition
    FROM (${liveDictionaryMatches(sql`SELECT 'ru'::language AS language, unnest(${sql.param(spellings)}::text[]) AS surface`)}) m
    JOIN lemmas l ON l.id=m.id
    ORDER BY m.exact DESC, l.headword, l.pos, l.id`);
  const matches = Map.groupBy(rows, row => row.surface);
  const options: WordMergePreview[] = [];
  for (const span of spans) {
    const seen = new Set<string>();
    for (const joined of lookupSpellings(span)) {
      for (const entry of matches.get(joined) ?? []) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        options.push({
          ...span, joined, lemmaId: entry.id, headword: entry.headword, pos: entry.pos, definition: entry.definition,
        });
      }
    }
  }
  return options;
}

export async function previewRussianMerge(
  chapterId: string, first: number, end: { after: number } | { last: number }, actor: Pick<User, 'id' | 'role'>,
): Promise<WordMergeStep | null> {
  if (!(await canReadChapter(actor, chapterId)) || !(await canVerifyContextChoice(chapterId, actor.id)))
    error(404, 'Book not found');
  // Punctuation and spaces can occupy separate tokens. Fetch the requested
  // words and one extra word to decide whether another click is possible.
  const cursor = 'after' in end ? end.after : end.last;
  const tokens = await db.execute<{ idx: number; surface: string; isWord: boolean }>(sql`
    SELECT t.idx,t.surface,t.is_word AS "isWord" FROM text_tokens t
    JOIN text_chapters ch ON ch.id=t.chapter_id JOIN texts b ON b.id=ch.text_id
    JOIN hindi_chapter_analyses a ON a.chapter_id=ch.id
    JOIN hindi_dictionary_state d ON d.language='ru' AND d.revision=a.revision
    WHERE ch.id=${chapterId} AND b.language='ru' AND t.idx >= ${first}
      AND t.idx <= coalesce((SELECT w.idx FROM text_tokens w
        WHERE w.chapter_id=${chapterId} AND w.idx > ${cursor} AND w.is_word
        ORDER BY w.idx OFFSET ${'after' in end ? 1 : 0} LIMIT 1), 2147483647)
      AND NOT EXISTS (SELECT FROM jsonb_to_recordset(a.stats->'syllable_merges') m(first int,last int)
        WHERE m.first<=t.idx AND m.last>=${first})
    ORDER BY t.idx`);
  const last = 'after' in end ? russianPair(tokens, end.after - first)?.last : end.last;
  if (last === undefined) return null;
  const span = russianMergeSpan(tokens, 0, last);
  if (!span || span.first !== first) return null;
  return { ...span, canExtend: !!russianPair(tokens, last - first), matches: await findRussianMerges(db, [span]) };
}
