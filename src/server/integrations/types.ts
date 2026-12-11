/**
 * Mağaza entegrasyon katmanı: platformdan bağımsız arayüz.
 * Uygulamanın geri kalanı yalnızca bu tipleri görür; IdeaSoft'a özgü alan adları ve adresler
 * `integrations/ideasoft/` dışına çıkmaz. Yeni bir platform (WooCommerce, Shopify, Ticimax, T-Soft, İkas)
 * bu arayüzü uygulayan yeni bir adaptörle eklenir ve `registry.ts` içine yazılır.
 */

export type NormalizedVariant = {
  externalId: number;
  name: string | null;
  sku: string | null;
  barcode: string | null;
  price: number | null;
  salePrice: number | null;
  stockAmount: number | null;
  status: "active" | "passive";
};

export type NormalizedProduct = {
  externalId: number;
  name: string;
  fullName: string | null;
  slug: string | null;
  url: string | null;
  sku: string | null;
  barcode: string | null;
  brand: { externalId: number; name: string } | null;
  categoryExternalIds: number[];
  price: number | null; // liste fiyatı
  salePrice: number | null; // indirim uygulanmış fiyat
  discount: number | null;
  discountType: number | null;
  buyingPrice: number | null; // maliyet (API vermezse null)
  currency: string | null;
  taxRate: number | null;
  taxIncluded: boolean | null;
  stockAmount: number | null;
  inStock: boolean | null;
  status: "active" | "passive";
  images: { url: string; thumbUrl?: string | null; alt?: string | null; sortOrder?: number | null }[];
  pageTitle: string | null;
  metaDescription: string | null;
  descriptionHtml: string | null;
  shortDescription: string | null;
  searchKeywords: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  variants: NormalizedVariant[];
  /** Ürün bir varyantsa ana ürünün numarası (senkronda üst düzey ürün sayılmaz). */
  parentExternalId: number | null;
};

export type NormalizedCategory = { externalId: number; name: string; slug: string | null; parentExternalId: number | null; status: number | null };
export type NormalizedBrand = { externalId: number; name: string; slug: string | null };
export type NormalizedReview = {
  externalId: string;
  productExternalId: number | null;
  rating: number | null;
  title: string | null;
  content: string | null;
  status: number | null;
  createdAt: Date | null;
};

export type TokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  refreshExpiresAt: Date | null;
  scopes: string | null;
};

export type ConnectionCredentials = { clientId: string; clientSecret: string; redirectUri: string };

/** Bir sayfa ürün: sonraki sayfanın imleci yoksa liste bitti. */
export type ProductPage = { items: NormalizedProduct[]; nextCursor: number | null };

export type PermissionCheck = { key: string; label: string; required: boolean; granted: boolean | null; note?: string };

export interface StoreApi {
  countProducts(opts?: { updatedSince?: Date }): Promise<number | null>;
  listProducts(opts: { cursor: number | null; updatedSince?: Date; pageSize?: number }): Promise<ProductPage>;
  listCategories(): Promise<NormalizedCategory[]>;
  listBrands(): Promise<NormalizedBrand[]>;
  /** Mağazanın kendi ürün yorumları; izin yoksa `null`. */
  listReviews(opts: { sinceId?: number; limit?: number }): Promise<NormalizedReview[] | null>;
  getProductDescription(externalId: number): Promise<string | null>;
  checkPermissions(): Promise<PermissionCheck[]>;
  /** Mağazadaki ürün fiyatını güncelle. İlk sürümde yalnızca kullanıcı onayıyla ve açıkça istenirse kullanılır. */
  updateProductPrice?(externalId: number, newSalePrice: number): Promise<void>;
}

export interface PlatformAdapter {
  key: string;
  label: string;
  /** OAuth yetki sayfası adresi. */
  authorizeUrl(host: string, creds: ConnectionCredentials, state: string): string;
  exchangeCode(host: string, creds: ConnectionCredentials, code: string): Promise<TokenSet>;
  refresh(host: string, creds: ConnectionCredentials, refreshToken: string): Promise<TokenSet>;
  /** Webhook imzasını doğrular (ham gövde ile). */
  verifyWebhook(rawBody: string, signature: string | null, clientSecret: string): boolean;
  /** Webhook gövdesinden (konu, varlık numarası) çıkarır. */
  parseWebhook(body: Record<string, unknown>): { topic: string; entityId: number | null; domain: string | null } | null;
  storefrontProductUrl(domain: string, slug: string | null): string | null;
  requiredScopes: { key: string; label: string; required: boolean }[];
}

export class IntegrationError extends Error {
  constructor(
    message: string,
    public status: number,
    public kind: "auth" | "permission" | "rate_limit" | "not_found" | "validation" | "server" | "network",
    public body?: string,
  ) {
    super(message);
  }
}
