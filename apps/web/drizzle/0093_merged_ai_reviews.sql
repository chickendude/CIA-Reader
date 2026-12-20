-- Earlier merges rewrote the candidate list in place. The workshop AI checks
-- multiple readings, so a saved abstention that predates a merge into the
-- sole remaining entry is obsolete. Leave imported and undated notes alone.
WITH reviews AS (
  SELECT chapter_id,source_occurrence_id,candidate_lemma_ids->>0 AS target,
    metadata->'context_reviews'->-1 AS review
  FROM hindi_context_choices
  WHERE origin='ai' AND status IN ('uncertain','none_fit') AND selected_lemma_ids='[]'
    AND jsonb_array_length(candidate_lemma_ids)=1
)
UPDATE hindi_context_choices c SET status='unconfirmed'
FROM reviews r
WHERE c.chapter_id=r.chapter_id AND c.source_occurrence_id=r.source_occurrence_id
  AND r.review->>'origin'='ai' AND r.review->>'outcome'=c.status
  AND EXISTS (
    SELECT FROM lemma_edit_history h
    -- On a fresh PostgreSQL 16 database, migration 0005 adds this enum value
    -- in the same transaction. Compare as text until the transaction commits.
    WHERE h.lemma_id=r.target::uuid AND h.change_type::text='lemma_merge' AND h.reason='Dictionary workshop'
      AND h.created_at > CASE WHEN pg_input_is_valid(r.review->>'at','timestamptz')
        THEN (r.review->>'at')::timestamptz END
  );
