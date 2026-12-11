/**
 * IdeaSoft adaptörü. Kaynak: https://ideasoft.dev/tr/oauth, https://ideasoft.dev/tr/admin-api,
 * https://ideasoft.dev/tr/store-api (Admin API OpenAPI 3.2.0, OAuth 1.0.0; 2026-12-10'da incelendi).
 *
 * Belgelenmiş davranışlar (docs/IDEASOFT_INTEGRATION.md):
 * - Yetki: GET https://{mağaza}/panel/auth?client_id&redirect_uri&response_type=code&state
 *   İzinler (scope) istekte gönderilmez; mağaza panelindeki API tanımında (Entegrasyonlar → API) sabittir.
 * - Kod 30 saniye geçerlidir. Token: POST https://{mağaza}/oauth/v2/token (form gövdesi).
 * - Access token 24 saat; refresh token 2 ay ve her kullanımda yenilenir (rotate) → yeni refresh token hemen saklanmalı.
 * - Admin API: https://{mağaza}/admin-api/..., "Authorization: Bearer". Liste: limit (en çok 100), page, sort, sinceId,
 *   startUpdatedAt ("yyyy-mm-dd hh:mm:ss"). Sayım: /count → {"total_count": n}.
 * - 429: hız sınırı dinamiktir; üstel bekleme ile tekrar denenir. 4xx tekrar denenmez.
 * - Webhook imzası: base64(HMAC-SHA256(ham gövde, client_secret)), başlık X-Ideashop-Hmac-Sha256.
 * - discountType 1 = yüzde, 0 = "Fiyat": indirim alanı indirimli fiyatın kendisidir (SEOVisi, UstaPazar gözlemi).
 */
import { env } from "../../env";
import { hmacSha256Base64, safeEqual } from "../../lib/crypto";
import {
  IntegrationError,
  type NormalizedBrand,
  type NormalizedCategory,
  type NormalizedProduct,
  type NormalizedReview,
  type NormalizedVariant,
  type PermissionCheck,
  type PlatformAdapter,
  type ProductPage,
  type StoreApi,
  type TokenSet,
} from "../types";

type Json = Record<string, unknown>;

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const refId = (v: unknown): number | null => (v && typeof v === "object" ? num((v as Json).id) : num(v));
const date = (v: unknown): Date | null => {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(v.includes("T") ? v : v.replace(" ", "T") + "+03:00");
  return Number.isNaN(d.getTime()) ? null : d;
};

export function baseUrl(host: string) {
  return `${env().IDEASOFT_SCHEME}://${host}`;
}

/** İndirimli satış fiyatı (bkz. dosya başı notu). */
export function ideasoftSalePrice(price1: number | null, discount: number | null, discountType: number | null): number | null {
  if (price1 === null) return null;
  const d = discount ?? 0;
  if (d > 0) {
    if (discountType === 1) return Math.round(price1 * (1 - d / 100) * 100) / 100;
    // "Fiyat" tipinde girilen değer, vitrinde gösterilen satış fiyatının kendisidir; liste fiyatından yüksek olsa da
    // (UstaPazar'da görüldüğü gibi) mağaza bu fiyattan satar. Her zaman bu değer alınır.
    return d;
  }
  return price1;
}

/** Tarih: IdeaSoft filtreleri "yyyy-mm-dd hh:mm:ss" (mağaza saati, Türkiye) bekler. */
export function ideasoftDateTime(d: Date): string {
  const tr = new Date(d.getTime() + 3 * 3600_000);
  return tr.toISOString().slice(0, 19).replace("T", " ");
}

function currencyOf(p: Json): string | null {
  const c = p.currency;
  if (c && typeof c === "object") {
    const abbr = str((c as Json).abbr) || str((c as Json).label);
    if (!abbr) return null;
    return abbr.toUpperCase() === "TL" ? "TRY" : abbr.toUpperCase();
  }
  return str(c);
}

