ALTER TABLE campaigns
  ADD COLUMN IF NOT EXISTS call_limit integer;

UPDATE campaigns
SET call_limit = total
WHERE call_limit IS NULL;

ALTER TABLE campaigns
  ALTER COLUMN call_limit SET NOT NULL,
  ALTER COLUMN call_limit SET DEFAULT 300;

ALTER TABLE campaigns
  DROP CONSTRAINT IF EXISTS campaigns_call_limit_positive;

ALTER TABLE campaigns
  ADD CONSTRAINT campaigns_call_limit_positive CHECK (call_limit > 0);
