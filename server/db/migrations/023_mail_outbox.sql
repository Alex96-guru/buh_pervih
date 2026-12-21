CREATE TABLE mail_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('new_order', 'order_status')),
  status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  leased_until timestamptz
);

CREATE INDEX mail_outbox_pending_idx ON mail_outbox (next_attempt_at, created_at)
  WHERE sent_at IS NULL;

CREATE FUNCTION queue_order_mail() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO mail_outbox (order_id, kind) VALUES (NEW.id, 'new_order');
  ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO mail_outbox (order_id, kind, status)
      VALUES (NEW.id, 'order_status', NEW.status);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER orders_queue_mail
  AFTER INSERT OR UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION queue_order_mail();
