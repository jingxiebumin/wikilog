-- Preserve historical labels; only new/fallback titles participate in AI naming.
ALTER TABLE qa_sessions ADD COLUMN title_source text NOT NULL DEFAULT 'legacy'
  CHECK (title_source IN ('legacy', 'fallback', 'ai'));
UPDATE qa_sessions SET title_source = 'fallback' WHERE title = '新问答';
ALTER TABLE qa_sessions ALTER COLUMN title_source SET DEFAULT 'fallback';

CREATE INDEX qa_messages_session_latest_idx ON qa_messages (session_id, created_at DESC)
  WHERE del_flag = false;
