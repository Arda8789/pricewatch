/**
 * Ürün sayfasından veri çıkarma. Öncelik sırası: schema.org JSON-LD → microdata → OpenGraph ürün etiketleri.
 * Yalnızca sayfanın kendisinin yapılandırılmış biçimde yayımladığı bilgiler alınır; bulunamayan alan null kalır.
 * Sayfanın SEO özellikleri (başlık, meta, H1, kelime sayısı, görsel sayısı) ve kampanya işaretleri de çıkarılır.
 */
import * as cheerio from "cheerio";
import { stripHtml } from "../lib/text";

type Json = Record<string, unknown>;

export type ExtractedOffer = { seller: string | null; price: number | null; currency: string | null; inStock: boolean | null };
export type ExtractedReview = { id: string; rating: number | null; body: string | null; date: string | null };

export type ExtractedProduct = {
  found: boolean;
  source: "jsonld" | "microdata" | "opengraph" | null;
  title: string | null;
  brand: string | null;
  sku: string | null;
  gtin: string | null;
  mpn: string | null;
  category: string | null;
  description: string | null;
  images: string[];
  price: number | null;
  listPrice: number | null;
  currency: string | null;
  inStock: boolean | null;
  availability: string | null;
  sellerName: string | null;
  offers: ExtractedOffer[];
  offerCount: number | null;
  rating: number | null;
  reviewCount: number | null;
  reviews: ExtractedReview[];
  freeShipping: boolean | null;
};

export type PageSeo = {
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  h2Count: number;
  canonical: string | null;
  noindex: boolean;
  wordCount: number;
  imageCount: number;
  imagesWithoutAlt: number;
  lang: string | null;
  hasJsonLd: boolean;
};

export type CampaignSignal = { type: "free_shipping" | "basket_discount" | "coupon" | "bundle" | "discount" | "seasonal"; text: string; discountPct?: number };

/** "1.299,90", "1,299.90", "1299.9 TL" → sayı */
export function parsePrice(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v !== "string") return null;
  let s = v.replace(/[^\d.,-]/g, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
  else if (lastDot > lastComma && lastComma >= 0) s = s.replace(/,/g, "");
  else if (lastComma >= 0 && lastDot < 0) s = s.replace(",", ".");
  else if (lastDot >= 0 && s.split(".").length > 2) s = s.replace(/\.(?=.*\.)/g, "");
  else if (lastDot >= 0 && /^\d{1,3}\.\d{3}$/.test(s)) s = s.replace(".", ""); // "1.299" binlik ayırıcı
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const asArray = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const text = (v: unknown): string | null => {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number") return String(v);
  if (v && typeof v === "object" && "name" in (v as Json)) return text((v as Json).name);
  return null;
};
const typeIs = (o: Json, t: string) => asArray(o["@type"] as string | string[]).some((x) => String(x).toLowerCase() === t.toLowerCase());

function availabilityInStock(v: unknown): boolean | null {
  const s = text(v);
  if (!s) return null;
  if (/InStock|LimitedAvailability|OnlineOnly|PreSale|InStoreOnly/i.test(s)) return true;
  if (/OutOfStock|SoldOut|Discontinued|PreOrder|BackOrder/i.test(s)) return false;
  return null;
}

function collectJsonLd($: cheerio.CheerioAPI): Json[] {
  const out: Json[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text().trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw.replace(/[\u0000-\u001f]+/g, " "));
      const walk = (n: unknown) => {
        if (Array.isArray(n)) n.forEach(walk);
        else if (n && typeof n === "object") {
          out.push(n as Json);
          if ((n as Json)["@graph"]) walk((n as Json)["@graph"]);
          if ((n as Json).mainEntity) walk((n as Json).mainEntity);
        }
      };
      walk(parsed);
    } catch {
      /* bozuk JSON-LD atlanır */
    }
  });
  return out;
}

