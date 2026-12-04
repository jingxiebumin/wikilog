-- Extend the existing singleton settings row without removing legacy columns.
ALTER TABLE ai_qa_settings
  ADD COLUMN IF NOT EXISTS default_thinking_mode text NOT NULL DEFAULT 'disabled',
  ADD COLUMN IF NOT EXISTS diagnostic_logging_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE ai_qa_settings
  DROP CONSTRAINT IF EXISTS ai_qa_settings_default_thinking_mode_check;
ALTER TABLE ai_qa_settings
  ADD CONSTRAINT ai_qa_settings_default_thinking_mode_check
  CHECK (default_thinking_mode IN ('disabled', 'enabled'));

ALTER TABLE qa_sessions
  ADD COLUMN IF NOT EXISTS thinking_mode text NOT NULL DEFAULT 'disabled';
ALTER TABLE qa_sessions
  DROP CONSTRAINT IF EXISTS qa_sessions_thinking_mode_check;
ALTER TABLE qa_sessions
  ADD CONSTRAINT qa_sessions_thinking_mode_check
  CHECK (thinking_mode IN ('disabled', 'enabled'));

ALTER TABLE qa_messages
  ADD COLUMN IF NOT EXISTS thinking_mode text NOT NULL DEFAULT 'disabled';
ALTER TABLE qa_messages
  DROP CONSTRAINT IF EXISTS qa_messages_thinking_mode_check;
ALTER TABLE qa_messages
  ADD CONSTRAINT qa_messages_thinking_mode_check
  CHECK (thinking_mode IN ('disabled', 'enabled'));
