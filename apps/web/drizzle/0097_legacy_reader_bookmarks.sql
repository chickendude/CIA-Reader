-- Keep the old reader URL on the save after the private text is deleted.
ALTER TABLE library_saves ADD COLUMN legacy_text_id uuid;
--> statement-breakpoint
UPDATE library_saves s
SET legacy_text_id = c.text_id
FROM official_text_copies c
JOIN texts personal ON personal.id = c.text_id
JOIN texts source ON source.id = c.source_text_id
WHERE s.user_id = c.user_id AND s.text_id = c.source_text_id
  AND personal.owner_id = c.user_id AND personal.visibility = 'private'
  AND source.visibility = 'official';
