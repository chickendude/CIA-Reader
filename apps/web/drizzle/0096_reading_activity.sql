-- Union overlapping time intervals so retries and two windows cannot double the timer.
CREATE TABLE user_reading_days (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language language NOT NULL,
  day date NOT NULL,
  active tstzmultirange NOT NULL,
  words_read integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, language, day)
);
--> statement-breakpoint
-- Chapter positions deduplicate page turns and overlapping scroll viewports. Deleting
-- the book can discard the positions without erasing the reader's daily totals.
CREATE TABLE user_reading_passages (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  chapter_id uuid NOT NULL REFERENCES text_chapters(id) ON DELETE CASCADE,
  positions int4multirange NOT NULL,
  PRIMARY KEY (user_id, day, chapter_id)
);
--> statement-breakpoint
-- Keep changes at minute precision so the stats page can group them by local date.
CREATE TABLE user_known_word_changes (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language language NOT NULL,
  changed_at timestamptz NOT NULL,
  delta integer NOT NULL,
  PRIMARY KEY (user_id, language, changed_at)
);
--> statement-breakpoint
-- Imports and dictionary edits can change word status outside the reader.
CREATE FUNCTION record_known_word_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  change integer;
BEGIN
  change := (CASE WHEN NEW.status = 'known' THEN 1 ELSE 0 END)
          - (CASE WHEN OLD.status = 'known' THEN 1 ELSE 0 END);
  IF change <> 0 THEN
    INSERT INTO user_known_word_changes (user_id, language, changed_at, delta)
    SELECT u.id, l.language, date_trunc('minute', statement_timestamp()), change
    FROM users u, lemmas l
    WHERE u.id = coalesce(NEW.user_id, OLD.user_id)
      AND l.id = coalesce(NEW.lemma_id, OLD.lemma_id)
    ON CONFLICT (user_id, language, changed_at) DO UPDATE
    SET delta = user_known_word_changes.delta + EXCLUDED.delta;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER known_word_change AFTER INSERT OR UPDATE OF status OR DELETE ON user_known_lemmas
  FOR EACH ROW EXECUTE FUNCTION record_known_word_change();
--> statement-breakpoint
-- During a cascading delete, the status trigger can no longer look up the language.
CREATE FUNCTION record_deleted_known_word() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO user_known_word_changes (user_id, language, changed_at, delta)
  SELECT user_id, OLD.language, date_trunc('minute', statement_timestamp()), -1
  FROM user_known_lemmas WHERE lemma_id = OLD.id AND status = 'known'
  ON CONFLICT (user_id, language, changed_at) DO UPDATE
  SET delta = user_known_word_changes.delta - 1;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER deleted_known_word BEFORE DELETE ON lemmas
  FOR EACH ROW EXECUTE FUNCTION record_deleted_known_word();
