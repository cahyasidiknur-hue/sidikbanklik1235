ALTER TABLE "bank_accounts" ADD COLUMN IF NOT EXISTS "username" text DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS "bank_accounts_username_unique_nonempty"
  ON "bank_accounts" ("username")
  WHERE "username" IS NOT NULL AND "username" <> '';

CREATE UNIQUE INDEX IF NOT EXISTS "bank_accounts_phone_unique_nonempty"
  ON "bank_accounts" ("phone")
  WHERE "phone" IS NOT NULL AND "phone" <> '';
