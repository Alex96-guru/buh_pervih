CREATE TABLE instruction_recovery_tokens (
  token_hash text PRIMARY KEY,
  purchase_id uuid NOT NULL REFERENCES instruction_purchases(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX instruction_recovery_purchase_idx ON instruction_recovery_tokens (purchase_id);