function imageUrl(u: string | null, host: string): string | null {
  if (!u) return null;
  if (u.startsWith("//")) return "https:" + u;
  if (u.startsWith("/")) return `https://${host}${u}`;
  return u;
}

export function normalizeProduct(p: Json, ctx: { domain: string; apiHost: string }): NormalizedProduct {
  const price = num(p.price1);
  const discount = num(p.discount);
  const discountType = num(p.discountType);
  const stock = num(p.stockAmount);
  const brand = p.brand && typeof p.brand === "object" ? (p.brand as Json) : null;
  const children = Array.isArray(p.children) ? (p.children as Json[]) : [];
  const variants: NormalizedVariant[] = children
    .filter((c) => num(c.id) !== null)
    .map((c) => {
      const vp = num(c.price1);
      return {
        externalId: num(c.id)!,
        name: str(c.fullName) || str(c.name),
        sku: str(c.sku),
        barcode: str(c.barcode),
        price: vp,
        salePrice: ideasoftSalePrice(vp, num(c.discount), num(c.discountType)),
        stockAmount: num(c.stockAmount),
        status: num(c.status) === 0 ? "passive" : "active",
      };
    });
  const images = (Array.isArray(p.images) ? (p.images as Json[]) : [])
    .map((im) => ({
      url: imageUrl(str(im.originalUrl), ctx.apiHost) || "",
      thumbUrl: imageUrl(str(im.thumbUrl), ctx.apiHost),
      alt: str(im.alt),
      sortOrder: num(im.sortOrder),
    }))
    .filter((im) => im.url)
    .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
  const detail = p.detail && typeof p.detail === "object" ? (p.detail as Json) : null;
  const slug = str(p.slug);
  const variantStock = variants.length ? variants.reduce((s, v) => s + (v.stockAmount ?? 0), 0) : null;
  const effectiveStock = variants.length ? variantStock : stock;
  return {
    externalId: num(p.id)!,
    name: str(p.name) || `Ürün ${p.id}`,
    fullName: str(p.fullName),
    slug,
    url: ideasoft.storefrontProductUrl(ctx.domain, slug),
    sku: str(p.sku),
    barcode: str(p.barcode),
    brand: brand && num(brand.id) ? { externalId: num(brand.id)!, name: str(brand.name) || "" } : null,
    categoryExternalIds: (Array.isArray(p.categories) ? (p.categories as unknown[]) : []).map(refId).filter((x): x is number => x !== null),
    price,
    salePrice: ideasoftSalePrice(price, discount, discountType),
    discount,
    discountType,
    buyingPrice: num(p.buyingPrice) || null, // 0 = girilmemiş kabul edilir
    currency: currencyOf(p),
    taxRate: num(p.tax),
    taxIncluded: num(p.taxIncluded) === null ? null : num(p.taxIncluded) === 1,
    stockAmount: effectiveStock,
    inStock: effectiveStock === null ? null : effectiveStock > 0,
    status: num(p.status) === 0 ? "passive" : "active",
    images,
    pageTitle: str(p.pageTitle),
    metaDescription: str(p.metaDescription),
    descriptionHtml: detail ? str(detail.details) : null,
    shortDescription: str(p.shortDetails),
    searchKeywords: str(p.searchKeywords),
    createdAt: date(p.createdAt),
    updatedAt: date(p.updatedAt),
    variants,
    parentExternalId: refId(p.parent),
  };
}

