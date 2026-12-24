-- Self-host only: CloudBase PG 17.11 ships a platform-managed `storage` schema
-- (buckets/objects) that the 37 migrations read for readiness and media
-- corroboration. Recreate the minimal compatible subset before migrations run.
-- Runs after 00-auth.sql and before 10-apply-migrations.sh.
CREATE SCHEMA storage;

CREATE TABLE storage.buckets (
  id text PRIMARY KEY,
  name text NOT NULL,
  public boolean NOT NULL DEFAULT false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE storage.objects (
  id text PRIMARY KEY,
  bucket_id text NOT NULL,
  name text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  version text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bucket_id, name)
);

ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

-- Mirrors the confirmed production bucket (private, 18 MiB cap, six MIME types).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('card-business-private', 'card-business-private', false, 18874368,
  ARRAY['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime']);

GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
GRANT SELECT ON storage.buckets, storage.objects TO service_role;
