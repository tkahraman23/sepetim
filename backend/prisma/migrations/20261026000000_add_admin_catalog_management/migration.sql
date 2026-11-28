BEGIN;
ALTER TABLE "order_items" ADD COLUMN "unit_cost" DECIMAL(10,2);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_unit_cost_nonnegative" CHECK ("unit_cost" IS NULL OR "unit_cost" >= 0);
CREATE TABLE "stock_receipts" (
 "id" UUID NOT NULL,
 "product_id" INTEGER NOT NULL,
 "product_name" VARCHAR(150) NOT NULL,
 "product_slug" VARCHAR(180) NOT NULL,
 "quantity" INTEGER NOT NULL,
 "unit_cost" DECIMAL(10,2) NOT NULL,
 "total_cost" DECIMAL(24,2) NOT NULL,
 "stock_before" INTEGER NOT NULL,
 "stock_after" INTEGER NOT NULL,
 "supplier" VARCHAR(150),
 "note" VARCHAR(500),
 "created_by_id" INTEGER,
 "created_by_name" VARCHAR(100) NOT NULL,
 "idempotency_key" UUID NOT NULL,
 "request_hash" CHAR(64) NOT NULL,
 "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "stock_receipts_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "stock_receipts_quantity_positive" CHECK ("quantity" > 0),
 CONSTRAINT "stock_receipts_cost_nonnegative" CHECK ("unit_cost" >= 0),
 CONSTRAINT "stock_receipts_total_exact" CHECK ("total_cost" = "unit_cost" * "quantity"),
 CONSTRAINT "stock_receipts_stock_exact" CHECK ("stock_before" >= 0 AND "stock_after"::bigint = "stock_before"::bigint + "quantity"::bigint)
);
CREATE UNIQUE INDEX "stock_receipts_created_by_id_idempotency_key_key" ON "stock_receipts"("created_by_id","idempotency_key");
CREATE INDEX "stock_receipts_product_id_created_at_idx" ON "stock_receipts"("product_id","created_at");
CREATE INDEX "stock_receipts_created_at_idx" ON "stock_receipts"("created_at");
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
COMMIT;
