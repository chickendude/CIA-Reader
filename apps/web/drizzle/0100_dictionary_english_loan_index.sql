-- Coverage queries need only the IDs of entries marked as English loans.
CREATE INDEX dictionary_english_loan_idx ON dictionary_entries (lemma_id)
  WHERE (entry->>'english_loan')::boolean;