function fromJsonLd(nodes: Json[]): Partial<ExtractedProduct> | null {
  const product = nodes.find((n) => typeIs(n, "Product") || typeIs(n, "ProductGroup"));
  if (!product) return null;
  const variants = asArray(product.hasVariant as Json[]);
  const offerNodes: Json[] = [];
  for (const o of asArray(product.offers as Json | Json[])) {
    if (typeIs(o, "AggregateOffer")) {
      offerNodes.push(o);
      offerNodes.push(...asArray(o.offers as Json[]));
    } else offerNodes.push(o);
  }
  if (!offerNodes.length && variants.length) for (const v of variants) offerNodes.push(...asArray(v.offers as Json[]));
  const aggregate = offerNodes.find((o) => typeIs(o, "AggregateOffer"));
  const plain = offerNodes.filter((o) => !typeIs(o, "AggregateOffer"));
  const offers: ExtractedOffer[] = plain.map((o) => ({
    seller: text(o.seller),
    price: parsePrice(o.price ?? (o.priceSpecification as Json | undefined)?.price ?? o.lowPrice),
    currency: text(o.priceCurrency) ?? text((o.priceSpecification as Json | undefined)?.priceCurrency),
    inStock: availabilityInStock(o.availability),
  }));
  const prices = offers.map((o) => o.price).filter((p): p is number => p !== null);
  const main = plain[0] ?? aggregate ?? {};
  // Liste (üstü çizili) fiyat: priceSpecification içinde ListPrice / StrikethroughPrice
  let listPrice: number | null = null;
  for (const o of plain) {
    for (const ps of asArray(o.priceSpecification as Json | Json[])) {
      if (/ListPrice|StrikethroughPrice|MSRP/i.test(String(ps.priceType ?? ""))) listPrice = parsePrice(ps.price) ?? listPrice;
    }
  }
  const price = prices.length ? Math.min(...prices) : parsePrice(aggregate?.lowPrice ?? aggregate?.price);
  const rating = product.aggregateRating as Json | undefined;
  const reviewsRaw = asArray(product.review as Json | Json[]);
  const shipping = plain.flatMap((o) => asArray(o.shippingDetails as Json | Json[]));
  const freeShipping = shipping.length ? shipping.some((s) => {
        const v = (s.shippingRate as Json | undefined)?.value;
        return v !== undefined && v !== null && Number(String(v).replace(",", ".")) === 0;
      }) : null;
  const gtin = text(product.gtin13) ?? text(product.gtin) ?? text(product.gtin14) ?? text(product.gtin12) ?? text(product.gtin8) ?? text(product.isbn);
  return {
    source: "jsonld",
    title: text(product.name),
    brand: text(product.brand) ?? text(product.manufacturer),
    sku: text(product.sku) ?? text(product.productID),
    gtin,
    mpn: text(product.mpn),
    category: text(product.category),
    description: text(product.description) ? stripHtml(text(product.description)).slice(0, 4000) : null,
    images: asArray(product.image as unknown).map((i) => (typeof i === "string" ? i : text((i as Json)?.url ?? (i as Json)?.contentUrl))).filter((x): x is string => !!x),
    price,
    listPrice: listPrice && price && listPrice > price ? listPrice : null,
    currency: text(main.priceCurrency) ?? text(aggregate?.priceCurrency) ?? offers.find((o) => o.currency)?.currency ?? null,
    inStock: offers.length ? offers.some((o) => o.inStock === true) || (offers.every((o) => o.inStock === null) ? null : false) : availabilityInStock(main.availability),
    availability: text(main.availability),
    sellerName: offers[0]?.seller ?? null,
    offers: offers.length > 1 ? offers : [],
    offerCount: Number(aggregate?.offerCount) || (offers.length > 1 ? offers.length : null),
    rating: rating ? Number(rating.ratingValue) || null : null,
    reviewCount: rating ? Number(rating.reviewCount ?? rating.ratingCount) || null : null,
    reviews: reviewsRaw.slice(0, 50).map((r, i) => ({
      id: String(r["@id"] ?? `${text(r.datePublished) ?? ""}-${i}-${(text(r.reviewBody) ?? "").slice(0, 30)}`),
      rating: Number((r.reviewRating as Json | undefined)?.ratingValue) || null,
      body: text(r.reviewBody) ?? text(r.description),
      date: text(r.datePublished),
    })),
    freeShipping,
  };
}

