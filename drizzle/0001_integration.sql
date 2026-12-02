ALTER TABLE "order_items" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cart_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_order_sales_doc_uq" ON "invoices" USING btree ("order_id") WHERE "invoices"."type" in ('invoice', 'receipt');--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_refund_credit_note_uq" ON "invoices" USING btree ("refund_id") WHERE "invoices"."type" = 'credit_note';--> statement-breakpoint
CREATE INDEX "orders_cart_idx" ON "orders" USING btree ("cart_id");