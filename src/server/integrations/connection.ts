/**
 * Mağaza bağlantısı: OAuth akışı, token saklama / yenileme ve platform API nesnesi üretimi.
 * Tokenlar veritabanında AES-256-GCM ile şifreli durur; istemciye hiçbir zaman gönderilmez.
 */
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, pool } from "../db";
import { oauthStates, storeIntegrations, stores } from "../db/schema";
import { env } from "../env";
import { decrypt, encrypt, randomToken } from "../lib/crypto";
import { badRequest } from "../lib/errors";
import { log } from "../lib/logger";
import { IdeasoftApi, ideasoft } from "./ideasoft/adapter";
import { IntegrationError, type ConnectionCredentials, type PlatformAdapter, type StoreApi, type TokenSet } from "./types";

export const ADAPTERS: Record<string, PlatformAdapter> = { ideasoft };

export function adapterFor(platform: string): PlatformAdapter {
  const a = ADAPTERS[platform];
  if (!a) throw badRequest(`Desteklenmeyen platform: ${platform}`);
  return a;
}

export function redirectUri(): string {
  return `${env().APP_URL.replace(/\/$/, "")}/api/integrations/ideasoft/callback`;
}

type Integration = typeof storeIntegrations.$inferSelect;

export function credentialsFor(integ: Pick<Integration, "clientId" | "clientSecretEnc">): ConnectionCredentials {
  const clientId = integ.clientId || env().IDEASOFT_CLIENT_ID;
  const clientSecret = decrypt(integ.clientSecretEnc) || env().IDEASOFT_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw badRequest("IdeaSoft API anahtarları eksik. Mağaza panelinde Entegrasyonlar → API → Ekle ile oluşturduğunuz Client ID ve Client Secret'ı girin.");
  }
  return { clientId, clientSecret, redirectUri: redirectUri() };
}

/** Bağlantı ayarlarını kaydeder (anahtarlar şifrelenir) ve yetki sayfası adresini döndürür. */
export async function startConnection(opts: { storeId: string; userId: string; apiHost: string; clientId?: string; clientSecret?: string }) {
  const store = await db().query.stores.findFirst({ where: eq(stores.id, opts.storeId) });
  if (!store) throw badRequest("Mağaza bulunamadı.");
  const adapter = adapterFor(store.platform);
  const existing = await db().query.storeIntegrations.findFirst({ where: eq(storeIntegrations.storeId, opts.storeId) });
  const values = {
    platform: store.platform,
    apiHost: opts.apiHost,
    clientId: opts.clientId?.trim() || existing?.clientId || null,
    clientSecretEnc: opts.clientSecret?.trim() ? encrypt(opts.clientSecret.trim()) : (existing?.clientSecretEnc ?? null),
  };
  if (existing) await db().update(storeIntegrations).set(values).where(eq(storeIntegrations.id, existing.id));
  else await db().insert(storeIntegrations).values({ storeId: opts.storeId, ...values });
  const creds = credentialsFor(values);
  const state = randomToken(24);
  await db().insert(oauthStates).values({ state, storeId: opts.storeId, userId: opts.userId, redirectUri: creds.redirectUri, expiresAt: new Date(Date.now() + 15 * 60_000) });
  return { authorizeUrl: adapter.authorizeUrl(opts.apiHost, creds, state), redirectUri: creds.redirectUri };
}

/** OAuth dönüşü: state tek kullanımlık, 15 dakika geçerli ve başlatan kullanıcıya ait olmalı. */
export async function completeConnection(opts: { state: string; code: string; userId: string }) {
  const st = await db()
    .update(oauthStates)
    .set({ usedAt: new Date() })
    .where(and(eq(oauthStates.state, opts.state), isNull(oauthStates.usedAt), gt(oauthStates.expiresAt, new Date())))
    .returning();
  if (!st.length) throw badRequest("Güvenlik doğrulaması başarısız: bağlantı isteği bulunamadı, kullanılmış ya da süresi dolmuş. Yeniden deneyin.");
  if (st[0].userId !== opts.userId) throw badRequest("Bağlantı isteği başka bir oturumdan başlatılmış.");
  const storeId = st[0].storeId;
  const integ = await db().query.storeIntegrations.findFirst({ where: eq(storeIntegrations.storeId, storeId) });
  if (!integ) throw badRequest("Bağlantı ayarları bulunamadı.");
  const adapter = adapterFor(integ.platform);
  const tok = await adapter.exchangeCode(integ.apiHost, credentialsFor(integ), opts.code);
  await saveTokens(integ.id, tok, true);
  await db().update(stores).set({ status: "connected" }).where(eq(stores.id, storeId));
  await log("info", "integration", "Mağaza bağlantısı kuruldu", { platform: integ.platform, scopes: tok.scopes }, storeId);
  return { storeId, scopes: tok.scopes };
}

async function saveTokens(integrationId: string, tok: TokenSet, first = false) {
  await db()
    .update(storeIntegrations)
    .set({
      accessTokenEnc: encrypt(tok.accessToken),
      refreshTokenEnc: tok.refreshToken ? encrypt(tok.refreshToken) : undefined,
      tokenExpiresAt: tok.expiresAt,
      refreshExpiresAt: tok.refreshExpiresAt ?? undefined,
      scopes: tok.scopes ?? undefined,
      status: "connected",
      lastError: null,
      ...(first ? { connectedAt: new Date() } : {}),
    })
    .where(eq(storeIntegrations.id, integrationId));
}

