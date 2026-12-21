ALTER TABLE tochka_payments DROP CONSTRAINT tochka_payments_status_check;
ALTER TABLE tochka_payments ADD CONSTRAINT tochka_payments_status_check
  CHECK (status IN ('creating', 'uncertain', 'CREATED', 'APPROVED', 'EXPIRED', 'REFUNDED',
    'REFUNDED_PARTIALLY', 'ON-REFUND', 'AUTHORIZED', 'WAIT_FULL_PAYMENT', 'abandoned'));
DROP INDEX tochka_payments_one_live_order;
CREATE UNIQUE INDEX tochka_payments_one_live_order ON tochka_payments(order_id)
  WHERE order_id IS NOT NULL AND status NOT IN ('EXPIRED', 'REFUNDED', 'abandoned');
DROP INDEX tochka_payments_one_live_instruction;
CREATE UNIQUE INDEX tochka_payments_one_live_instruction ON tochka_payments(instruction_purchase_id)
  WHERE instruction_purchase_id IS NOT NULL AND status NOT IN ('EXPIRED', 'REFUNDED', 'abandoned');
