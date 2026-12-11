import { applyFx, fxOf } from "../pricing/fx";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { clearSessionCookie, createSession, destroySession, loginSchema, readCookie, registerSchema, registerUser, SESSION_COOKIE, sessionCookie, verifyCredentials } from "../auth";
import { db } from "../db";
import { brands, categories, jobs, memberships, notifications, productEvents, productVariants, storeIntegrations, storeProducts, stores, userPreferences, webhookEvents } from "../db/schema";
import { env } from "../env";
import { isAiConfigured } from "../ai/client";
import { auditProductContent } from "../analysis/content";
import { completeConnection, connectionSummary, disconnect, startConnection, storeApi, adapterFor, credentialsFor } from "../integrations/connection";
import { enqueue, getJob } from "../jobs/queue";
import { badRequest, conflict, forbidden, notFound, tooMany } from "../lib/errors";
import { log } from "../lib/logger";
import { rateLimit } from "../lib/ratelimit";
import { normalizeDomain } from "../lib/text";
import { computePosition, offersFor, priceHistorySeries, recommendPrice } from "../pricing/analytics";
import { listStores, requireStore } from "../tenancy";
import { intParam, json, route } from "./core";
import { getSession } from "../auth";

// ───────────────────────────── kimlik

route("POST", "/auth/register", "public", async (ctx) => {
  const rl = rateLimit(`reg:${ctx.ip}`, 10, 3600_000);
  if (!rl.ok) throw tooMany();
  const input = await ctx.body(registerSchema);
  const u = await registerUser(input);
  const s = await createSession(u.id, ctx.req.headers.get("user-agent"));
  return json({ user: { id: u.id, email: u.email, name: u.name }, csrfToken: s.csrfToken }, 201, { "Set-Cookie": sessionCookie(s.token, s.expiresAt) });
});

route("POST", "/auth/login", "public", async (ctx) => {
  const input = await ctx.body(loginSchema);
  const a = rateLimit(`login-ip:${ctx.ip}`, 20, 600_000);
  const b = rateLimit(`login-email:${input.email}`, 8, 600_000);
  if (!a.ok || !b.ok) throw tooMany("Çok fazla giriş denemesi. 10 dakika sonra tekrar deneyin.");
  const u = await verifyCredentials(input.email, input.password);
  const s = await createSession(u.id, ctx.req.headers.get("user-agent"));
  await log("info", "auth", "Giriş yapıldı", { userId: u.id });
  return json({ user: { id: u.id, email: u.email, name: u.name }, csrfToken: s.csrfToken }, 200, { "Set-Cookie": sessionCookie(s.token, s.expiresAt) });
});

route("POST", "/auth/logout", "user", async (ctx) => {
  await destroySession(readCookie(ctx.req.headers.get("cookie"), SESSION_COOKIE));
  return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie() });
});

