/**
 * Sahte IdeaSoft sunucusu (yalnızca testler). Belgelenmiş davranışları taklit eder:
 * /panel/auth, /oauth/v2/token (refresh token rotasyonu, 30 sn'lik kod), /admin-api/products (limit≤100, sinceId,
 * startUpdatedAt, sort=id), /products/count → {total_count}, categories, brands, product_comments, product_details, PUT products/{id}.
 * Gerçek IdeaSoft'a hiçbir istek gitmez.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

type Json = Record<string, unknown>;

export type FakeOptions = {
  clientId?: string;
  clientSecret?: string;
  denyScopes?: string[]; // ör. ["product_comment_read"]
  rateLimitEvery?: number; // her N. istekte 429
  accessTtlSec?: number;
};

export class FakeIdeasoft {
  server: http.Server;
  port = 0;
  products = new Map<number, Json>();
  categories: Json[] = [];
  brands: Json[] = [];
  comments: Json[] = [];
  codes = new Map<string, number>();
  accessTokens = new Map<string, number>(); // token → bitiş zamanı (ms)
  refreshTokens = new Set<string>();
  requests: { method: string; path: string; auth?: string }[] = [];
  private seq = 0;
  opts: Required<FakeOptions>;

  constructor(opts: FakeOptions = {}) {
    this.opts = { clientId: "cid_test", clientSecret: "secret_test", denyScopes: [], rateLimitEvery: 0, accessTtlSec: 86400, ...opts };
    this.server = http.createServer((req, res) => this.handle(req, res).catch((e) => this.send(res, 500, { code: 500, errorMessage: String(e) })));
  }

  async start() {
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }
  stop() {
    return new Promise<void>((r) => this.server.close(() => r()));
  }
  get host() {
    return `127.0.0.1:${this.port}`;
  }

  seedCatalog(n = 250, opts: { withVariants?: boolean } = {}) {
    this.categories = [
      { id: 1, name: "Elektrikli El Aletleri", slug: "elektrikli-el-aletleri", parent: null, status: 1 },
      { id: 11, name: "Matkaplar", slug: "matkaplar", parent: { id: 1 }, status: 1 },
      { id: 12, name: "Vidalama Makineleri", slug: "vidalama", parent: { id: 1 }, status: 1 },
      { id: 2, name: "El Aletleri", slug: "el-aletleri", parent: null, status: 1 },
    ];
    this.brands = [
      { id: 1, name: "Bosch", slug: "bosch" },
      { id: 2, name: "Makita", slug: "makita" },
      { id: 3, name: "Stanley", slug: "stanley" },
    ];
    const names = ["Akülü Vidalama 18V", "Darbeli Matkap 750W", "Avuç Taşlama 125mm", "Kombine Pense 180mm", "Tornavida Seti 6'lı"];
    for (let i = 1; i <= n; i++) {
      const brand = this.brands[i % 3] as Json;
      const id = 1000 + i;
      const p: Json = {
        id,
        name: `${brand.name} ${names[i % names.length]} Model-${i}`,
        fullName: null,
        slug: `urun-${i}`,
        sku: `SKU-${i}`,
        barcode: ean13(`869000${String(i).padStart(6, "0")}`),
        stockAmount: i % 7 === 0 ? 0 : 5 + (i % 10),
        price1: 500 + i * 3,
        currency: { id: 1, abbr: "TL", label: "TL" },
        discount: i % 5 === 0 ? 10 : 0,
        discountType: 1,
        buyingPrice: i % 4 === 0 ? 0 : Math.round((500 + i * 3) * 0.65),
        taxIncluded: 1,
        tax: 20,
        status: i % 50 === 0 ? 0 : 1,
        brand: { id: brand.id, name: brand.name },
        categories: [{ id: i % 2 ? 11 : 12 }],
        images: [{ id: i, filename: `img${i}`, extension: "jpg", sortOrder: 1, originalUrl: `//cdn.example.com/p/${i}.jpg`, thumbUrl: `//cdn.example.com/t/${i}.jpg` }],
        pageTitle: i % 3 ? `${brand.name} ${names[i % names.length]}` : "",
        metaDescription: i % 3 ? "Kısa açıklama" : "",
        detail: { id: i, details: `<p>${names[i % names.length]} açıklaması.</p>` },
        createdAt: "2026-01-01 10:00:00",
        updatedAt: "2026-01-02 10:00:00",
        children: opts.withVariants && i === 3 ? [{ id: 90001, name: "Kırmızı", sku: "SKU-3-R", price1: 600, stockAmount: 2, status: 1 }] : [],
      };
      this.products.set(id, p);
    }
    this.comments = [
      { id: 1, title: "Çok iyi", content: "Ürün sağlam, kargo hızlıydı", rank: 5, status: 1, product: { id: 1001 }, createdAt: "2026-02-01 10:00:00" },
      { id: 2, title: "Kötü", content: "Şarj aleti bozuk geldi, iade süreci yavaş", rank: 1, status: 1, product: { id: 1002 }, createdAt: "2026-02-02 10:00:00" },
    ];
  }

  /** Testte bir ürünü değiştirir ve updatedAt'i günceller. */
  touch(id: number, patch: Json) {
    const p = this.products.get(id)!;
    Object.assign(p, patch, { updatedAt: trNow() });
  }

  issueCode() {
    const code = `code_${++this.seq}`;
    this.codes.set(code, Date.now() + 30_000);
    return code;
  }

  private send(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(body === undefined ? "" : JSON.stringify(body));
  }

  private async body(req: http.IncomingMessage) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString("utf8");
  }

  private issueTokens() {
    const access = `at_${++this.seq}`;
    const refresh = `rt_${++this.seq}`;
    this.accessTokens.set(access, Date.now() + this.opts.accessTtlSec * 1000);
    this.refreshTokens.add(refresh);
    const scopes = ["product_read", "category_read", "brand_read", "product_comment_read"].filter((s) => !this.opts.denyScopes.includes(s));
    return { access_token: access, expires_in: this.opts.accessTtlSec, token_type: "bearer", scope: scopes.join(" "), refresh_token: refresh };
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);
    this.requests.push({ method: req.method || "GET", path: url.pathname + url.search, auth: req.headers.authorization });

    if (url.pathname === "/panel/auth") {
      const redirect = url.searchParams.get("redirect_uri")!;
      if (url.searchParams.get("client_id") !== this.opts.clientId) return this.send(res, 400, { error: "invalid_client" });
      const to = new URL(redirect);
      to.searchParams.set("code", this.issueCode());
      to.searchParams.set("state", url.searchParams.get("state") || "");
      res.writeHead(302, { Location: to.toString() });
      return res.end();
    }

    if (url.pathname === "/oauth/v2/token" && req.method === "POST") {
      const form = new URLSearchParams(await this.body(req));
      if (form.get("client_id") !== this.opts.clientId || form.get("client_secret") !== this.opts.clientSecret)
        return this.send(res, 400, { error: "invalid_client", error_description: "The client credentials are invalid" });
      if (form.get("grant_type") === "authorization_code") {
        const exp = this.codes.get(form.get("code") || "");
        if (!exp) return this.send(res, 400, { error: "invalid_grant", error_description: "Code doesn't exist or is invalid for the client" });
        this.codes.delete(form.get("code")!);
        if (exp < Date.now()) return this.send(res, 400, { error: "invalid_grant", error_description: "The authorization code has expired" });
        return this.send(res, 200, this.issueTokens());
      }
      if (form.get("grant_type") === "refresh_token") {
        const rt = form.get("refresh_token") || "";
        if (!this.refreshTokens.has(rt)) return this.send(res, 400, { error: "invalid_grant", error_description: "Invalid refresh token" });
        this.refreshTokens.delete(rt); // rotasyon: eski refresh token artık geçersiz
        return this.send(res, 200, this.issueTokens());
      }
      return this.send(res, 400, { error: "invalid_request", error_description: "Invalid grant_type parameter or parameter missing" });
    }

    if (url.pathname.startsWith("/admin-api/")) {
      const tok = (req.headers.authorization || "").replace(/^Bearer /, "");
      const exp = this.accessTokens.get(tok);
      if (!exp || exp < Date.now()) return this.send(res, 401, { error: "invalid_grant", error_description: "The access token provided is invalid." });
      if (this.opts.rateLimitEvery && this.requests.length % this.opts.rateLimitEvery === 0) return this.send(res, 429, { code: 429, errorMessage: "Too Many Requests" }, { "Retry-After": "0" });
      const path = url.pathname.replace("/admin-api/", "");
      const deny = (scope: string) => this.opts.denyScopes.includes(scope);
      const limit = Math.min(100, Number(url.searchParams.get("limit") || 20));
      const page = Math.max(1, Number(url.searchParams.get("page") || 1));

      if (path === "products" || path === "products/count") {
        if (deny("product_read")) return this.send(res, 403, { code: 403, errorMessage: "Forbidden" });
        let list = [...this.products.values()].sort((a, b) => Number(a.id) - Number(b.id));
        const since = Number(url.searchParams.get("sinceId") || 0);
        if (since) list = list.filter((p) => Number(p.id) > since);
        const upd = url.searchParams.get("startUpdatedAt");
        if (upd) list = list.filter((p) => String(p.updatedAt) >= upd);
        if (path === "products/count") return this.send(res, 200, { total_count: list.length });
        const start = since ? 0 : (page - 1) * limit;
        return this.send(res, 200, list.slice(start, start + limit));
      }
      const m = path.match(/^products\/(\d+)$/);
      if (m) {
        const p = this.products.get(Number(m[1]));
        if (!p) return this.send(res, 404, { code: 404, errorMessage: "Not found" });
        if (req.method === "PUT") {
          const body = JSON.parse(await this.body(req));
          Object.assign(p, body, { updatedAt: trNow() });
        }
        return this.send(res, 200, p);
      }
      const pageOf = (arr: Json[]) => arr.slice((page - 1) * limit, page * limit);
      if (path === "categories") return deny("category_read") ? this.send(res, 403, { code: 403 }) : this.send(res, 200, pageOf(this.categories));
      if (path === "brands") return deny("brand_read") ? this.send(res, 403, { code: 403 }) : this.send(res, 200, pageOf(this.brands));
      if (path === "product_comments") return deny("product_comment_read") ? this.send(res, 403, { code: 403, errorMessage: "Forbidden" }) : this.send(res, 200, pageOf(this.comments));
      if (path === "product_details") {
        const pid = Number(url.searchParams.get("product"));
        const p = this.products.get(pid);
        return this.send(res, 200, p ? [{ ...(p.detail as Json), product: { id: pid } }] : []);
      }
      return this.send(res, 404, { code: 404, errorMessage: "Not found" });
    }
    this.send(res, 404, { error: "not_found" });
  }
}

function trNow() {
  return new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
}

export function ean13(first12: string) {
  const d = first12.split("").map(Number);
  const sum = d.reduce((s, n, i) => s + n * (i % 2 ? 3 : 1), 0);
  return first12 + ((10 - (sum % 10)) % 10);
}
