ALTER TABLE lemmas
  ADD COLUMN gender text CHECK (gender IN ('masculine', 'feminine', 'neuter', 'common')),
  ADD COLUMN animacy text CHECK (animacy IN ('animate', 'inanimate')),
  ADD COLUMN aspect text CHECK (aspect IN ('imperfective', 'perfective', 'biaspectual')),
  ADD COLUMN motion text CHECK (motion IN ('unspecified', 'unidirectional', 'multidirectional'));
--> statement-breakpoint
-- Keep stress on the stored headword and forms. Only lookup keys lose the acute accent.
CREATE FUNCTION russian_spelling(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT translate(lower(normalize(value)), U&'\0301', '')
$$;
--> statement-breakpoint
CREATE FUNCTION russian_key(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT replace(public.russian_spelling(value), 'ё', 'е')
$$;
--> statement-breakpoint
-- Plain е allows either spelling. Each explicit ё must stay in its original position.
CREATE FUNCTION russian_matches(observed text, saved text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT russian_key(observed) = russian_key(saved) AND (
    strpos(russian_spelling(observed), 'ё') = 0 OR NOT EXISTS (
      SELECT FROM generate_series(1, length(russian_spelling(observed))) i
      WHERE substr(russian_spelling(observed), i, 1) = 'ё'
        AND substr(russian_spelling(saved), i, 1) <> 'ё'
    )
  )
$$;
--> statement-breakpoint
CREATE INDEX lemmas_russian_lookup ON lemmas (language, split_part(russian_key(headword), ' ', 1));
--> statement-breakpoint
CREATE INDEX lemma_forms_russian_lookup ON lemma_forms (split_part(russian_key(surface), ' ', 1))
  WHERE quarantined_at IS NULL;
--> statement-breakpoint
CREATE INDEX dictionary_pattern_russian_lookup ON dictionary_pattern_forms (split_part(russian_key(surface), ' ', 1));
