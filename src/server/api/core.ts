/**
 * API çekirdeği: yol eşleştirme, oturum, CSRF, tenant (mağaza) erişim denetimi, girdi doğrulama ve hata yanıtları.
 * Bütün /api/* istekleri src/app/api/[...path]/route.ts üzerinden buraya gelir.
 */
import { ZodError, type z } from "zod";
import { getSession, readCookie, SESSION_COOKIE, type Session } from "../auth";
import { env } from "../env";
import { HttpError, badRequest, forbidden, tooMany, unauthorized } from "../lib/errors";
import { log } from "../lib/logger";
import { rateLimit } from "../lib/ratelimit";
import { requireStore, type Store } from "../tenancy";

export type Ctx = {
  req: Request;
  url: URL;
  params: Record<string, string>;
  query: URLSearchParams;
  session: Session | null;
  store: Store | null;
  ip: string;
  rawBody: string | null;
  body<T extends z.ZodType>(schema: T): Promise<z.infer<T>>;
};

export type Auth = "public" | "user" | "store";
export type Handler = (ctx: Ctx & { session: Session; store: Store }) => Promise<unknown>;
type Route = { method: string; re: RegExp; keys: string[]; auth: Auth; handler: Handler; raw?: boolean };

const routes: Route[] = [];

export function route(method: string, path: string, auth: Auth, handler: Handler, opts: { raw?: boolean } = {}) {
  const keys: string[] = [];
  const re = new RegExp("^" + path.replace(/:([a-zA-Z]+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "/?$");
  routes.push({ method, re, keys, auth, handler, raw: opts.raw });
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? Number(v) : v)), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });

function clientIp(req: Request) {
  // Güvenilen ters vekil (Railway) gerçek adresi X-Forwarded-For'un ilk değerinde iletir.
  return (req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "local").trim();
}

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // Origin göndermeyen istemciler (curl, test) için CSRF belirteci yine zorunludur
  try {
    const o = new URL(origin);
    const app = new URL(env().APP_URL);
    const host = req.headers.get("host");
    return o.host === app.host || (host !== null && o.host === host);
  } catch {
    return false;
  }
}

export async function dispatch(req: Request, path: string): Promise<Response> {
  const url = new URL(req.url);
  const method = req.method.toUpperCase();
  const match = routes.find((r) => r.method === method && r.re.test(path));
  if (!match) {
    const exists = routes.some((r) => r.re.test(path));
    return json({ error: exists ? "Bu yöntem desteklenmiyor." : "Bulunamadı.", code: exists ? "method_not_allowed" : "not_found" }, exists ? 405 : 404);
  }
  const m = path.match(match.re)!;
  const params = Object.fromEntries(match.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  let rawBody: string | null = null;
  if (method !== "GET" && method !== "HEAD") {
    const len = Number(req.headers.get("content-length") || 0);
    if (len > 2_000_000) return json({ error: "İstek gövdesi çok büyük." }, 413);
    rawBody = await req.text();
    if (rawBody.length > 2_000_000) return json({ error: "İstek gövdesi çok büyük." }, 413);
  }
  const ctx: Ctx = {
    req,
    url,
    params,
    query: url.searchParams,
    session: null,
    store: null,
    ip: clientIp(req),
    rawBody,
    async body(schema) {
      let data: unknown = {};
      if (rawBody) {
        try {
          data = JSON.parse(rawBody);
        } catch {
          throw badRequest("Geçersiz JSON.");
        }
      }
      return schema.parse(data);
    },
  };
  try {
    if (match.auth !== "public") {
      ctx.session = await getSession(readCookie(req.headers.get("cookie"), SESSION_COOKIE));
      if (!ctx.session) throw unauthorized();
      if (method !== "GET" && method !== "HEAD") {
        if (!sameOrigin(req)) throw forbidden("İstek kaynağı doğrulanamadı.");
        if (req.headers.get("x-csrf-token") !== ctx.session.csrfToken) throw forbidden("Güvenlik belirteci geçersiz. Sayfayı yenileyip tekrar deneyin.");
      }
      const rl = rateLimit(`u:${ctx.session.user.id}`, 600, 60_000);
      if (!rl.ok) throw tooMany();
    }
    if (match.auth === "store") ctx.store = await requireStore(ctx.session!, params.storeId);
    const out = await match.handler(ctx as Ctx & { session: Session; store: Store });
    if (out instanceof Response) return out;
    return json(out ?? { ok: true });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, code: e.code, details: e.details }, e.status);
    if (e instanceof ZodError) {
      return json({ error: e.issues[0]?.message || "Geçersiz istek.", code: "validation", details: e.issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message })) }, 400);
    }
    await log("error", "api", `${method} ${path} başarısız`, { error: (e as Error).message.slice(0, 300), cause: ((e as Error).cause as Error | undefined)?.message, stack: (e as Error).stack?.split("\n").slice(0, 4).join(" | ") }, ctx.store?.id);
    return json({ error: "Beklenmeyen bir hata oluştu. Kayıt alındı; tekrar deneyin.", code: "internal" }, 500);
  }
}

export function intParam(v: string | null, def: number, min: number, max: number) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.trunc(n))) : def;
}