function fromMicrodata($: cheerio.CheerioAPI): Partial<ExtractedProduct> | null {
  const scope = $('[itemtype*="schema.org/Product"]').first();
  if (!scope.length) return null;
  const prop = (name: string) => {
    const el = scope.find(`[itemprop="${name}"]`).first();
    if (!el.length) return null;
    return (el.attr("content") || el.attr("href") || el.text() || "").trim() || null;
  };
  const price = parsePrice(prop("price") ?? prop("lowPrice"));
  return {
    source: "microdata",
    title: prop("name"),
    brand: prop("brand"),
    sku: prop("sku"),
    gtin: prop("gtin13") ?? prop("gtin"),
    mpn: prop("mpn"),
    price,
    currency: prop("priceCurrency"),
    inStock: availabilityInStock(prop("availability")),
    availability: prop("availability"),
    rating: Number(prop("ratingValue")) || null,
    reviewCount: Number(prop("reviewCount") ?? prop("ratingCount")) || null,
    images: [prop("image")].filter((x): x is string => !!x),
  };
}

function fromOpenGraph($: cheerio.CheerioAPI): Partial<ExtractedProduct> | null {
  const meta = (p: string) => $(`meta[property="${p}"], meta[name="${p}"]`).attr("content")?.trim() || null;
  const price = parsePrice(meta("product:price:amount") ?? meta("og:price:amount"));
  if (!price) return null;
  const avail = meta("product:availability") ?? meta("og:availability");
  return {
    source: "opengraph",
    title: meta("og:title"),
    brand: meta("product:brand"),
    price,
    listPrice: parsePrice(meta("product:original_price:amount")),
    currency: meta("product:price:currency") ?? meta("og:price:currency"),
    inStock: avail ? /in ?stock|instock|var|mevcut/i.test(avail) : null,
    availability: avail,
    images: [meta("og:image")].filter((x): x is string => !!x),
  };
}

export function extractProduct(html: string, pageUrl: string): ExtractedProduct {
  const $ = cheerio.load(html);
  const empty: ExtractedProduct = {
    found: false,
    source: null,
    title: null,
    brand: null,
    sku: null,
    gtin: null,
    mpn: null,
    category: null,
    description: null,
    images: [],
    price: null,
    listPrice: null,
    currency: null,
    inStock: null,
    availability: null,
    sellerName: null,
    offers: [],
    offerCount: null,
    rating: null,
    reviewCount: null,
    reviews: [],
    freeShipping: null,
  };
  const ld = fromJsonLd(collectJsonLd($));
  const md = ld ? null : fromMicrodata($);
  const og = fromOpenGraph($);
  const primary = ld ?? md ?? og;
  if (!primary) return empty;
  const merged: ExtractedProduct = { ...empty, ...stripNulls(og ?? {}), ...stripNulls(primary), found: true };
  merged.source = primary.source ?? null;
  // GTIN yalnızca rakamlardan oluşmalı
  if (merged.gtin) merged.gtin = merged.gtin.replace(/\D/g, "") || null;
  merged.images = [...new Set(merged.images.map((i) => absolutize(i, pageUrl)).filter(Boolean) as string[])];
  merged.currency = normalizeCurrency(merged.currency);
  if (!merged.price) merged.found = Boolean(merged.title);
  return merged;
}

function stripNulls<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length))) as Partial<T>;
}

function absolutize(u: string, base: string) {
  try {
    return new URL(u, base).toString();
  } catch {
    return null;
  }
}

export function normalizeCurrency(c: string | null): string | null {
  if (!c) return null;
  const s = c.trim().toUpperCase();
  if (s === "TL" || s === "₺" || s === "YTL") return "TRY";
  return s.slice(0, 3);
}

export function extractSeo(html: string): PageSeo {
  const $ = cheerio.load(html);
  const robots = $('meta[name="robots"]').attr("content") || "";
  const body = $("body").clone();
  body.find("script, style, noscript, nav, footer, header").remove();
  const words = stripHtml(body.html() || "").split(" ").filter(Boolean).length;
  const imgs = $("img");
  return {
    title: $("title").first().text().trim() || null,
    metaDescription: $('meta[name="description"]').attr("content")?.trim() || null,
    h1: $("h1").first().text().replace(/\s+/g, " ").trim() || null,
    h2Count: $("h2").length,
    canonical: $('link[rel="canonical"]').attr("href") || null,
    noindex: /noindex/i.test(robots),
    wordCount: words,
    imageCount: imgs.length,
    imagesWithoutAlt: imgs.filter((_, el) => !($(el).attr("alt") || "").trim()).length,
    lang: $("html").attr("lang") || null,
    hasJsonLd: $('script[type="application/ld+json"]').length > 0,
  };
}

