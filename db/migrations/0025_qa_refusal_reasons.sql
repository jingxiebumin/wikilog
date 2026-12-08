ALTER TABLE qa_messages
  ADD COLUMN refusal_reason text
    CHECK (refusal_reason IS NULL OR refusal_reason IN (
      'missing_reference',
      'scoped_source_unavailable',
      'no_retrieval_results',
      'insufficient_evidence',
      'invalid_citation'
    ));
