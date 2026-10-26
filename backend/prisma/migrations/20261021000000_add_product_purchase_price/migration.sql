BEGIN;

ALTER TABLE "products"
    ADD COLUMN "purchase_price" DECIMAL(10,2),
    ADD CONSTRAINT "products_purchase_price_nonnegative"
        CHECK ("purchase_price" >= 0);

COMMIT;
