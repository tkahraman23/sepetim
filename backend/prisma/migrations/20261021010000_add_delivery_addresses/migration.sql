BEGIN;

CREATE TABLE "addresses" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "title" VARCHAR(40) NOT NULL,
    "recipient_name" VARCHAR(100) NOT NULL,
    "phone" VARCHAR(24) NOT NULL,
    "city" VARCHAR(80) NOT NULL,
    "district" VARCHAR(80) NOT NULL,
    "neighborhood" VARCHAR(100) NOT NULL,
    "address_line" VARCHAR(500) NOT NULL,
    "postal_code" VARCHAR(5),
    "is_selected" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "addresses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "addresses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "addresses_user_id_idx" ON "addresses"("user_id");

-- Keep at most one selected address per account, including concurrent requests.
CREATE UNIQUE INDEX "addresses_one_selected_per_user"
    ON "addresses" ("user_id") WHERE "is_selected" = true;

COMMIT;
