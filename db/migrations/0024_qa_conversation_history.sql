ALTER TABLE ai_qa_settings
  ADD COLUMN history_max_turns integer NOT NULL DEFAULT 6
    CHECK (history_max_turns BETWEEN 1 AND 20),
  ADD COLUMN history_max_chars integer NOT NULL DEFAULT 8000
    CHECK (history_max_chars BETWEEN 1000 AND 30000);
