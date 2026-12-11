/**
 * PriceWatch veritabanı şeması (PostgreSQL, Drizzle ORM).
 *
 * Çok kiracılı (multi-tenant) yapı: mağazaya ait her tablo `store_id` taşır ve bütün sorgular
 * `src/server/tenancy.ts` içindeki erişim denetiminden geçen bir store_id ile yapılır.
 * Ayrıntılı açıklama: docs/DATABASE_SCHEMA.md
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const money = (name: string) => numeric(name, { precision: 14, scale: 2, mode: "number" });
const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => ts("created_at").notNull().defaultNow();

// ───────────────────────────── Kullanıcılar ve organizasyonlar

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  createdAt: createdAt(),
  lastLoginAt: ts("last_login_at"),
});

export const sessions = pgTable(
  "sessions",
  {
    // Çerezdeki rastgele anahtarın SHA-256 özeti; anahtarın kendisi veritabanında tutulmaz.
    id: text("id").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    csrfToken: text("csrf_token").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: createdAt(),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const organizations = pgTable("organizations", {
  id: id(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  "memberships",
  {
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("owner"), // owner | admin | member
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] })],
);

export const userPreferences = pgTable("user_preferences", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  theme: text("theme").notNull().default("system"), // system | light | dark
  sidebarCollapsed: boolean("sidebar_collapsed").notNull().default(true), // true = ikon şeridi (varsayılan görünüm)
  activeStoreId: uuid("active_store_id"),
  notificationPrefs: jsonb("notification_prefs").$type<Record<string, boolean>>().notNull().default({}),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

// ───────────────────────────── Mağazalar ve entegrasyonlar

export type StoreSettings = {
  targetMarginPct?: number | null; // hedef kâr marjı (%)
  minMarginPct?: number | null; // altına inilmeyecek marj (%)
  pricingStrategy?: "profit" | "balanced" | "competitive";
  scanIntervalHours?: number; // rakip tarama sıklığı
  syncIntervalHours?: number; // mağaza ürün senkronu sıklığı
  // Sabit döviz kurları (1 birim = X mağaza para birimi), ör. { EUR: 55 }. IdeaSoft'ta yabancı para ile girilen
  // fiyatlar bu kurla mağaza para birimine (TL) çevrilir; çevrilemeyen fiyat kendi para biriminde kalır.
  fxRates?: Record<string, number>;
};

export const stores = pgTable(
  "stores",
  {
    id: id(),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    domain: text("domain").notNull(), // ör. ustapazar.com (yalın alan adı)
    platform: text("platform").notNull().default("ideasoft"),
    logoUrl: text("logo_url"),
    status: text("status").notNull().default("setup"), // setup | connected | disconnected | error
    currency: text("currency").notNull().default("TRY"),
    settings: jsonb("settings").$type<StoreSettings>().notNull().default({}),
    onboardingCompletedAt: ts("onboarding_completed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("stores_org_idx").on(t.orgId), uniqueIndex("stores_org_domain_uq").on(t.orgId, t.domain)],
);

export const storeIntegrations = pgTable("store_integrations", {
  id: id(),
  storeId: uuid("store_id").notNull().unique().references(() => stores.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  apiHost: text("api_host").notNull(), // OAuth ve API'nin gideceği alan adı
  // Mağazanın kendi API kaydı (Entegrasyonlar → API). Boşsa sunucunun ortak uygulama anahtarı kullanılır.
  clientId: text("client_id"),
  clientSecretEnc: text("client_secret_enc"),
  accessTokenEnc: text("access_token_enc"),
  refreshTokenEnc: text("refresh_token_enc"),
  tokenExpiresAt: ts("token_expires_at"),
  refreshExpiresAt: ts("refresh_expires_at"),
  scopes: text("scopes"),
  status: text("status").notNull().default("pending"), // pending | connected | expired | revoked | error
  lastError: text("last_error"),
  connectedAt: ts("connected_at"),
  lastSyncAt: ts("last_sync_at"),
  lastFullSyncAt: ts("last_full_sync_at"),
  syncCursor: jsonb("sync_cursor").$type<{ updatedSince?: string }>().notNull().default({}),
  createdAt: createdAt(),
});

export const oauthStates = pgTable("oauth_states", {
  state: text("state").primaryKey(),
  storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});

// ───────────────────────────── Mağaza kataloğu

export const categories = pgTable(
  "categories",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    externalId: bigint("external_id", { mode: "number" }).notNull(),
    parentExternalId: bigint("parent_external_id", { mode: "number" }),
    name: text("name").notNull(),
    slug: text("slug"),
    path: text("path"),
    status: integer("status"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("categories_store_ext_uq").on(t.storeId, t.externalId)],
);

export const brands = pgTable(
  "brands",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    externalId: bigint("external_id", { mode: "number" }).notNull(),
    name: text("name").notNull(),
    slug: text("slug"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("brands_store_ext_uq").on(t.storeId, t.externalId)],
);

export type ProductImage = { url: string; thumbUrl?: string | null; alt?: string | null; sortOrder?: number | null };

export const storeProducts = pgTable(
  "store_products",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    externalId: bigint("external_id", { mode: "number" }).notNull(),
    name: text("name").notNull(),
    fullName: text("full_name"),
    slug: text("slug"),
    url: text("url"),
    sku: text("sku"),
    barcode: text("barcode"),
    brandExternalId: bigint("brand_external_id", { mode: "number" }),
    brandName: text("brand_name"),
    categoryExternalIds: jsonb("category_external_ids").$type<number[]>().notNull().default([]),
    primaryCategoryName: text("primary_category_name"),
    // Fiyatlar: price = liste fiyatı (price1), salePrice = indirim uygulanmış satış fiyatı.
    price: money("price"),
    salePrice: money("sale_price"),
    discount: doublePrecision("discount"),
    discountType: integer("discount_type"),
    buyingPrice: money("buying_price"), // maliyet; API'den gelmezse null
    currency: text("currency"),
    // IdeaSoft'tan gelen ham değerler (kur çevrimi öncesi). price/salePrice/buyingPrice mağaza para birimindedir.
    sourceCurrency: text("source_currency"),
    sourcePrice: money("source_price"),
    sourceSalePrice: money("source_sale_price"),
    sourceBuyingPrice: money("source_buying_price"),
    taxRate: integer("tax_rate"),
    taxIncluded: boolean("tax_included"),
    stockAmount: doublePrecision("stock_amount"),
    inStock: boolean("in_stock"),
    status: text("status").notNull().default("active"), // active | passive | deleted
    hasVariants: boolean("has_variants").notNull().default(false),
    variantCount: integer("variant_count").notNull().default(0),
    images: jsonb("images").$type<ProductImage[]>().notNull().default([]),
    pageTitle: text("page_title"),
    metaDescription: text("meta_description"),
    descriptionHtml: text("description_html"),
    shortDescription: text("short_description"),
    searchKeywords: text("search_keywords"),
    externalCreatedAt: ts("external_created_at"),
    externalUpdatedAt: ts("external_updated_at"),
    contentHash: text("content_hash"),
    firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    uniqueIndex("store_products_store_ext_uq").on(t.storeId, t.externalId),
    index("store_products_store_status_idx").on(t.storeId, t.status),
    index("store_products_barcode_idx").on(t.storeId, t.barcode),
    index("store_products_sku_idx").on(t.storeId, t.sku),
  ],
);

export const productVariants = pgTable(
  "product_variants",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    productId: uuid("product_id").notNull().references(() => storeProducts.id, { onDelete: "cascade" }),
    externalId: bigint("external_id", { mode: "number" }).notNull(),
    name: text("name"),
    sku: text("sku"),
    barcode: text("barcode"),
    price: money("price"),
    salePrice: money("sale_price"),
    sourcePrice: money("source_price"),
    sourceSalePrice: money("source_sale_price"),
    stockAmount: doublePrecision("stock_amount"),
    status: text("status").notNull().default("active"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("product_variants_store_ext_uq").on(t.storeId, t.externalId), index("product_variants_product_idx").on(t.productId)],
);

/** Mağaza ürünlerindeki değişikliklerin kaydı (yeni, güncellendi, silindi, fiyat, stok). */
export const productEvents = pgTable(
  "product_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    productId: uuid("product_id").notNull().references(() => storeProducts.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // created | updated | deleted | reactivated | price_change | stock_change
    changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>().notNull().default({}),
    occurredAt: ts("occurred_at").notNull().defaultNow(),
  },
  (t) => [index("product_events_store_time_idx").on(t.storeId, t.occurredAt), index("product_events_product_idx").on(t.productId)],
);

