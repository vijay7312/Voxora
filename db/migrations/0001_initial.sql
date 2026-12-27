CREATE TABLE IF NOT EXISTS students (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  phone text NOT NULL,
  phone_normalized char(10) NOT NULL UNIQUE,
  class_name text NOT NULL DEFAULT '',
  parent_name text NOT NULL DEFAULT '',
  source_list text NOT NULL,
  call_status text NOT NULL DEFAULT 'Not called'
    CHECK (call_status IN ('Completed', 'Pending', 'Unanswered', 'Failed', 'Busy', 'Not called')),
  interest text NOT NULL DEFAULT 'Undetermined'
    CHECK (interest IN ('Willing', 'Not willing', 'Follow-up', 'Undetermined')),
  strength text NOT NULL DEFAULT '—'
    CHECK (strength IN ('Strong', 'Medium', 'Weak', '—')),
  last_call_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  summary text NOT NULL DEFAULT '',
  questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  concerns jsonb NOT NULL DEFAULT '[]'::jsonb,
  callback text,
  follow_up_reason text,
  follow_up_status text NOT NULL DEFAULT 'Open'
    CHECK (follow_up_status IN ('Open', 'Scheduled', 'Completed')),
  opted_out boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS students_source_list_idx ON students (source_list);
CREATE INDEX IF NOT EXISTS students_interest_idx ON students (interest);
CREATE INDEX IF NOT EXISTS students_created_at_idx ON students (created_at DESC);

CREATE TABLE IF NOT EXISTS student_uploads (
  id uuid PRIMARY KEY,
  file_name text NOT NULL CHECK (length(trim(file_name)) BETWEEN 1 AND 255),
  total_count integer NOT NULL CHECK (total_count >= 0),
  imported_count integer NOT NULL CHECK (imported_count >= 0),
  skipped_count integer NOT NULL CHECK (skipped_count >= 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS student_uploads_created_at_idx ON student_uploads (created_at DESC);

CREATE TABLE IF NOT EXISTS campaigns (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  list_name text NOT NULL,
  status text NOT NULL DEFAULT 'Draft' CHECK (status = 'Draft'),
  total integer NOT NULL CHECK (total >= 0),
  retries integer NOT NULL DEFAULT 2 CHECK (retries BETWEEN 0 AND 3),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, list_name)
);

CREATE INDEX IF NOT EXISTS campaigns_created_at_idx ON campaigns (created_at DESC);

CREATE TABLE IF NOT EXISTS call_records (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  campaign_id uuid REFERENCES campaigns (id) ON DELETE SET NULL,
  attempt_number integer NOT NULL CHECK (attempt_number >= 1),
  called_at timestamptz NOT NULL,
  duration_seconds integer CHECK (duration_seconds >= 0),
  outcome text NOT NULL
    CHECK (outcome IN ('Completed', 'Unanswered', 'Failed', 'Busy')),
  summary text NOT NULL DEFAULT '',
  transcript text,
  recording_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, student_id, attempt_number)
);

CREATE INDEX IF NOT EXISTS call_records_student_called_at_idx
  ON call_records (student_id, called_at DESC);
CREATE INDEX IF NOT EXISTS call_records_campaign_idx ON call_records (campaign_id);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