route("GET", "/auth/me", "public", async (ctx) => {
  const session = await getSession(readCookie(ctx.req.headers.get("cookie"), SESSION_COOKIE));
  if (!session) return json({ user: null }, 200);
  const prefs = await db().query.userPreferences.findFirst({ where: eq(userPreferences.userId, session.user.id) });
  const list = await listStores(session);
  const unread = list.length
    ? await db()
        .select({ storeId: notifications.storeId, n: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(inArray(notifications.storeId, list.map((s) => s.id)), sql`${notifications.readAt} is null`))
        .groupBy(notifications.storeId)
    : [];
  return {
    user: session.user,
    csrfToken: session.csrfToken,
    preferences: prefs ?? { theme: "system", sidebarCollapsed: true, activeStoreId: null, notificationPrefs: {} },
    stores: list.map((s) => ({ id: s.id, name: s.name, domain: s.domain, platform: s.platform, status: s.status, logoUrl: s.logoUrl, onboardingCompletedAt: s.onboardingCompletedAt, unread: unread.find((u) => u.storeId === s.id)?.n ?? 0 })),
    features: { ai: isAiConfigured(), appCredentials: Boolean(env().IDEASOFT_CLIENT_ID) },
  };
});

route("PUT", "/me/preferences", "user", async (ctx) => {
  const input = await ctx.body(
    z.object({
      theme: z.enum(["system", "light", "dark"]).optional(),
      sidebarCollapsed: z.boolean().optional(),
      activeStoreId: z.string().uuid().nullable().optional(),
      notificationPrefs: z.record(z.string(), z.boolean()).optional(),
    }),
  );
  if (input.activeStoreId) await requireStore(ctx.session, input.activeStoreId);
  await db()
    .insert(userPreferences)
    .values({ userId: ctx.session.user.id, ...input, updatedAt: new Date() })
    .onConflictDoUpdate({ target: userPreferences.userId, set: { ...input, updatedAt: new Date() } });
  return { ok: true };
});

// ───────────────────────────── mağazalar

route("GET", "/stores", "user", async (ctx) => listStores(ctx.session));

route("POST", "/stores", "user", async (ctx) => {
  const input = await ctx.body(z.object({ name: z.string().trim().min(2, "Mağaza adı en az 2 karakter.").max(80), domain: z.string().trim().min(3).max(200), platform: z.enum(["ideasoft"]).default("ideasoft") }));
  const domain = normalizeDomain(input.domain);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) throw badRequest("Geçerli bir alan adı girin (ör. ustapazar.com).");
  const orgId = ctx.session.orgIds[0];
  if (!orgId) throw forbidden();
  const exists = await db().query.stores.findFirst({ where: and(eq(stores.orgId, orgId), eq(stores.domain, domain)) });
  if (exists) throw conflict("Bu mağaza zaten ekli.");
  const [s] = await db().insert(stores).values({ orgId, name: input.name, domain, platform: input.platform, settings: { pricingStrategy: "balanced", minMarginPct: 10, scanIntervalHours: 12, syncIntervalHours: 6 } }).returning();
  await db().insert(userPreferences).values({ userId: ctx.session.user.id, activeStoreId: s.id }).onConflictDoUpdate({ target: userPreferences.userId, set: { activeStoreId: s.id } });
  return json(s, 201);
});

route("GET", "/stores/:storeId", "store", async (ctx) => {
  const s = ctx.store;
  const counts = await db()
    .select({ total: sql<number>`count(*) filter (where ${storeProducts.status} <> 'deleted')::int`, active: sql<number>`count(*) filter (where ${storeProducts.status} = 'active')::int`, inStock: sql<number>`count(*) filter (where ${storeProducts.status} = 'active' and ${storeProducts.inStock})::int` })
    .from(storeProducts)
    .where(eq(storeProducts.storeId, s.id));
  const cats = await db().select({ n: sql<number>`count(*)::int` }).from(categories).where(eq(categories.storeId, s.id));
  const brs = await db().select({ n: sql<number>`count(*)::int` }).from(brands).where(eq(brands.storeId, s.id));
  const lastSync = await db().select().from(jobs).where(and(eq(jobs.storeId, s.id), eq(jobs.type, "store.sync"))).orderBy(desc(jobs.id)).limit(1);
  const role = await db().query.memberships.findFirst({ where: and(eq(memberships.orgId, s.orgId), eq(memberships.userId, ctx.session.user.id)) });
  return { store: s, connection: await connectionSummary(s.id), counts: { ...counts[0], categories: cats[0].n, brands: brs[0].n }, lastSyncJob: lastSync[0] ?? null, role: role?.role ?? "member" };
});

const settingsSchema = z.object({
  targetMarginPct: z.number().min(0).max(95).nullable().optional(),
  minMarginPct: z.number().min(0).max(95).nullable().optional(),
  pricingStrategy: z.enum(["profit", "balanced", "competitive"]).optional(),
  scanIntervalHours: z.number().int().min(2).max(168).optional(),
  syncIntervalHours: z.number().int().min(1).max(48).optional(),
  fxRates: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().positive().max(100000)).optional(),
});

route("PUT", "/stores/:storeId", "store", async (ctx) => {
  const input = await ctx.body(z.object({ name: z.string().trim().min(2).max(80).optional(), logoUrl: z.string().url().max(500).nullable().optional(), settings: settingsSchema.optional(), onboardingCompleted: z.boolean().optional() }));
  const settings = input.settings ? { ...ctx.store.settings, ...input.settings } : undefined;
  const [s] = await db()
    .update(stores)
    .set({ ...(input.name ? { name: input.name } : {}), ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}), ...(settings ? { settings } : {}), ...(input.onboardingCompleted ? { onboardingCompletedAt: new Date() } : {}) })
    .where(eq(stores.id, ctx.store.id))
    .returning();
  // Kur değiştiyse mevcut ürün fiyatları ham değerlerinden yeniden hesaplanır.
  if (input.settings?.fxRates && JSON.stringify(input.settings.fxRates) !== JSON.stringify(ctx.store.settings.fxRates ?? {})) {
    const r = await applyFx(s.id, fxOf(s));
    await log("info", "store", "Döviz kuru güncellendi", { fxRates: input.settings.fxRates, repriced: r.repriced }, s.id);
    return { ...s, repriced: r.repriced };
  }
  return s;
});

