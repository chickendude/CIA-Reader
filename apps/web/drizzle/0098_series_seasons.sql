ALTER TABLE texts
  ADD COLUMN season integer,
  ADD CONSTRAINT texts_season_check CHECK (
    season IS NULL OR (media_type IN ('show', 'cartoon') AND series_title IS NOT NULL AND season > 0)
  );
--> statement-breakpoint
ALTER TABLE collections
  ADD COLUMN season integer,
  ADD CONSTRAINT collections_season_check CHECK (
    season IS NULL OR (media_type IN ('show', 'cartoon') AND series_title IS NOT NULL AND season > 0)
  );