// ───────────────────────────── Rakipler

export const competitors = pgTable(
  "competitors",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    website: text("website").notNull(),
    domain: text("domain").notNull(),
    logoUrl: text("logo_url"),
    kind: text("kind").notNull().default("store"), // marketplace | store | price_comparison
    presetKey: text("preset_key"), // hazır platform anahtarı (trendyol, hepsiburada...)
    groupLabel: text("group_label"), // kullanıcının rakip kategorisi (ör. "Doğrudan rakip")
    trackingEnabled: boolean("tracking_enabled").notNull().default(true),
    status: text("status").notNull().default("pending"), // pending | active | paused | limited | blocked | error
    accessNote: text("access_note"), // veri erişim yöntemi / kısıt açıklaması
    siteProfile: jsonb("site_profile").$type<Record<string, unknown>>().notNull().default({}),
    competitionScore: doublePrecision("competition_score"),
    lastScanAt: ts("last_scan_at"),
    lastError: text("last_error"),
    notes: text("notes"),
    createdAt: createdAt(),
  },
  (t) => [index("competitors_store_idx").on(t.storeId), uniqueIndex("competitors_store_domain_uq").on(t.storeId, t.domain)],
);

export const competitorProducts = pgTable(
  "competitor_products",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    competitorId: uuid("competitor_id").notNull().references(() => competitors.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    title: text("title"),
    brand: text("brand"),
    sku: text("sku"),
    gtin: text("gtin"),
    mpn: text("mpn"),
    category: text("category"),
    price: money("price"),
    listPrice: money("list_price"),
    currency: text("currency"),
    inStock: boolean("in_stock"),
    availability: text("availability"),
    imageUrl: text("image_url"),
    imageCount: integer("image_count"),
    rating: doublePrecision("rating"),
    reviewCount: integer("review_count"),
    sellerName: text("seller_name"),
    offerCount: integer("offer_count"),
    freeShipping: boolean("free_shipping"),
    description: text("description"),
    metaTitle: text("meta_title"),
    metaDescription: text("meta_description"),
    h1: text("h1"),
    wordCount: integer("word_count"),
    dataSource: text("data_source"), // jsonld | microdata | opengraph | manual
    status: text("status").notNull().default("active"), // active | removed | error | blocked
    lastError: text("last_error"),
    firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
    lastCheckedAt: ts("last_checked_at"),
    lastChangedAt: ts("last_changed_at"),
  },
  (t) => [
    uniqueIndex("competitor_products_comp_url_uq").on(t.competitorId, t.url),
    index("competitor_products_store_idx").on(t.storeId),
    index("competitor_products_gtin_idx").on(t.storeId, t.gtin),
  ],
);

