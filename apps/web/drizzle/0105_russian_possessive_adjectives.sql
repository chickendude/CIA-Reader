-- The old full pattern also generated possessives. Identify them by the saved
-- soft sign forms, since the same -ий ending occurs in ordinary adjectives.
UPDATE dictionary_entries e
SET entry = jsonb_set(
  jsonb_set(e.entry, '{paradigm}', '"ru-adj-possessive"'),
  '{form_inventory,paradigm}', '"ru-adj-possessive"', false
)
FROM lemmas l
WHERE e.lemma_id = l.id AND l.language::text = 'ru' AND upper(l.pos) = 'ADJ'
  AND e.entry->>'paradigm' = 'ru-adj-full'
  AND right(lower(l.headword), 2) = 'ий'
  AND EXISTS (
    SELECT FROM dictionary_pattern_forms f
    WHERE f.lemma_id = l.id AND starts_with(f.surface, left(l.headword, -2) || 'ь')
      AND NOT coalesce(e.entry->'alternative_headwords', '[]'::jsonb) ? f.surface
  );
