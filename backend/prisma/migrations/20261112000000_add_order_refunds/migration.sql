ALTER TYPE "OrderStatus" ADD VALUE 'REFUNDED';

ALTER TABLE "orders"
    ADD COLUMN "refund_requested_at" TIMESTAMPTZ(3),
    ADD COLUMN "refunded_at" TIMESTAMPTZ(3),
    ADD CONSTRAINT "orders_refund_dates_check"
        CHECK ("refunded_at" IS NULL OR
            ("refund_requested_at" IS NOT NULL AND "refunded_at" >= "refund_requested_at"));
