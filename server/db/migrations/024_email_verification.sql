-- Existing accounts keep their current access. Only registrations made after this
-- migration explicitly require email verification before a session is issued.
ALTER TABLE users ADD COLUMN email_verification_required_at timestamptz;