const CAMPAIGN_PATTERNS: { type: CampaignSignal["type"]; re: RegExp }[] = [
  { type: "free_shipping", re: /(ücretsiz kargo|kargo bedava|bedava kargo|free shipping)[^.<\n]{0,60}/i },
  { type: "basket_discount", re: /sepette\s*(?:ek\s*)?%\s?(\d{1,2})\s*(?:ek\s*)?indirim[^.<\n]{0,40}/i },
  { type: "coupon", re: /(kupon(?:\s*kodu)?|indirim kodu)\s*[:：]?\s*([A-Z0-9]{4,15})?[^.<\n]{0,60}/i },
  { type: "bundle", re: /(\d)\s*al\s*(\d)\s*öde|ikincisi\s*%?\s?(\d{1,2})?\s*indirimli[^.<\n]{0,40}/i },
  { type: "seasonal", re: /(efsane cuma|black friday|kara cuma|yılbaşı|11\.11|bayram|okula dönüş|anneler günü|babalar günü)[^.<\n]{0,60}/i },
];

/** Sayfa metnindeki kampanya işaretleri (yalnızca görünür metin; kesin bilgi değil, "sinyal"). */
export function extractCampaignSignals(html: string): CampaignSignal[] {
  const $ = cheerio.load(html);
  $("script, style, noscript").remove();
  const t = $("body").text().replace(/\s+/g, " ").slice(0, 200_000);
  const out: CampaignSignal[] = [];
  for (const p of CAMPAIGN_PATTERNS) {
    const m = t.match(p.re);
    if (m) {
      const sig: CampaignSignal = { type: p.type, text: m[0].trim().slice(0, 140) };
      if (p.type === "basket_discount" && m[1]) sig.discountPct = Number(m[1]);
      out.push(sig);
    }
  }
  return out;
}

/** Sitenin hangi e-ticaret altyapısını kullandığına dair ipuçları. */
export function detectPlatform(html: string): string | null {
  const h = html.slice(0, 400_000);
  if (/myideasoft|ideasoft/i.test(h)) return "IdeaSoft";
  if (/cdn\.shopify\.com|Shopify\.theme/i.test(h)) return "Shopify";
  if (/woocommerce|wp-content\/plugins\/woocommerce/i.test(h)) return "WooCommerce";
  if (/ticimax/i.test(h)) return "Ticimax";
  if (/tsoft|t-soft/i.test(h)) return "T-Soft";
  if (/ikas\.com|ikascdn|cdn\.myikas/i.test(h)) return "İkas";
  if (/catalog\/view\/theme|route=product\/product/i.test(h)) return "OpenCart";
  if (/Magento|mage\/cookies/i.test(h)) return "Magento";
  return null;
}

export function extractLinks(html: string, base: string): string[] {
  const $ = cheerio.load(html);
  const out = new Set<string>();
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript):/i.test(href)) return;
    const abs = absolutize(href, base);
    if (abs) out.add(abs.split("#")[0]);
  });
  return [...out];
}

export function extractLogo(html: string, base: string): string | null {
  const $ = cheerio.load(html);
  const cand =
    $('link[rel="apple-touch-icon"]').attr("href") ||
    $('meta[property="og:logo"]').attr("content") ||
    $('link[rel="icon"][sizes]').attr("href") ||
    $('link[rel="icon"], link[rel="shortcut icon"]').attr("href");
  return cand ? absolutize(cand, base) : null;
}

export function extractSiteName(html: string): string | null {
  const $ = cheerio.load(html);
  return $('meta[property="og:site_name"]').attr("content")?.trim() || $("title").first().text().split(/[|\-–]/)[0].trim() || null;
}

/** Sitemap XML: (sayfalar, alt sitemap'ler) */
export function parseSitemap(xml: string): { urls: string[]; sitemaps: string[] } {
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
  if (/<sitemapindex/i.test(xml)) return { urls: [], sitemaps: locs };
  return { urls: locs, sitemaps: [] };
}

const PRODUCT_PATH = /\/(urun|product|products|p|item|ur)\/|-p-\d+|\/dp\/|\.html?$|-\d{4,}$/i;
export function looksLikeProductUrl(u: string): boolean {
  try {
    const p = new URL(u).pathname;
    if (/\/(kategori|category|collections?|blog|sayfa|page|marka|brand|etiket|tag|sepet|cart|hesap|account|giris|login|iletisim|contact)\b/i.test(p)) return false;
    return PRODUCT_PATH.test(p) || p.split("/").filter(Boolean).length === 1;
  } catch {
    return false;
  }
}
