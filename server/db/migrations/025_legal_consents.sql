CREATE TABLE legal_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  order_id uuid REFERENCES orders(id) ON DELETE CASCADE,
  instruction_purchase_id uuid REFERENCES instruction_purchases(id) ON DELETE CASCADE,
  consent_type text NOT NULL CHECK (consent_type IN ('personal_data', 'public_offer')),
  document_version text NOT NULL CHECK (length(document_version) BETWEEN 1 AND 64),
  document_url text NOT NULL CHECK (length(document_url) BETWEEN 1 AND 2048),
  purpose text NOT NULL CHECK (purpose IN ('registration', 'order', 'instruction_purchase', 'instruction_recovery')),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT legal_consents_subject_check CHECK (
    (purpose = 'registration' AND user_id IS NOT NULL AND order_id IS NULL AND instruction_purchase_id IS NULL AND consent_type = 'personal_data') OR
    (purpose = 'order' AND user_id IS NOT NULL AND order_id IS NOT NULL AND instruction_purchase_id IS NULL) OR
    (purpose IN ('instruction_purchase', 'instruction_recovery') AND instruction_purchase_id IS NOT NULL AND order_id IS NULL)
  ),
  CONSTRAINT legal_consents_recovery_type_check CHECK (purpose <> 'instruction_recovery' OR consent_type = 'personal_data')
);

CREATE INDEX legal_consents_user_idx ON legal_consents (user_id, accepted_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX legal_consents_order_idx ON legal_consents (order_id, accepted_at DESC) WHERE order_id IS NOT NULL;
CREATE INDEX legal_consents_purchase_idx ON legal_consents (instruction_purchase_id, accepted_at DESC) WHERE instruction_purchase_id IS NOT NULL;
