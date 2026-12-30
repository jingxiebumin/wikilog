CREATE TABLE IF NOT EXISTS resume_image (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton = true),
  storage_key text CHECK (
    storage_key IS NULL OR storage_key ~ '^resume-[0-9]{13}-[0-9a-f]{8}\.(jpg|png|webp)$'
  ),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL
);

INSERT INTO resume_image (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING;
