CREATE TABLE authors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  english_name text NOT NULL,
  english_key text NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE TABLE author_names (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES authors(id),
  language language NOT NULL,
  name text NOT NULL,
  name_key text NOT NULL,
  UNIQUE (author_id, language, name_key)
);
--> statement-breakpoint
ALTER TABLE texts ADD COLUMN author_name_id uuid REFERENCES author_names(id);
--> statement-breakpoint
ALTER TABLE collections ADD COLUMN author_name_id uuid REFERENCES author_names(id);
