-- Match alternative readings without scanning every stored token. This index
-- can be built concurrently before deployment on a busy site.
CREATE INDEX IF NOT EXISTS text_tokens_candidate_lemma_idx
  ON text_tokens USING gin (lemma_candidates jsonb_path_ops) WHERE lemma_candidates <> '[]'::jsonb;
--> statement-breakpoint
-- The source disappears on success. Keep its ID for status checks.
CREATE TABLE dictionary_merges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  language language NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id uuid NOT NULL,
  target_id uuid NOT NULL,
  version text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  failure text
);
CREATE UNIQUE INDEX dictionary_merges_pending_idx ON dictionary_merges (source_id) WHERE finished_at IS NULL;
--> statement-breakpoint
CREATE TABLE dictionary_frequency_refreshes (
  chapter_id uuid PRIMARY KEY REFERENCES text_chapters(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dictionary_frequency_refreshes_order_idx ON dictionary_frequency_refreshes (requested_at,chapter_id);
--> statement-breakpoint
-- Review versions change when the merge commits, even if the count worker
-- is offline. Repeated changes in one merge need just one refresh.
CREATE TRIGGER mark_merge_review_changed AFTER INSERT OR UPDATE ON dictionary_frequency_refreshes
  FOR EACH ROW EXECUTE FUNCTION mark_hindi_review_changed();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION queue_frequency_chapters() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('parhiba.dictionary_merge',true)='on' THEN
    INSERT INTO dictionary_frequency_refreshes (chapter_id)
      SELECT DISTINCT chapter_id FROM changed ORDER BY chapter_id
      ON CONFLICT (chapter_id) DO UPDATE SET requested_at=excluded.requested_at
      WHERE dictionary_frequency_refreshes.requested_at<>excluded.requested_at;
  ELSE
    INSERT INTO pending_frequency_chapters SELECT DISTINCT chapter_id FROM changed ORDER BY chapter_id
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Replaying a count request does not change any readings.
DROP TRIGGER mark_hindi_review_changed ON pending_frequency_chapters;
CREATE TRIGGER mark_hindi_review_changed AFTER INSERT ON pending_frequency_chapters
  FOR EACH ROW WHEN (current_setting('parhiba.refresh_counts',true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION mark_hindi_review_changed();
