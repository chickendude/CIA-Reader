CREATE TABLE library_saves (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text_id uuid REFERENCES texts(id) ON DELETE CASCADE,
  collection_id uuid REFERENCES collections(id) ON DELETE CASCADE,
  saved_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT library_saves_one_title CHECK (num_nonnulls(text_id, collection_id) = 1),
  UNIQUE (user_id, text_id),
  UNIQUE (user_id, collection_id)
);
--> statement-breakpoint
-- Keep older private data intact. The library now opens the published title.
INSERT INTO library_saves (user_id, text_id, saved_at)
SELECT copy.user_id, source.id, personal.created_at
FROM official_text_copies copy
JOIN texts source ON source.id=copy.source_text_id
JOIN texts personal ON personal.id=copy.text_id
WHERE source.visibility='official' AND source.owner_id IS DISTINCT FROM copy.user_id;
--> statement-breakpoint
-- A reader may have read both versions. Keep the more recently saved location.
INSERT INTO user_text_progress AS current_progress
  (user_id, text_id, last_opened_at, last_chapter_idx, last_token_idx, pct_read, updated_at)
SELECT p.user_id, source.id, p.last_opened_at, p.last_chapter_idx, p.last_token_idx, p.pct_read, p.updated_at
FROM official_text_copies copy
JOIN texts source ON source.id=copy.source_text_id AND source.visibility='official'
JOIN user_text_progress p ON p.text_id=copy.text_id AND p.user_id=copy.user_id
ON CONFLICT (user_id, text_id) DO UPDATE SET
  last_opened_at=greatest(excluded.last_opened_at, current_progress.last_opened_at),
  last_chapter_idx=excluded.last_chapter_idx, last_token_idx=excluded.last_token_idx,
  pct_read=excluded.pct_read, updated_at=excluded.updated_at
WHERE excluded.updated_at > current_progress.updated_at;
