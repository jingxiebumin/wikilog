ALTER TABLE ai_qa_settings
  ADD COLUMN article_full_text_max_chars integer NOT NULL DEFAULT 12000
    CHECK (article_full_text_max_chars BETWEEN 1000 AND 20000),
  ADD COLUMN article_total_context_max_chars integer NOT NULL DEFAULT 24000
    CHECK (article_total_context_max_chars BETWEEN 1000 AND 60000),
  ADD COLUMN input_context_max_tokens integer NOT NULL DEFAULT 28000
    CHECK (input_context_max_tokens BETWEEN 8000 AND 64000);
