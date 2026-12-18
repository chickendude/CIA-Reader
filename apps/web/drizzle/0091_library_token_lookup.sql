-- Only these tokens need another lookup when the dictionary changes.
-- A live database can build this index concurrently before running migrations.
CREATE INDEX IF NOT EXISTS text_tokens_oov_chapter_idx ON text_tokens (chapter_id)
  WHERE is_word AND is_oov AND lemma_id IS NULL;
