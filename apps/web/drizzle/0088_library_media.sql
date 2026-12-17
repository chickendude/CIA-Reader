CREATE TYPE "public"."media_type" AS ENUM ('book', 'movie', 'show', 'cartoon', 'youtube', 'podcast');
--> statement-breakpoint
ALTER TABLE texts
  ADD COLUMN media_type media_type NOT NULL DEFAULT 'book',
  ADD COLUMN series_title text,
  ADD COLUMN series_position integer,
  ADD CONSTRAINT texts_series_check CHECK (
    (series_title IS NULL AND series_position IS NULL) OR
    (series_title IS NOT NULL AND length(btrim(series_title)) BETWEEN 1 AND 200
      AND series_position IS NOT NULL AND series_position > 0)
  );
--> statement-breakpoint
ALTER TABLE collections
  ADD COLUMN media_type media_type NOT NULL DEFAULT 'book',
  ADD COLUMN series_title text,
  ADD COLUMN series_position integer,
  ADD CONSTRAINT collections_series_check CHECK (
    (series_title IS NULL AND series_position IS NULL) OR
    (kind = 'chapter_book' AND series_title IS NOT NULL AND length(btrim(series_title)) BETWEEN 1 AND 200
      AND series_position IS NOT NULL AND series_position > 0)
  );