route("DELETE", "/stores/:storeId", "store", async (ctx) => {
  const input = await ctx.body(z.object({ confirmDomain: z.string() }));
  const role = await db().query.memberships.findFirst({ where: and(eq(memberships.orgId, ctx.store.orgId), eq(memberships.userId, ctx.session.user.id)) });
  if (role?.role !== "owner") throw forbidden("Mağazayı yalnızca sahibi silebilir.");
  if (normalizeDomain(input.confirmDomain) !== ctx.store.domain) throw badRequest("Onay için mağaza alan adını yazın.");
  await db().delete(stores).where(eq(stores.id, ctx.store.id));
  await log("warn", "store", "Mağaza ve bütün verileri silindi", { domain: ctx.store.domain });
  return { ok: true };
});

// ───────────────────────────── bağlantı

route("POST", "/stores/:storeId/connect", "store", async (ctx) => {
  const input = await ctx.body(z.object({ apiHost: z.string().trim().max(200).optional(), clientId: z.string().trim().max(200).optional(), clientSecret: z.string().trim().max(300).optional() }));
  // API ve OAuth adresi: mağazanın IdeaSoft alan adı (magaza.myideasoft.com) ya da bağlı kendi alan adı (www.magaza.com).
  const raw = (input.apiHost || ctx.store.domain).trim();
  const testHost = env().ALLOW_PRIVATE_HOSTS === "1" && /^127\.0\.0\.1:\d+$/.test(raw);
  const apiHost = testHost ? raw : raw.toLowerCase().replace(/^[a-z]+:\/\//, "").split("/")[0];
  if (!testHost && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(apiHost)) throw badRequest("Geçerli bir mağaza alan adı girin (ör. ustapazar.myideasoft.com).");
  return startConnection({ storeId: ctx.store.id, userId: ctx.session.user.id, apiHost, clientId: input.clientId, clientSecret: input.clientSecret });
});

route("GET", "/integrations/ideasoft/callback", "user", async (ctx) => {
  const q = ctx.query;
  const back = (params: Record<string, string>) => new Response(null, { status: 302, headers: { Location: `/setup?${new URLSearchParams(params).toString()}` } });
  if (q.get("error")) return back({ error: q.get("error_description") || (q.get("error") === "access_denied" ? "Uygulamaya yetki verilmedi." : q.get("error")!) });
  try {
    const r = await completeConnection({ state: q.get("state") || "", code: q.get("code") || "", userId: ctx.session.user.id });
    const job = await enqueue("store.sync", { storeId: r.storeId, payload: { mode: "full" }, dedupeKey: `sync:${r.storeId}`, priority: 1 });
    return back({ store: r.storeId, job: String(job.id), connected: "1" });
  } catch (e) {
    return back({ error: (e as Error).message });
  }
});

route("POST", "/stores/:storeId/disconnect", "store", async (ctx) => {
  await disconnect(ctx.store.id);
  return { ok: true };
});

route("GET", "/stores/:storeId/permissions", "store", async (ctx) => {
  try {
    const api = await storeApi(ctx.store.id);
    return { permissions: await api.checkPermissions(), required: adapterFor(ctx.store.platform).requiredScopes };
  } catch (e) {
    return { permissions: null, error: (e as Error).message, required: adapterFor(ctx.store.platform).requiredScopes };
  }
});

route("POST", "/stores/:storeId/sync", "store", async (ctx) => {
  const input = await ctx.body(z.object({ mode: z.enum(["full", "incremental"]).default("incremental") }));
  if (ctx.store.status !== "connected") throw badRequest("Mağaza bağlı değil; önce IdeaSoft bağlantısını kurun.");
  return enqueue("store.sync", { storeId: ctx.store.id, payload: { mode: input.mode }, dedupeKey: `sync:${ctx.store.id}`, priority: 2 });
});

route("GET", "/stores/:storeId/jobs/:jobId", "store", async (ctx) => {
  const j = await getJob(Number(ctx.params.jobId));
  if (!j || j.storeId !== ctx.store.id) throw notFound("İş bulunamadı.");
  return j;
});

route("GET", "/stores/:storeId/jobs", "store", async (ctx) => {
  const type = ctx.query.get("type");
  return db()
    .select({ id: jobs.id, type: jobs.type, status: jobs.status, progress: jobs.progress, lastError: jobs.lastError, createdAt: jobs.createdAt, finishedAt: jobs.finishedAt, result: jobs.result, payload: jobs.payload })
    .from(jobs)
    .where(and(eq(jobs.storeId, ctx.store.id), ...(type ? [eq(jobs.type, type)] : [])))
    .orderBy(desc(jobs.id))
    .limit(intParam(ctx.query.get("limit"), 20, 1, 100));
});

// ───────────────────────────── ürünler

route("GET", "/stores/:storeId/filters", "store", async (ctx) => {
  const cats = await db().select({ externalId: categories.externalId, name: categories.name, path: categories.path }).from(categories).where(eq(categories.storeId, ctx.store.id)).orderBy(asc(categories.path));
  const brs = await db().select({ externalId: brands.externalId, name: brands.name }).from(brands).where(eq(brands.storeId, ctx.store.id)).orderBy(asc(brands.name));
  return { categories: cats, brands: brs };
});

route("GET", "/stores/:storeId/products", "store", async (ctx) => {
  const q = ctx.query;
  const page = intParam(q.get("page"), 1, 1, 10000);
  const size = intParam(q.get("pageSize"), 25, 5, 100);
  const w: SQL[] = [eq(storeProducts.storeId, ctx.store.id)];
  const status = q.get("status") || "active,passive";
  w.push(inArray(storeProducts.status, status.split(",")));
  if (q.get("q")) w.push(or(ilike(storeProducts.name, `%${q.get("q")}%`), ilike(storeProducts.sku, `%${q.get("q")}%`), eq(storeProducts.barcode, q.get("q")!))!);
  if (q.get("brand")) w.push(eq(storeProducts.brandName, q.get("brand")!));
  if (q.get("category")) w.push(sql`${storeProducts.categoryExternalIds} @> ${JSON.stringify([Number(q.get("category"))])}::jsonb`);
  if (q.get("stock") === "in") w.push(eq(storeProducts.inStock, true));
  if (q.get("stock") === "out") w.push(eq(storeProducts.inStock, false));
  const sorts: Record<string, SQL> = {
    name: sql`${storeProducts.name} asc`,
    price_desc: sql`${storeProducts.salePrice} desc nulls last`,
    price_asc: sql`${storeProducts.salePrice} asc nulls last`,
    updated: sql`${storeProducts.externalUpdatedAt} desc nulls last`,
    stock: sql`${storeProducts.stockAmount} asc nulls last`,
  };
  const order = sorts[q.get("sort") || "name"] ?? sorts.name;
  const [rows, total] = await Promise.all([
    db().select().from(storeProducts).where(and(...w)).orderBy(order).limit(size).offset((page - 1) * size),
    db().select({ n: sql<number>`count(*)::int` }).from(storeProducts).where(and(...w)),
  ]);
  const offers = await offersFor(ctx.store.id, rows.map((r) => r.id));
  return {
    total: total[0].n,
    page,
    pageSize: size,
    items: rows.map((r) => {
      const pos = computePosition(r, offers.get(r.id) ?? []);
      return { id: r.id, externalId: r.externalId, name: r.name, sku: r.sku, barcode: r.barcode, brand: r.brandName, category: r.primaryCategoryName, price: r.price, salePrice: r.salePrice, cost: r.buyingPrice, currency: r.currency, stockAmount: r.stockAmount, inStock: r.inStock, status: r.status, image: r.images[0]?.thumbUrl || r.images[0]?.url || null, hasVariants: r.hasVariants, variantCount: r.variantCount, url: r.url, position: pos.position, minPrice: pos.minPrice, diffPct: pos.diffPct, competitorCount: pos.competitorCount, updatedAt: r.externalUpdatedAt };
    }),
  };
});

route("GET", "/stores/:storeId/products/:productId", "store", async (ctx) => {
  const p = await db().query.storeProducts.findFirst({ where: and(eq(storeProducts.storeId, ctx.store.id), eq(storeProducts.id, ctx.params.productId)) });
  if (!p) throw notFound("Ürün bulunamadı.");
  const [variants, events, offers, rec] = await Promise.all([
    db().select().from(productVariants).where(eq(productVariants.productId, p.id)),
    db().select().from(productEvents).where(eq(productEvents.productId, p.id)).orderBy(desc(productEvents.occurredAt)).limit(50),
    offersFor(ctx.store.id, [p.id]),
    recommendPrice(ctx.store.id, p.id),
  ]);
  const matches = await db().execute(sql`
    select pm.id, pm.confidence, pm.method, pm.reasons, pm.status, cp.id as cp_id, cp.title, cp.price, cp.url, cp.in_stock, c.name as competitor
    from product_matches pm join competitor_products cp on cp.id = pm.competitor_product_id join competitors c on c.id = cp.competitor_id
    where pm.store_product_id = ${p.id} and pm.status <> 'rejected' order by pm.confidence desc`);
  return { product: p, variants, events, position: computePosition(p, offers.get(p.id) ?? []), recommendation: rec, contentAudit: auditProductContent(p), matches: matches.rows };
});

route("GET", "/stores/:storeId/products/:productId/price-history", "store", async (ctx) => {
  const from = ctx.query.get("from") ? new Date(ctx.query.get("from")!) : undefined;
  const to = ctx.query.get("to") ? new Date(ctx.query.get("to")!) : undefined;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) throw badRequest("Geçersiz tarih.");
  return priceHistorySeries(ctx.store.id, ctx.params.productId, ctx.query.get("range") || "30d", from, to);
});

