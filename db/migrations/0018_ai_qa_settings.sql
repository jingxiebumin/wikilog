CREATE TABLE IF NOT EXISTS ai_qa_settings (
  singleton boolean PRIMARY KEY NOT NULL DEFAULT true CHECK (singleton = true),
  enabled boolean NOT NULL DEFAULT false,
  daily_success_limit integer NOT NULL DEFAULT 5 CHECK (daily_success_limit BETWEEN 1 AND 100),
  question_max_chars integer NOT NULL DEFAULT 2000 CHECK (question_max_chars BETWEEN 1 AND 10000),
  answer_max_chars integer NOT NULL DEFAULT 800 CHECK (answer_max_chars BETWEEN 1 AND 4000),
  request_timeout_seconds integer NOT NULL DEFAULT 60 CHECK (request_timeout_seconds BETWEEN 1 AND 300),
  wiki_max_pages integer NOT NULL DEFAULT 3 CHECK (wiki_max_pages BETWEEN 1 AND 20),
  article_fallback_max_sources integer NOT NULL DEFAULT 5 CHECK (article_fallback_max_sources BETWEEN 1 AND 20),
  wiki_page_max_chars integer NOT NULL DEFAULT 4000 CHECK (wiki_page_max_chars BETWEEN 1 AND 20000),
  article_excerpt_max_chars integer NOT NULL DEFAULT 1600 CHECK (article_excerpt_max_chars BETWEEN 1 AND 10000),
  default_model_id text NOT NULL DEFAULT 'deepseek-chat' CHECK (char_length(default_model_id) BETWEEN 1 AND 64),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL
);

INSERT INTO ai_qa_settings (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING;

ALTER TABLE qa_daily_quotas DROP CONSTRAINT IF EXISTS qa_daily_quotas_successful_count_check;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'qa_daily_quotas'::regclass AND conname = 'qa_daily_quotas_successful_count_check'
  ) THEN
    ALTER TABLE qa_daily_quotas ADD CONSTRAINT qa_daily_quotas_successful_count_check CHECK (successful_count >= 0);
  END IF;
END $$;
