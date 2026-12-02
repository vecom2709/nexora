ALTER TABLE "bank_imports" ADD COLUMN "closing_balance_cents" integer;--> statement-breakpoint
ALTER TABLE "bank_imports" ADD COLUMN "closing_balance_date" date;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "reversal_of_id" uuid;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "correction_reason" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "image_rights" "image_rights" DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_reversal_of_id_ledger_entries_id_fk" FOREIGN KEY ("reversal_of_id") REFERENCES "public"."ledger_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_reversal_of_uq" ON "ledger_entries" USING btree ("reversal_of_id");--> statement-breakpoint
-- Altbestand: Stornobuchungen (dedupe_key "reversal:<id>") mit der stornierten Buchung verknuepfen.
UPDATE "ledger_entries" AS r SET "reversal_of_id" = o."id"
FROM "ledger_entries" AS o
WHERE r."dedupe_key" LIKE 'reversal:%'
  AND r."reversal_of_id" IS NULL
  AND substring(r."dedupe_key" from 10) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  AND o."id" = substring(r."dedupe_key" from 10)::uuid;--> statement-breakpoint
-- Revisionssicherheit: Journalbuchungen sind unveraenderlich (Korrektur nur per Storno-/Gegenbuchung).
CREATE OR REPLACE FUNCTION "ledger_entries_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries ist unveraenderlich: % nicht erlaubt (Korrektur nur per Storno)', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "ledger_entries_no_update_delete" BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "ledger_entries_immutable"();--> statement-breakpoint
CREATE TRIGGER "ledger_entries_no_truncate" BEFORE TRUNCATE ON "ledger_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "ledger_entries_immutable"();--> statement-breakpoint
-- Schlusssalden bisheriger Importe aus dem Ereignisprotokoll uebernehmen (control_events "bank.statement_balance").
UPDATE "bank_imports" AS b SET
  "closing_balance_cents" = (e."data"->>'balanceCents')::integer,
  "closing_balance_date" = (e."data"->>'date')::date
FROM "control_events" AS e
WHERE e."kind" = 'bank.statement_balance'
  AND e."data"->>'importId' = b."id"::text
  AND b."closing_balance_cents" IS NULL
  AND e."data"->>'balanceCents' ~ '^-?[0-9]{1,9}$'
  AND e."data"->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';--> statement-breakpoint
-- Manuelle Freigaben von Lieferantenbestellungen aus dem Ereignisprotokoll uebernehmen (juengste Freigabe je PO).
UPDATE "purchase_orders" AS p SET "approved_by" = a."actor_id", "approved_at" = a."created_at"
FROM (
  SELECT DISTINCT ON (e."entity_id") e."entity_id", e."actor_id", e."created_at"
  FROM "control_events" AS e
  WHERE e."kind" = 'purchase_order.approved' AND e."entity" = 'purchase_order'
  ORDER BY e."entity_id", e."created_at" DESC
) AS a
WHERE a."entity_id" = p."id"::text
  AND p."approved_at" IS NULL
  AND (a."actor_id" IS NULL OR EXISTS (SELECT 1 FROM "users" AS u WHERE u."id" = a."actor_id"));--> statement-breakpoint
-- Bildrechte je Produkt aus settings "compliance.image_rights" (Map productId -> Rechte) uebernehmen.
UPDATE "products" AS p SET "image_rights" = (s."value"->>(p."id"::text))::"image_rights"
FROM "settings" AS s
WHERE s."key" = 'compliance.image_rights'
  AND jsonb_typeof(s."value") = 'object'
  AND s."value"->>(p."id"::text) IN ('unknown', 'supplier_licensed', 'own');
