CREATE TABLE IF NOT EXISTS article_image_uploads (
  storage_key text PRIMARY KEY,
  uploaded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS article_image_uploads_created_at_idx
  ON article_image_uploads (created_at);
