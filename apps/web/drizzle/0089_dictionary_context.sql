-- Keep row 1 and the existing table names for Hindi importers and saved reviews.
-- The language enum may still be adding Russian in this same migration transaction.
ALTER TABLE hindi_dictionary_state ADD COLUMN language text NOT NULL DEFAULT 'hi' UNIQUE;
INSERT INTO hindi_dictionary_state(id,language) VALUES (2,'ru');
--> statement-breakpoint
-- Bulk imports can touch a million forms. Advance the revision once per statement.
CREATE FUNCTION revise_russian_matches() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected boolean;
BEGIN
  IF TG_TABLE_NAME IN ('lemmas','form_lemma_overrides') THEN
    SELECT EXISTS (SELECT FROM changed WHERE language='ru') INTO affected;
  ELSE
    SELECT EXISTS (SELECT FROM changed c JOIN lemmas l ON l.id=c.lemma_id WHERE l.language='ru')
      INTO affected;
  END IF;
  IF affected THEN
    UPDATE hindi_dictionary_state SET revision=revision+1 WHERE language='ru';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
DO $$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['lemmas','lemma_forms','dictionary_pattern_forms','dictionary_entries','form_lemma_overrides'] LOOP
    EXECUTE format('CREATE TRIGGER russian_insert AFTER INSERT ON %I REFERENCING NEW TABLE AS changed
      FOR EACH STATEMENT EXECUTE FUNCTION revise_russian_matches()', rel);
    EXECUTE format('CREATE TRIGGER russian_delete AFTER DELETE ON %I REFERENCING OLD TABLE AS changed
      FOR EACH STATEMENT EXECUTE FUNCTION revise_russian_matches()', rel);
  END LOOP;
END $$;
--> statement-breakpoint
-- Definitions and related words do not affect the saved matches.
CREATE FUNCTION revise_russian_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME IN ('lemmas','form_lemma_overrides') THEN
    IF OLD.language <> 'ru' AND NEW.language <> 'ru' THEN RETURN NULL; END IF;
  ELSIF NOT EXISTS (SELECT FROM lemmas WHERE id IN (OLD.lemma_id,NEW.lemma_id) AND language='ru') THEN
    RETURN NULL;
  END IF;
  UPDATE hindi_dictionary_state SET revision=revision+1 WHERE language='ru';
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER russian_update AFTER UPDATE ON lemmas FOR EACH ROW
  WHEN ((OLD.language,OLD.headword,OLD.pos,OLD.frequency_rank) IS DISTINCT FROM
        (NEW.language,NEW.headword,NEW.pos,NEW.frequency_rank))
  EXECUTE FUNCTION revise_russian_update();
CREATE TRIGGER russian_update AFTER UPDATE ON lemma_forms FOR EACH ROW
  WHEN ((OLD.lemma_id,OLD.surface,OLD.features,OLD.quarantined_at) IS DISTINCT FROM
        (NEW.lemma_id,NEW.surface,NEW.features,NEW.quarantined_at))
  EXECUTE FUNCTION revise_russian_update();
CREATE TRIGGER russian_update AFTER UPDATE ON dictionary_pattern_forms FOR EACH ROW
  EXECUTE FUNCTION revise_russian_update();
CREATE TRIGGER russian_update AFTER UPDATE ON dictionary_entries FOR EACH ROW
  WHEN ((OLD.lemma_id,OLD.entry->'excluded_forms',OLD.entry->'group_id') IS DISTINCT FROM
        (NEW.lemma_id,NEW.entry->'excluded_forms',NEW.entry->'group_id'))
  EXECUTE FUNCTION revise_russian_update();
CREATE TRIGGER russian_update AFTER UPDATE OF language,surface_nfc,chosen_lemma_id,context_signature
  ON form_lemma_overrides FOR EACH ROW EXECUTE FUNCTION revise_russian_update();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mark_hindi_review_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE text_chapters ch SET hindi_review_revision=gen_random_uuid()
    FROM texts t WHERE ch.id=NEW.chapter_id AND t.id=ch.text_id AND t.language IN ('hi','ru');
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION cache_hindi_book_study_counts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM hindi_book_study_frequencies WHERE text_id=NEW.text_id;
  IF EXISTS (SELECT FROM texts WHERE id=NEW.text_id AND language IN ('hi','ru')) THEN
    INSERT INTO hindi_book_study_frequencies
      SELECT NEW.text_id,f.* FROM hindi_book_study_counts(NEW.text_id) f;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Keep original token totals available until older Russian chapters are reprocessed.
INSERT INTO hindi_book_study_frequencies
  SELECT t.id,f.* FROM texts t CROSS JOIN LATERAL hindi_book_study_counts(t.id) f WHERE t.language::text='ru';
