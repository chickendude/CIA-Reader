ALTER TABLE user_languages ADD COLUMN english_loans_as_known boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- A null revision means the scores did not use the Hindi dictionary.
ALTER TABLE reader_coverage_cache ADD COLUMN loan_revision bigint;
--> statement-breakpoint
-- An explicit unknown or ignored status can now override an assumed known word.
-- The existing vocabulary triggers already cover known and learning statuses.
CREATE FUNCTION bump_loan_override_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO reader_vocabulary_revisions (user_id, revision)
    SELECT ul.user_id, 1 FROM user_languages ul
    WHERE ul.language='hi' AND ul.english_loans_as_known AND ul.user_id IN (
      SELECT user_id FROM changed WHERE status IN ('unknown','ignored')
    )
    ORDER BY ul.user_id
    ON CONFLICT (user_id) DO UPDATE SET revision=reader_vocabulary_revisions.revision+1;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER coverage_override_insert AFTER INSERT ON user_known_lemmas REFERENCING NEW TABLE AS changed
  FOR EACH STATEMENT EXECUTE FUNCTION bump_loan_override_revision();
--> statement-breakpoint
CREATE TRIGGER coverage_override_delete AFTER DELETE ON user_known_lemmas REFERENCING OLD TABLE AS changed
  FOR EACH STATEMENT EXECUTE FUNCTION bump_loan_override_revision();