/** Aynı ürün sayfasındaki farklı satıcı teklifleri (pazaryerlerinde). */
export const productOffers = pgTable(
  "product_offers",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    competitorProductId: uuid("competitor_product_id").notNull().references(() => competitorProducts.id, { onDelete: "cascade" }),
    sellerName: text("seller_name"),
    price: money("price"),
    currency: text("currency"),
    inStock: boolean("in_stock"),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
  },
  (t) => [index("product_offers_cp_idx").on(t.competitorProductId, t.recordedAt)],
);

export const productMatches = pgTable(
  "product_matches",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    storeProductId: uuid("store_product_id").notNull().references(() => storeProducts.id, { onDelete: "cascade" }),
    competitorProductId: uuid("competitor_product_id").notNull().references(() => competitorProducts.id, { onDelete: "cascade" }),
    confidence: integer("confidence").notNull(), // 0-100
    method: text("method").notNull(), // barcode | sku | title | ai | manual
    reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
    status: text("status").notNull().default("suggested"), // suggested | confirmed | rejected
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: ts("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("product_matches_pair_uq").on(t.storeProductId, t.competitorProductId),
    index("product_matches_store_status_idx").on(t.storeId, t.status),
    index("product_matches_cp_idx").on(t.competitorProductId),
  ],
);

