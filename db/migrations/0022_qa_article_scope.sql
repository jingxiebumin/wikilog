ALTER TABLE qa_sessions
  ADD COLUMN article_id uuid REFERENCES articles(id) ON DELETE RESTRICT;

CREATE INDEX qa_sessions_article_idx ON qa_sessions (article_id) WHERE article_id IS NOT NULL;
