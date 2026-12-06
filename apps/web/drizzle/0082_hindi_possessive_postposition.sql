UPDATE dictionary_entries e
SET entry = e.entry || '{"after_possessive_pronoun":true}'::jsonb
FROM lemmas l
WHERE l.id = e.lemma_id AND l.language = 'hi' AND l.headword = 'के बावजूद' AND l.pos = 'ADP'
  AND NOT (e.entry ? 'after_possessive_pronoun');
