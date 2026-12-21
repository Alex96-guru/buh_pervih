CREATE TABLE tochka_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES orders(id),
  instruction_purchase_id uuid REFERENCES instruction_purchases(id),
  operation_id text UNIQUE,
  payment_link_id text NOT NULL UNIQUE,
  payment_link text,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  currency char(3) NOT NULL DEFAULT 'RUB' CHECK (currency = 'RUB'),
  status text NOT NULL DEFAULT 'creating' CHECK (status IN ('creating', 'uncertain', 'CREATED', 'APPROVED', 'EXPIRED', 'REFUNDED', 'REFUNDED_PARTIALLY', 'ON-REFUND', 'AUTHORIZED', 'WAIT_FULL_PAYMENT')),
  payment_method text CHECK (payment_method IN ('card', 'sbp')),
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  CHECK ((order_id IS NOT NULL) <> (instruction_purchase_id IS NOT NULL))
);

CREATE UNIQUE INDEX tochka_payments_one_live_order ON tochka_payments(order_id)
  WHERE order_id IS NOT NULL AND status NOT IN ('EXPIRED', 'REFUNDED');
CREATE UNIQUE INDEX tochka_payments_one_live_instruction ON tochka_payments(instruction_purchase_id)
  WHERE instruction_purchase_id IS NOT NULL AND status NOT IN ('EXPIRED', 'REFUNDED');
