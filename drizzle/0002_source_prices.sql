ALTER TABLE "product_variants" ADD COLUMN "source_price" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "source_sale_price" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "store_products" ADD COLUMN "source_currency" text;--> statement-breakpoint
ALTER TABLE "store_products" ADD COLUMN "source_price" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "store_products" ADD COLUMN "source_sale_price" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "store_products" ADD COLUMN "source_buying_price" numeric(14, 2);--> statement-breakpoint
-- Var olan ürünlerde ham değerleri doldur; "Fiyat" tipindeki indirim her zaman satış fiyatıdır.
UPDATE "store_products" SET
  "source_currency" = "currency",
  "source_price" = "price",
  "source_buying_price" = "buying_price",
  "source_sale_price" = CASE
    WHEN "price" IS NULL THEN NULL
    WHEN coalesce("discount", 0) > 0 AND "discount_type" = 1 THEN round(("price" * (1 - "discount" / 100))::numeric, 2)
    WHEN coalesce("discount", 0) > 0 THEN round("discount"::numeric, 2)
    ELSE "price"
  END,
  "content_hash" = NULL;
--> statement-breakpoint
UPDATE "product_variants" SET "source_price" = "price", "source_sale_price" = "sale_price";
