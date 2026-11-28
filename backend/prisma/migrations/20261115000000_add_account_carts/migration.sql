CREATE TABLE "carts" (
  "user_id" INTEGER PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "version" BIGINT NOT NULL DEFAULT 0 CHECK ("version" >= 0),
  "legacy_imported" BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE "cart_items" (
  "user_id" INTEGER NOT NULL REFERENCES "carts"("user_id") ON DELETE CASCADE ON UPDATE CASCADE,
  "product_id" INTEGER NOT NULL REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
  PRIMARY KEY ("user_id", "product_id")
);
CREATE INDEX "cart_items_product_id_idx" ON "cart_items"("product_id");
CREATE TABLE "cart_operations" (
  "user_id" INTEGER NOT NULL REFERENCES "carts"("user_id") ON DELETE CASCADE ON UPDATE CASCADE,
  "operation_id" UUID NOT NULL,
  "request_hash" CHAR(64) NOT NULL,
  PRIMARY KEY ("user_id", "operation_id")
);