/** Bağlantı koptu (refresh token reddedildi): mağaza "bağlantı yok" durumuna geçer, kullanıcı yeniden bağlanmalı. */
async function markDisconnected(storeId: string, integrationId: string, reason: string) {
  await db().update(storeIntegrations).set({ status: "revoked", lastError: reason }).where(eq(storeIntegrations.id, integrationId));
  await db().update(stores).set({ status: "disconnected" }).where(eq(stores.id, storeId));
  await log("warn", "integration", "Mağaza bağlantısı koptu", { reason }, storeId);
  const { notify } = await import("../notifications");
  await notify(storeId, {
    type: "system",
    severity: "critical",
    title: "Mağaza bağlantısı koptu",
    body: `${reason} Mağazam ve Ayarlar → Bağlantı bölümünden yeniden bağlanın.`,
    link: "/settings?tab=connection",
    dedupeKey: `disconnected:${new Date().toISOString().slice(0, 10)}`,
  });
}

/**
 * Geçerli access token'ı döndürür; süresi 5 dakikadan az kaldıysa yeniler.
 * Yenileme satır kilidiyle (FOR UPDATE) yapılır: refresh token her kullanımda değiştiği için
 * iki işçinin aynı anda yenilemesi bağlantıyı koparırdı.
 */
async function accessToken(storeId: string, force = false): Promise<string> {
  const client = await pool().connect();
  try {
    await client.query("begin");
    const r = await client.query("select * from store_integrations where store_id=$1 for update", [storeId]);
    const row = r.rows[0];
    if (!row || !row.access_token_enc) throw new IntegrationError("Mağaza bağlı değil.", 401, "auth");
    if (row.status === "revoked") throw new IntegrationError("Mağaza bağlantısı sona ermiş; yeniden bağlanın.", 401, "auth");
    const expiresAt: Date | null = row.token_expires_at;
    if (!force && expiresAt && expiresAt.getTime() - Date.now() > 5 * 60_000) {
      await client.query("commit");
      return decrypt(row.access_token_enc)!;
    }
    const refreshToken = decrypt(row.refresh_token_enc);
    if (!refreshToken) throw new IntegrationError("Yenileme anahtarı yok; yeniden bağlanın.", 401, "auth");
    const adapter = adapterFor(row.platform);
    let tok: TokenSet;
    try {
      tok = await adapter.refresh(row.api_host, credentialsFor({ clientId: row.client_id, clientSecretEnc: row.client_secret_enc }), refreshToken);
    } catch (e) {
      await client.query("rollback");
      if (e instanceof IntegrationError && (e.status === 400 || e.status === 401)) {
        await markDisconnected(storeId, row.id, "IdeaSoft yenileme anahtarını reddetti (izin geri alınmış ya da 2 aylık süre dolmuş olabilir).");
      }
      throw e;
    }
    await client.query(
      `update store_integrations set access_token_enc=$1, refresh_token_enc=coalesce($2, refresh_token_enc), token_expires_at=$3,
       refresh_expires_at=coalesce($4, refresh_expires_at), scopes=coalesce($5, scopes), status='connected', last_error=null where id=$6`,
      [encrypt(tok.accessToken), tok.refreshToken ? encrypt(tok.refreshToken) : null, tok.expiresAt, tok.refreshExpiresAt, tok.scopes, row.id],
    );
    await client.query("commit");
    return tok.accessToken;
  } catch (e) {
    try {
      await client.query("rollback");
    } catch {
      /* zaten kapandı */
    }
    throw e;
  } finally {
    client.release();
  }
}

export async function storeApi(storeId: string): Promise<StoreApi> {
  const store = await db().query.stores.findFirst({ where: eq(stores.id, storeId) });
  const integ = await db().query.storeIntegrations.findFirst({ where: eq(storeIntegrations.storeId, storeId) });
  if (!store || !integ) throw new IntegrationError("Mağaza bağlı değil.", 401, "auth");
  if (store.platform !== "ideasoft") throw badRequest(`Desteklenmeyen platform: ${store.platform}`);
  return new IdeasoftApi(integ.apiHost, store.domain, {
    get: () => accessToken(storeId),
    forceRefresh: () => accessToken(storeId, true),
  });
}

export async function disconnect(storeId: string) {
  await db()
    .update(storeIntegrations)
    .set({ accessTokenEnc: null, refreshTokenEnc: null, tokenExpiresAt: null, status: "pending", lastError: "Kullanıcı bağlantıyı kaldırdı." })
    .where(eq(storeIntegrations.storeId, storeId));
  await db().update(stores).set({ status: "disconnected" }).where(eq(stores.id, storeId));
}

/** İstemciye gönderilebilecek bağlantı özeti (gizli alan yok). */
export async function connectionSummary(storeId: string) {
  const integ = await db().query.storeIntegrations.findFirst({ where: eq(storeIntegrations.storeId, storeId) });
  if (!integ) return null;
  return {
    platform: integ.platform,
    apiHost: integ.apiHost,
    clientId: integ.clientId,
    hasClientSecret: Boolean(integ.clientSecretEnc),
    usesAppCredentials: !integ.clientId && Boolean(env().IDEASOFT_CLIENT_ID),
    status: integ.status,
    scopes: integ.scopes,
    lastError: integ.lastError,
    connectedAt: integ.connectedAt,
    lastSyncAt: integ.lastSyncAt,
    lastFullSyncAt: integ.lastFullSyncAt,
    tokenExpiresAt: integ.tokenExpiresAt,
    refreshExpiresAt: integ.refreshExpiresAt,
    redirectUri: redirectUri(),
  };
}