/** Fiyat geçmişi: mağazanın kendi ürünleri (store_product_id) ve rakip ürünleri (competitor_product_id). */
export const priceHistory = pgTable(
  "price_history",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    storeProductId: uuid("store_product_id").references(() => storeProducts.id, { onDelete: "cascade" }),
    competitorProductId: uuid("competitor_product_id").references(() => competitorProducts.id, { onDelete: "cascade" }),
    price: money("price"),
    listPrice: money("list_price"),
    currency: text("currency"),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
  },
  (t) => [
    index("price_history_sp_idx").on(t.storeProductId, t.recordedAt),
    index("price_history_cp_idx").on(t.competitorProductId, t.recordedAt),
    index("price_history_store_time_idx").on(t.storeId, t.recordedAt),
  ],
);

export const stockHistory = pgTable(
  "stock_history",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    storeProductId: uuid("store_product_id").references(() => storeProducts.id, { onDelete: "cascade" }),
    competitorProductId: uuid("competitor_product_id").references(() => competitorProducts.id, { onDelete: "cascade" }),
    inStock: boolean("in_stock"),
    stockAmount: doublePrecision("stock_amount"),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
  },
  (t) => [index("stock_history_sp_idx").on(t.storeProductId, t.recordedAt), index("stock_history_cp_idx").on(t.competitorProductId, t.recordedAt)],
);

/** Rakip hareketleri: fiyat değişimi, yeni ürün, stok, kampanya, yorum, SEO değişikliği. */
export const marketEvents = pgTable(
  "market_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    competitorId: uuid("competitor_id").references(() => competitors.id, { onDelete: "cascade" }),
    competitorProductId: uuid("competitor_product_id").references(() => competitorProducts.id, { onDelete: "cascade" }),
    storeProductId: uuid("store_product_id").references(() => storeProducts.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    // price_drop | price_increase | new_product | product_removed | stock_out | stock_in | campaign_start | campaign_end | new_review | seo_change
    oldValue: text("old_value"),
    newValue: text("new_value"),
    deltaPct: doublePrecision("delta_pct"),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    occurredAt: ts("occurred_at").notNull().defaultNow(),
  },
  (t) => [index("market_events_store_time_idx").on(t.storeId, t.occurredAt), index("market_events_comp_idx").on(t.competitorId, t.occurredAt)],
);

