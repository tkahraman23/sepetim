BEGIN;

CREATE TYPE "PaymentOutcome" AS ENUM ('APPROVED', 'DECLINED');

CREATE TABLE "payments" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "idempotency_key" UUID NOT NULL,
  "outcome" "PaymentOutcome" NOT NULL,
  "amount" DECIMAL(24,2) NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "processed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payments_amount_nonnegative" CHECK ("amount" >= 0),
  CONSTRAINT "payments_currency_try" CHECK ("currency" = 'TRY')
);

CREATE UNIQUE INDEX "payments_order_id_key" ON "payments"("order_id");
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey"
  FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
