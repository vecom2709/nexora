CREATE TABLE "price_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"variant_id" uuid NOT NULL,
	"price_cents" integer NOT NULL,
	"valid_from" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "price_history_source_check" CHECK ("price_history"."source" in ('admin', 'pricing', 'feed', 'initial'))
);
--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_variant_id_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "price_history_variant_valid_idx" ON "price_history" USING btree ("variant_id","valid_from");--> statement-breakpoint
-- Erstbefuellung: aktueller Preis jeder Variante ab Migrationszeitpunkt (source 'initial'). Der 30-Tage-Tiefstpreis
-- ist damit erst fuer Preissenkungen ab 30 Tagen nach dieser Migration belegt (siehe src/server/catalog/omnibus.ts).
INSERT INTO "price_history" ("variant_id", "price_cents", "valid_from", "source") SELECT "id", "price_cents", now(), 'initial' FROM "variants";