export const campaigns = pgTable(
  "campaigns",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    competitorId: uuid("competitor_id").notNull().references(() => competitors.id, { onDelete: "cascade" }),
    competitorProductId: uuid("competitor_product_id").references(() => competitorProducts.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // discount | coupon | free_shipping | basket_discount | bundle | homepage | seasonal
    title: text("title").notNull(),
    detail: text("detail"),
    discountPct: doublePrecision("discount_pct"),
    sourceUrl: text("source_url"),
    fingerprint: text("fingerprint").notNull(),
    active: boolean("active").notNull().default(true),
    startedAt: ts("started_at").notNull().defaultNow(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    endedAt: ts("ended_at"),
  },
  (t) => [uniqueIndex("campaigns_fp_uq").on(t.storeId, t.fingerprint), index("campaigns_store_active_idx").on(t.storeId, t.active)],
);

export const reviews = pgTable(
  "reviews",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    source: text("source").notNull(), // own | competitor
    storeProductId: uuid("store_product_id").references(() => storeProducts.id, { onDelete: "cascade" }),
    competitorProductId: uuid("competitor_product_id").references(() => competitorProducts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    rating: doublePrecision("rating"),
    title: text("title"),
    content: text("content"),
    reviewedAt: ts("reviewed_at"),
    sentiment: text("sentiment"), // positive | neutral | negative
    topics: jsonb("topics").$type<string[]>().notNull().default([]),
    analysisSource: text("analysis_source"), // ai | rules
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("reviews_ext_uq").on(t.storeId, t.source, t.externalId), index("reviews_store_idx").on(t.storeId, t.reviewedAt)],
);

export const seoSnapshots = pgTable(
  "seo_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(), // own_site | competitor_site
    competitorId: uuid("competitor_id").references(() => competitors.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    score: doublePrecision("score"),
    checkedAt: ts("checked_at").notNull().defaultNow(),
  },
  (t) => [index("seo_snapshots_store_idx").on(t.storeId, t.checkedAt)],
);

// ───────────────────────────── Analiz, fırsatlar, puan

export const insights = pgTable(
  "insights",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // opportunity | threat
    category: text("category").notNull(), // price | product | stock | campaign | seo | content | review | score
    title: text("title").notNull(),
    description: text("description").notNull(),
    impact: text("impact"),
    recommendation: text("recommendation"),
    priority: integer("priority").notNull(), // 1 kritik, 2 yüksek, 3 orta, 4 düşük
    confidence: integer("confidence").notNull(), // 0-100
    refs: jsonb("refs").$type<{ storeProductId?: string; competitorId?: string; competitorProductId?: string }>().notNull().default({}),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    fingerprint: text("fingerprint").notNull(),
    status: text("status").notNull().default("open"), // open | dismissed | converted | resolved
    source: text("source").notNull().default("rules"), // rules | ai
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("insights_fp_uq").on(t.storeId, t.fingerprint), index("insights_store_status_idx").on(t.storeId, t.status, t.priority)],
);

export const analysisResults = pgTable(
  "analysis_results",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // daily_summary | competitor_analysis | content_analysis | price_strategy | competitor_discovery | review_analysis
    subjectRef: text("subject_ref"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    source: text("source").notNull(), // ai | rules
    model: text("model"),
    dataAsOf: ts("data_as_of"),
    createdAt: createdAt(),
  },
  (t) => [index("analysis_results_store_type_idx").on(t.storeId, t.type, t.createdAt)],
);

export const scoreSnapshots = pgTable(
  "score_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    overall: doublePrecision("overall"),
    coverage: doublePrecision("coverage").notNull(),
    components: jsonb("components").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("score_snapshots_store_idx").on(t.storeId, t.createdAt)],
);

// ───────────────────────────── AI

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("ai_conversations_store_user_idx").on(t.storeId, t.userId, t.updatedAt)],
);

export const aiMessages = pgTable(
  "ai_messages",
  {
    id: id(),
    conversationId: uuid("conversation_id").notNull().references(() => aiConversations.id, { onDelete: "cascade" }),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // user | assistant
    text: text("text").notNull(),
    // Modele geri gönderilen ham içerik blokları (tool_use / tool_result dahil)
    blocks: jsonb("blocks").$type<unknown[]>().notNull().default([]),
    toolCalls: jsonb("tool_calls").$type<{ name: string; input: unknown; summary?: string }[]>().notNull().default([]),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("ai_messages_conv_idx").on(t.conversationId, t.createdAt)],
);

export const aiMemory = pgTable(
  "ai_memory",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // preference | goal | fact | decision | competitor_note
    content: text("content").notNull(),
    source: text("source").notNull(), // user | ai | system
    importance: integer("importance").notNull().default(3),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("ai_memory_store_idx").on(t.storeId, t.active)],
);

// ───────────────────────────── Bildirimler, görevler, raporlar

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    // price_change | competitor_move | new_product | stock_change | campaign | score_change | opportunity | threat | report | task | system
    severity: text("severity").notNull().default("info"), // info | success | warning | critical
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    dedupeKey: text("dedupe_key"),
    readAt: ts("read_at"),
    channels: jsonb("channels").$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_store_idx").on(t.storeId, t.createdAt), uniqueIndex("notifications_dedupe_uq").on(t.storeId, t.dedupeKey)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    category: text("category").notNull(), // price | product | seo | campaign | competitor | content
    priority: integer("priority").notNull().default(3),
    expectedImpact: text("expected_impact"),
    period: text("period").notNull().default("weekly"), // daily | weekly
    status: text("status").notNull().default("suggested"), // suggested | accepted | in_progress | done | rejected
    source: text("source").notNull().default("user"), // ai | user | insight | rules
    insightId: uuid("insight_id").references(() => insights.id, { onDelete: "set null" }),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    dueAt: ts("due_at"),
    completedAt: ts("completed_at"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("tasks_store_status_idx").on(t.storeId, t.status, t.priority)],
);