route("POST", "/stores/:storeId/products/:productId/description", "store", async (ctx) => {
  // Açıklama senkronda gelmediyse IdeaSoft'tan tek ürün için okunur
  const p = await db().query.storeProducts.findFirst({ where: and(eq(storeProducts.storeId, ctx.store.id), eq(storeProducts.id, ctx.params.productId)) });
  if (!p) throw notFound("Ürün bulunamadı.");
  const api = await storeApi(ctx.store.id);
  const html = await api.getProductDescription(p.externalId);
  await db().update(storeProducts).set({ descriptionHtml: html ?? "" }).where(eq(storeProducts.id, p.id));
  return { descriptionHtml: html };
});

// ───────────────────────────── IdeaSoft webhook (oturumsuz; HMAC imzalı)

route(
  "POST",
  "/webhooks/ideasoft",
  "public",
  async (ctx) => {
    const raw = ctx.rawBody ?? "";
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw);
    } catch {
      throw badRequest("Geçersiz gövde.");
    }
    const adapter = adapterFor("ideasoft");
    const parsed = adapter.parseWebhook(body);
    if (!parsed) throw badRequest("Konu bulunamadı.");
    const domain = normalizeDomain(parsed.domain ?? "");
    const integ = domain
      ? await db()
          .select({ i: storeIntegrations, s: stores })
          .from(storeIntegrations)
          .innerJoin(stores, eq(stores.id, storeIntegrations.storeId))
          .where(or(eq(stores.domain, domain), eq(storeIntegrations.apiHost, domain), eq(storeIntegrations.apiHost, parsed.domain ?? "")))
          .limit(5)
      : [];
    const sig = ctx.req.headers.get("x-ideashop-hmac-sha256");
    let match: (typeof integ)[number] | null = null;
    for (const row of integ) {
      try {
        if (adapter.verifyWebhook(raw, sig, credentialsFor(row.i).clientSecret)) {
          match = row;
          break;
        }
      } catch {
        /* anahtarı olmayan kayıt */
      }
    }
    if (!match) {
      await log("warn", "webhook", "İmzası doğrulanamayan webhook reddedildi", { topic: parsed.topic, domain });
      return json({ error: "invalid signature" }, 401);
    }
    const [ev] = await db().insert(webhookEvents).values({ storeId: match.s.id, domain, topic: parsed.topic, payload: body, signatureValid: true }).returning();
    await enqueue("webhook.process", { storeId: match.s.id, payload: { webhookEventId: ev.id }, priority: 3 });
    return json({ ok: true });
  },
  { raw: true },
);

route("GET", "/health", "public", async () => {
  await db().execute(sql`select 1`);
  return { ok: true, time: new Date().toISOString() };
});

