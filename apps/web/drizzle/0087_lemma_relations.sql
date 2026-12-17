CREATE TABLE lemma_relations (
  a uuid NOT NULL REFERENCES lemmas(id) ON DELETE CASCADE,
  b uuid NOT NULL REFERENCES lemmas(id) ON DELETE CASCADE,
  type text NOT NULL,
  note text CHECK (length(note) <= 240),
  source text NOT NULL,
  removed boolean NOT NULL DEFAULT false,
  PRIMARY KEY (a,b,type),
  CHECK (a < b)
);
--> statement-breakpoint
CREATE INDEX lemma_relations_b_idx ON lemma_relations(b);
--> statement-breakpoint
CREATE FUNCTION check_relation_language() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT language FROM lemmas WHERE id=NEW.a) <> (SELECT language FROM lemmas WHERE id=NEW.b) THEN
    RAISE EXCEPTION 'Related entries must belong to the same language';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER lemma_relation_language BEFORE INSERT OR UPDATE OF a,b ON lemma_relations
FOR EACH ROW EXECUTE FUNCTION check_relation_language();
--> statement-breakpoint
CREATE TABLE lemma_relation_reviews (
  lemma_id uuid NOT NULL REFERENCES lemmas(id) ON DELETE CASCADE,
  type text NOT NULL,
  spelling text NOT NULL,
  source text NOT NULL,
  reviewed boolean NOT NULL DEFAULT false,
  PRIMARY KEY (lemma_id,type,spelling)
);
