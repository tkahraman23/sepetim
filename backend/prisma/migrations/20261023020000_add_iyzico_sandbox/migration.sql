BEGIN;
CREATE TYPE "PaymentMethod" AS ENUM ('SIMULATION', 'IYZICO_SANDBOX');
CREATE TYPE "IyzicoCheckoutStatus" AS ENUM ('INITIALIZING', 'READY', 'UNKNOWN', 'COMPLETED');
ALTER TABLE "payments" ADD COLUMN "method" "PaymentMethod" NOT NULL DEFAULT 'SIMULATION';
ALTER TABLE "payments" ADD COLUMN "provider_payment_id" VARCHAR(100);
CREATE UNIQUE INDEX "payments_provider_payment_id_key" ON "payments"("provider_payment_id");
CREATE TABLE "iyzico_checkouts" (
 "id" UUID NOT NULL,
 "order_id" UUID NOT NULL,
 "idempotency_key" UUID NOT NULL,
 "status" "IyzicoCheckoutStatus" NOT NULL DEFAULT 'INITIALIZING',
 "token" VARCHAR(256),
 "payment_page_url" TEXT,
 "expires_at" TIMESTAMPTZ(3),
 "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "iyzico_checkouts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "iyzico_checkouts_order_id_key" ON "iyzico_checkouts"("order_id");
CREATE UNIQUE INDEX "iyzico_checkouts_token_key" ON "iyzico_checkouts"("token");
ALTER TABLE "iyzico_checkouts" ADD CONSTRAINT "iyzico_checkouts_order_id_fkey"
 FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;
