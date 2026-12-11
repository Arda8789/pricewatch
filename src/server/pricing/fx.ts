/**
 * Sabit kur çevrimi. IdeaSoft'ta yabancı para ile girilen fiyatlar mağaza ayarlarındaki sabit kurla mağaza para
 * birimine (TL) çevrilir. Vitrinde gösterilen fiyat budur; rakip karşılaştırması da bu değerle yapılır.
 * KDV hariç girilmiş fiyatlara KDV eklenir (vitrin KDV dahil gösterir). Maliyete yalnızca kur uygulanır.
 */
import { pool } from "../db";
import type { StoreSettings } from "../db/schema";

export type Fx = { storeCurrency: string; rates: Record<string, number> };

export function fxOf(store: { currency: string; settings: StoreSettings }): Fx {
  return { storeCurrency: store.currency || "TRY", rates: store.settings?.fxRates ?? {} };
}

/** 1 birim `currency` kaç mağaza para birimi; bilinmiyorsa null. */
export function rateFor(fx: Fx, currency: string | null): number | null {
  if (!currency || currency === fx.storeCurrency) return 1;
  const r = fx.rates[currency];
  return r && r > 0 ? r : null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function convertPrices(
  fx: Fx,
  p: { currency: string | null; price: number | null; salePrice: number | null; buyingPrice: number | null; taxIncluded: boolean | null; taxRate: number | null },
) {
  const rate = rateFor(fx, p.currency);
  if (rate === null) return { currency: p.currency, price: p.price, salePrice: p.salePrice, buyingPrice: p.buyingPrice, rate: null as number | null };
  const tax = p.taxIncluded === false && p.taxRate ? 1 + p.taxRate / 100 : 1;
  const conv = (v: number | null, withTax: boolean) => (v === null ? null : round2(v * rate * (withTax ? tax : 1)));
  return { currency: fx.storeCurrency, price: conv(p.price, true), salePrice: conv(p.salePrice, true), buyingPrice: conv(p.buyingPrice, false), rate };
}

/**
 * Kur değişince mevcut ürünleri ham değerlerinden yeniden hesaplar. Satış fiyatı değişen ürünlere fiyat geçmişi
 * satırı eklenir (grafikler tutarlı kalsın). Kuru olmayan para birimindeki ürünler kendi para biriminde kalır.
 */
export async function applyFx(storeId: string, fx: Fx) {
  const cases = Object.entries(fx.rates)
    .filter(([c, r]) => /^[A-Z]{3}$/.test(c) && r > 0)
    .map(([c, r]) => `WHEN p.source_currency = '${c}' THEN ${Number(r)}`)
    .join(" ");
  const factor = `(CASE WHEN p.source_currency IS NULL OR p.source_currency = $2 THEN 1 ${cases} ELSE NULL END)`;
  const tax = `(CASE WHEN p.tax_included = false THEN 1 + coalesce(p.tax_rate, 0) / 100.0 ELSE 1 END)`;
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const changed = await client.query(
      `WITH calc AS (
         SELECT p.id, ${factor} AS f, ${tax} AS t FROM store_products p WHERE p.store_id = $1
       ), upd AS (
         UPDATE store_products p SET
           price = CASE WHEN c.f IS NULL THEN p.source_price ELSE round(p.source_price * c.f * c.t, 2) END,
           sale_price = CASE WHEN c.f IS NULL THEN p.source_sale_price ELSE round(p.source_sale_price * c.f * c.t, 2) END,
           buying_price = CASE WHEN c.f IS NULL THEN p.source_buying_price ELSE round(p.source_buying_price * c.f, 2) END,
           currency = CASE WHEN c.f IS NULL THEN p.source_currency ELSE $2 END
         FROM calc c, store_products old
         WHERE p.id = c.id AND old.id = p.id AND p.source_price IS NOT NULL
         RETURNING p.id, p.price, p.sale_price, p.currency, old.sale_price AS old_sale
       )
       INSERT INTO price_history (store_id, store_product_id, price, list_price, currency)
       SELECT $1, id, sale_price, price, currency FROM upd WHERE sale_price IS NOT NULL AND sale_price IS DISTINCT FROM old_sale
       RETURNING store_product_id`,
      [storeId, fx.storeCurrency],
    );
    await client.query(
      `UPDATE product_variants v SET
         price = CASE WHEN c.f IS NULL THEN v.source_price ELSE round(v.source_price * c.f * c.t, 2) END,
         sale_price = CASE WHEN c.f IS NULL THEN v.source_sale_price ELSE round(v.source_sale_price * c.f * c.t, 2) END
       FROM (SELECT p.id, ${factor} AS f, ${tax} AS t FROM store_products p WHERE p.store_id = $1) c
       WHERE v.product_id = c.id AND v.store_id = $1 AND v.source_price IS NOT NULL`,
      [storeId, fx.storeCurrency],
    );
    await client.query("COMMIT");
    return { repriced: changed.rowCount ?? 0 };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

