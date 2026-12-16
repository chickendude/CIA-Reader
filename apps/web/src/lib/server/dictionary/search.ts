import { stripNukta, type LanguageCode } from '@ciareader/shared-types';
import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { definitionWordPrefix } from './definition-search.js';
import { russianSearch } from './russian-search.js';

export type SearchInput = {
  query: string;
  id: SQLWrapper;
  headword: SQLWrapper;
  strippedHeadword: SQLWrapper;
} & (
  | { mode: 'workshop'; entry: SQLWrapper; gloss: SQLWrapper }
  | { mode: 'browse'; nativeQuery: string; gloss?: SQLWrapper }
);

export interface SearchPlan {
  matches: SQL;
  order?: SQL;
  fallback?: SQL;
}

type Search = (input: SearchInput) => SearchPlan;

function prefix(value: string) {
  return value.replace(/[\\%_]/g, '\\$&') + '%';
}

function defaultSearch(input: SearchInput): SearchPlan {
  const { query, id, headword } = input;
  // The workshop accepts partial alternative headwords. Browse uses exact alternatives.
  if (input.mode === 'workshop') {
    const term = prefix(query);
    return {
      matches: sql`(${headword} ILIKE ${term}
        OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(${input.entry}->'alternative_headwords') alt WHERE alt ILIKE ${term})
        OR EXISTS(SELECT 1 FROM dictionary_pattern_forms f WHERE f.lemma_id=${id} AND f.surface=${query})
        OR EXISTS(SELECT 1 FROM lemma_forms f WHERE f.lemma_id=${id} AND f.surface=${query} AND f.quarantined_at IS NULL))`,
      order: sql`(${headword}=${query}) DESC`,
    };
  }

  const spellings = sql`ARRAY[${query},${input.nativeQuery}]`;
  const forms = input.gloss ? sql`OR ${id} IN (
    SELECT lemma_id FROM lemma_forms WHERE surface=ANY(${spellings}) AND quarantined_at IS NULL
    UNION ALL SELECT lemma_id FROM dictionary_pattern_forms WHERE surface=ANY(${spellings})
  )` : sql``;
  return {
    matches: sql`(${headword} ILIKE ${prefix(input.nativeQuery)}
      OR ${id} IN (
        SELECT lemma_id FROM dictionary_entries WHERE entry->'alternative_headwords' ?| ${spellings}
      ) ${forms})`,
    order: input.gloss ? sql`(${headword}=ANY(${spellings})) DESC` : undefined,
    fallback: sql`${input.strippedHeadword} ILIKE ${prefix(stripNukta(input.nativeQuery))}`,
  };
}

function hindiSearch(input: SearchInput): SearchPlan {
  const plan = defaultSearch(input);
  if (input.mode === 'browse') return plan;
  // Curators need to see both spellings together even when an exact match exists.
  const variant = sql`${input.strippedHeadword} ILIKE translate(normalize(${prefix(input.query)},NFD),'़','')`;
  return { ...plan, matches: sql`(${plan.matches} OR ${variant})` };
}

const searches: Partial<Record<LanguageCode, Search>> = {
  hi: hindiSearch,
  ru: russianSearch,
};

export function dictionarySearch(language: LanguageCode, input: SearchInput): SearchPlan {
  if (!input.query) return { matches: sql`TRUE` };
  const search = searches[language] ?? defaultSearch;
  const plan = search(input);
  if (!input.gloss) return plan;
  const definition = sql`${input.gloss} ~* ${definitionWordPrefix(input.query)}`;
  return { ...plan, matches: sql`(${plan.matches} OR ${definition})` };
}
