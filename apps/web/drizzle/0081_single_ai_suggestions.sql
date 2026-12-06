-- Preserve the previous picks so reviewers can inspect the original AI decision.
UPDATE hindi_context_choices
SET metadata = metadata || jsonb_build_object('previous_ai_suggested_lemma_ids', selected_lemma_ids),
    selected_lemma_ids = '[]'::jsonb,
    status = 'uncertain'
WHERE origin = 'ai' AND status = 'ai_suggested'
  AND jsonb_array_length(selected_lemma_ids) <> 1;
