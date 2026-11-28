ALTER TABLE "payments"
    ADD COLUMN "demo_out_for_delivery_at" TIMESTAMPTZ(3),
    ADD COLUMN "demo_delivered_at" TIMESTAMPTZ(3);