export const taskEvents = pgTable(
  "task_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    note: text("note"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("task_events_task_idx").on(t.taskId)],
);

export const reports = pgTable(
  "reports",
  {
    id: id(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    periodStart: ts("period_start").notNull(),
    periodEnd: ts("period_end").notNull(),
    status: text("status").notNull().default("pending"), // pending | ready | failed
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    error: text("error"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("reports_store_idx").on(t.storeId, t.createdAt)],
);

// ───────────────────────────── Arka plan işleri ve sistem

export type JobProgress = { step?: string; pct?: number; message?: string; steps?: { key: string; label: string; state: "pending" | "running" | "done" | "failed" | "skipped"; detail?: string }[] };

export const jobs = pgTable(
  "jobs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: uuid("store_id").references(() => stores.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("queued"), // queued | running | done | failed | cancelled
    priority: integer("priority").notNull().default(5),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runAt: ts("run_at").notNull().defaultNow(),
    lockedAt: ts("locked_at"),
    lockedBy: text("locked_by"),
    progress: jsonb("progress").$type<JobProgress>().notNull().default({}),
    result: jsonb("result").$type<Record<string, unknown>>(),
    lastError: text("last_error"),
    dedupeKey: text("dedupe_key"),
    createdAt: createdAt(),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    index("jobs_queue_idx").on(t.status, t.runAt, t.priority),
    index("jobs_store_idx").on(t.storeId, t.createdAt),
    // Aynı iş (ör. mağaza senkronu) aynı anda bir kez kuyrukta / çalışır olabilir.
    uniqueIndex("jobs_dedupe_active_uq").on(t.dedupeKey).where(sql`status in ('queued','running') and dedupe_key is not null`),
  ],
);

/** Dış sitelere istekte nezaket kuralları: robots.txt önbelleği ve alan adı başına bekleme. */
export const hostStates = pgTable("host_states", {
  host: text("host").primaryKey(),
  robotsTxt: text("robots_txt"),
  robotsStatus: integer("robots_status"),
  robotsFetchedAt: ts("robots_fetched_at"),
  crawlDelaySec: doublePrecision("crawl_delay_sec"),
  lastRequestAt: ts("last_request_at"),
  blockedUntil: ts("blocked_until"),
  consecutiveErrors: integer("consecutive_errors").notNull().default(0),
});

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: uuid("store_id").references(() => stores.id, { onDelete: "cascade" }),
    domain: text("domain"),
    topic: text("topic").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    signatureValid: boolean("signature_valid").notNull(),
    processedAt: ts("processed_at"),
    receivedAt: ts("received_at").notNull().defaultNow(),
  },
  (t) => [index("webhook_events_store_idx").on(t.storeId, t.receivedAt)],
);

export const systemLogs = pgTable(
  "system_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    level: text("level").notNull(), // debug | info | warn | error
    source: text("source").notNull(),
    storeId: uuid("store_id"),
    message: text("message").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("system_logs_time_idx").on(t.createdAt), index("system_logs_store_idx").on(t.storeId, t.createdAt)],
);

/** PriceWatch sistem bilgi hafızası: teknik kararlar, hata / çözüm kayıtları, test sonuçları. */
export const knowledgeEntries = pgTable(
  "knowledge_entries",
  {
    id: id(),
    kind: text("kind").notNull(), // decision | error | solution | test_result | integration | module | release
    title: text("title").notNull(),
    content: text("content").notNull(),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index("knowledge_entries_kind_idx").on(t.kind, t.createdAt)],
);