async function tokenRequest(host: string, form: Record<string, string>): Promise<TokenSet> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl(host)}/oauth/v2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new IntegrationError(`IdeaSoft'a ulaşılamadı: ${(e as Error).message}`, 0, "network");
  }
  const text = await res.text();
  let body: Json = {};
  try {
    body = JSON.parse(text);
  } catch {
    /* JSON değil */
  }
  if (!res.ok || !body.access_token) {
    const code = str(body.error) || `HTTP ${res.status}`;
    const desc = str(body.error_description) || "";
    const msg =
      code === "invalid_client"
        ? "Client ID veya Client Secret hatalı."
        : code === "redirect_uri_mismatch"
          ? "Yönlendirme adresi IdeaSoft'taki API kaydıyla aynı değil."
          : code === "invalid_grant"
            ? "Yetki kodu ya da yenileme anahtarı geçersiz veya süresi dolmuş."
            : `Token alınamadı (${code}${desc ? ": " + desc : ""}).`;
    throw new IntegrationError(msg, res.status || 400, res.status >= 500 ? "server" : "auth", text.slice(0, 500));
  }
  const expiresIn = num(body.expires_in) ?? 86400;
  return {
    accessToken: String(body.access_token),
    refreshToken: str(body.refresh_token),
    expiresAt: new Date(Date.now() + expiresIn * 1000),
    // Belge: refresh token 2 ay geçerli, her kullanımda yenilenir.
    refreshExpiresAt: body.refresh_token ? new Date(Date.now() + 60 * 86400_000) : null,
    scopes: str(body.scope),
  };
}

export const ideasoft: PlatformAdapter = {
  key: "ideasoft",
  label: "IdeaSoft",
  authorizeUrl(host, creds, state) {
    const q = new URLSearchParams({ client_id: creds.clientId, response_type: "code", state, redirect_uri: creds.redirectUri });
    return `${baseUrl(host)}/panel/auth?${q.toString()}`;
  },
  exchangeCode(host, creds, code) {
    return tokenRequest(host, {
      grant_type: "authorization_code",
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code,
      redirect_uri: creds.redirectUri,
    });
  },
  refresh(host, creds, refreshToken) {
    return tokenRequest(host, { grant_type: "refresh_token", client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: refreshToken });
  },
  verifyWebhook(rawBody, signature, clientSecret) {
    if (!signature || !clientSecret) return false;
    return safeEqual(hmacSha256Base64(rawBody, clientSecret), signature.trim());
  },
  parseWebhook(body) {
    const topic = Object.keys(body).find((k) => k.includes("/"));
    if (!topic) return null;
    const entity = body[topic] as Json | undefined;
    return { topic, entityId: entity ? num(entity.id) : null, domain: str(body.domain) };
  },
  storefrontProductUrl(domain, slug) {
    // IdeaSoft vitrininde ürün sayfası /urun/<slug> (SEOVisi'de UstaPazar üzerinde doğrulandı).
    return slug ? `https://${domain}/urun/${slug}` : null;
  },
  requiredScopes: [
    { key: "product_read", label: "Ürünleri okuma", required: true },
    { key: "category_read", label: "Kategorileri okuma", required: true },
    { key: "brand_read", label: "Markaları okuma", required: true },
    { key: "product_comment_read", label: "Ürün yorumlarını okuma", required: false },
    { key: "product_update", label: "Ürün güncelleme (onaylı fiyat değişikliği için, isteğe bağlı)", required: false },
  ],
};

// ───────────────────────────── Admin API istemcisi

type TokenProvider = { get(): Promise<string>; forceRefresh(): Promise<string> };

