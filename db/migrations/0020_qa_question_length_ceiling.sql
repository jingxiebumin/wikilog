-- Match the configurable server ceiling while preserving every existing message.
-- The per-request question_max_chars setting remains the effective business limit.
ALTER TABLE qa_messages DROP CONSTRAINT IF EXISTS qa_messages_question_check;
ALTER TABLE qa_messages ADD CONSTRAINT qa_messages_question_check
  CHECK (char_length(question) BETWEEN 1 AND 10000);
