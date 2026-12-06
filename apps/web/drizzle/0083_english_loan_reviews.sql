CREATE TABLE dictionary_loan_reviews (
    lemma_id uuid PRIMARY KEY REFERENCES lemmas(id) ON DELETE CASCADE,
    finding text NOT NULL CHECK (finding IN ('marked', 'uncertain', 'unmarked')),
    basis text NOT NULL,
    donor text,
    reference_url text,
    decision boolean
);