/** Mağaza başına basit jeton kovası: dakikada en çok `perMinute` istek (belgede sabit sınır yok; varsayılan temkinli). */
const buckets = new Map<string, { tokens: number; last: number }>();
async function throttle(key: string, perMinute: number) {
  for (;;) {
    const now = Date.now();
    const b = buckets.get(key) ?? { tokens: Math.min(10, perMinute), last: now };
    b.tokens = Math.min(Math.min(10, perMinute), b.tokens + ((now - b.last) / 60_000) * perMinute);
    b.last = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      buckets.set(key, b);
      return;
    }
    buckets.set(key, b);
    await new Promise((r) => setTimeout(r, Math.ceil(((1 - b.tokens) * 60_000) / perMinute)));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class IdeasoftApi implements StoreApi {
  constructor(
    private host: string,
    private domain: string,
    private tokens: TokenProvider,
    private opts: { perMinute?: number; maxRetries?: number; onRequest?: (path: string, status: number) => void } = {},
  ) {}

  async call<T = unknown>(method: string, path: string, params?: Record<string, string | number | undefined>, body?: unknown, callOpts: { maxRetries?: number; timeoutMs?: number } = {}): Promise<T> {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
    const url = `${baseUrl(this.host)}/admin-api/${path.replace(/^\//, "")}${q.size ? "?" + q.toString() : ""}`;
    const maxRetries = callOpts.maxRetries ?? this.opts.maxRetries ?? 5;
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      await throttle(this.host, this.opts.perMinute ?? Number(process.env.IDEASOFT_MAX_RPM || 240));
      const token = await this.tokens.get();
      let res: Response;
      try {
        res = await fetch(url, {
          method,
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json", "x-ideasoft-locale": "tr" },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(callOpts.timeoutMs ?? 60_000),
        });
      } catch (e) {
        if (attempt < maxRetries) {
          await sleep(Math.min(30_000, 1000 * 2 ** attempt));
          continue;
        }
        throw new IntegrationError(`IdeaSoft'a ulaşılamadı: ${(e as Error).message}`, 0, "network");
      }
      this.opts.onRequest?.(path, res.status);
      if (res.ok) {
        const t = await res.text();
        return (t.trim() ? JSON.parse(t) : null) as T;
      }
      const text = await res.text();
      if (res.status === 401 && !refreshed) {
        // Token süresi dolmuş olabilir: bir kez yenileyip tekrar dene. Yenileme de başarısızsa IntegrationError(auth) yükselir.
        refreshed = true;
        await this.tokens.forceRefresh();
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const ra = num(res.headers.get("retry-after"));
        await sleep(Math.min(120_000, ra !== null ? ra * 1000 : 1500 * 2 ** attempt));
        continue;
      }
      let message = `IdeaSoft isteği başarısız (HTTP ${res.status})`;
      try {
        const j = JSON.parse(text) as Json;
        message = str(j.errorMessage) || str(j.error_description) || message;
      } catch {
        /* */
      }
      const kind =
        res.status === 401 ? "auth" : res.status === 403 ? "permission" : res.status === 404 ? "not_found" : res.status === 429 ? "rate_limit" : res.status >= 500 ? "server" : "validation";
      throw new IntegrationError(message, res.status, kind, text.slice(0, 500));
    }
  }

  async countProducts(opts: { updatedSince?: Date } = {}) {
    const r = await this.call<Json>("GET", "products/count", opts.updatedSince ? { startUpdatedAt: ideasoftDateTime(opts.updatedSince) } : undefined);
    return r && typeof r === "object" ? num(r.total_count) : null;
  }

  async listProducts(opts: { cursor: number | null; updatedSince?: Date; pageSize?: number }): Promise<ProductPage> {
    const limit = Math.min(100, opts.pageSize ?? 100);
    const params: Record<string, string | number | undefined> = { limit, sort: "id" };
    if (opts.cursor) params.sinceId = opts.cursor; // sinceId en az 1 olmalı
    if (opts.updatedSince) params.startUpdatedAt = ideasoftDateTime(opts.updatedSince);
    const rows = (await this.call<Json[]>("GET", "products", params)) ?? [];
    const items = rows.filter((r) => num(r.id) !== null).map((r) => normalizeProduct(r, { domain: this.domain, apiHost: this.host }));
    const maxId = rows.reduce((m, r) => Math.max(m, num(r.id) ?? 0), 0);
    return { items, nextCursor: rows.length < limit || !maxId ? null : maxId };
  }

  private async allPages(path: string, extra: Record<string, string | number> = {}): Promise<Json[]> {
    const out: Json[] = [];
    for (let page = 1; page <= 200; page++) {
      const rows = (await this.call<Json[]>("GET", path, { limit: 100, page, sort: "id", ...extra })) ?? [];
      out.push(...rows);
      if (rows.length < 100) break;
    }
    return out;
  }

  async listCategories(): Promise<NormalizedCategory[]> {
    const rows = await this.allPages("categories");
    return rows
      .filter((r) => num(r.id) !== null)
      .map((r) => ({ externalId: num(r.id)!, name: str(r.name) || "", slug: str(r.slug), parentExternalId: refId(r.parent), status: num(r.status) }));
  }

  async listBrands(): Promise<NormalizedBrand[]> {
    const rows = await this.allPages("brands");
    return rows.filter((r) => num(r.id) !== null).map((r) => ({ externalId: num(r.id)!, name: str(r.name) || "", slug: str(r.slug) }));
  }

  async listReviews(opts: { sinceId?: number; limit?: number }): Promise<NormalizedReview[] | null> {
    try {
      const rows = (await this.call<Json[]>("GET", "product_comments", { limit: opts.limit ?? 100, sort: "id", sinceId: opts.sinceId || undefined })) ?? [];
      return rows.map((r) => ({
        externalId: String(r.id),
        productExternalId: refId(r.product),
        rating: num(r.rank),
        title: str(r.title),
        content: str(r.content),
        status: num(r.status),
        createdAt: date(r.createdAt),
      }));
    } catch (e) {
      if (e instanceof IntegrationError && (e.kind === "permission" || e.kind === "auth" || e.kind === "not_found")) return null;
      throw e;
    }
  }

  async getProductDescription(externalId: number): Promise<string | null> {
    const rows = (await this.call<Json[]>("GET", "product_details", { product: externalId, limit: 5 })) ?? [];
    const own = rows.find((r) => refId(r.product) === externalId) ?? rows[0];
    return own ? str(own.details) : null;
  }

  async checkPermissions(): Promise<PermissionCheck[]> {
    const probe = async (path: string): Promise<boolean | null> => {
      try {
        // Ekranda gösterilen anlık denetim: yeniden deneme yok, kısa zaman aşımı.
        await this.call("GET", path, { limit: 1 }, undefined, { maxRetries: 0, timeoutMs: 10_000 });
        return true;
      } catch (e) {
        if (e instanceof IntegrationError && (e.kind === "permission" || e.status === 401)) return false;
        return null;
      }
    };
    const [p, c, b, r] = await Promise.all([probe("products"), probe("categories"), probe("brands"), probe("product_comments")]);
    return [
      { key: "product_read", label: "Ürünleri okuma", required: true, granted: p },
      { key: "category_read", label: "Kategorileri okuma", required: true, granted: c },
      { key: "brand_read", label: "Markaları okuma", required: true, granted: b },
      { key: "product_comment_read", label: "Ürün yorumlarını okuma", required: false, granted: r, note: "Yorum analizi için" },
    ];
  }

  async updateProductPrice(externalId: number, newSalePrice: number): Promise<void> {
    // Yazma güvenliği (SEOVisi kuralı): önce yeniden oku, yalnızca fiyat alanlarını değiştir, sonra geri okuyup karşılaştır.
    const current = await this.call<Json>("GET", `products/${externalId}`);
    const price1 = num(current.price1);
    if (price1 === null) throw new IntegrationError("Ürün fiyatı okunamadı.", 0, "validation");
    const update: Json = newSalePrice >= price1 ? { price1: newSalePrice, discount: 0, discountType: 1 } : { discount: newSalePrice, discountType: 0 };
    const writable = Object.fromEntries(
      Object.entries(current).filter(([k]) => !["children", "comments", "next", "prev", "updatedAt", "createdAt", "seoSetting", "solvedCount", "seoTotalRuleCount"].includes(k)),
    );
    await this.call("PUT", `products/${externalId}`, undefined, { ...writable, ...update });
    const after = await this.call<Json>("GET", `products/${externalId}`);
    const sale = ideasoftSalePrice(num(after.price1), num(after.discount), num(after.discountType));
    if (sale === null || Math.abs(sale - newSalePrice) > 0.01) throw new IntegrationError("Fiyat yazıldı ancak doğrulanamadı; mağaza panelinden kontrol edin.", 0, "validation");
  }
}
