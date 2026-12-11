/** Sahte rakip mağaza sitesi (yalnızca testler): robots.txt, sitemap, JSON-LD / microdata ürün sayfaları. */
import http from "node:http";
import type { AddressInfo } from "node:net";

export type FakeItem = { slug: string; name: string; brand: string; gtin?: string; sku?: string; price: number; listPrice?: number; inStock: boolean; format?: "jsonld" | "microdata" | "none"; rating?: number; reviews?: number };

export class FakeShop {
  server: http.Server;
  port = 0;
  items = new Map<string, FakeItem>();
  robots = "User-agent: *\nDisallow: /hesap/\n";
  homepageBanner = "Tüm siparişlerde ücretsiz kargo! Sepette %10 indirim fırsatı";
  blockAll = false;
  hits: string[] = [];
  constructor() {
    this.server = http.createServer((req, res) => this.handle(req, res));
  }
  async start() {
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }
  stop() {
    return new Promise<void>((r) => this.server.close(() => r()));
  }
  get origin() {
    return `http://127.0.0.1:${this.port}`;
  }
  add(i: FakeItem) {
    this.items.set(i.slug, { format: "jsonld", ...i });
  }
  private handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url || "/", this.origin);
    this.hits.push(url.pathname);
    const send = (status: number, body: string, type = "text/html; charset=utf-8") => {
      res.writeHead(status, { "Content-Type": type });
      res.end(body);
    };
    if (this.blockAll && url.pathname !== "/robots.txt") return send(403, "<html>Access denied</html>");
    if (url.pathname === "/robots.txt") return send(200, this.robots + `Sitemap: ${this.origin}/sitemap.xml\n`, "text/plain");
    if (url.pathname === "/sitemap.xml")
      return send(200, `<?xml version="1.0"?><sitemapindex><sitemap><loc>${this.origin}/sitemap-products.xml</loc></sitemap></sitemapindex>`, "application/xml");
    if (url.pathname === "/sitemap-products.xml")
      return send(200, `<?xml version="1.0"?><urlset>${[...this.items.keys()].map((s) => `<url><loc>${this.origin}/urun/${s}</loc></url>`).join("")}<url><loc>${this.origin}/kategori/matkap</loc></url></urlset>`, "application/xml");
    if (url.pathname === "/") return send(200, `<html><head><title>Rakip Yapı Market | Hırdavat</title><meta property="og:site_name" content="Rakip Yapı"></head><body><div class="banner">${this.homepageBanner}</div><a href="/urun/${[...this.items.keys()][0] ?? ""}">ürün</a></body></html>`);
    const m = url.pathname.match(/^\/urun\/(.+)$/);
    if (m) {
      const it = this.items.get(m[1]);
      if (!it) return send(404, "<html>Sayfa bulunamadı</html>");
      return send(200, this.page(it));
    }
    send(404, "not found");
  }
  private page(it: FakeItem) {
    const head = `<title>${it.name} - Rakip Yapı</title><meta name="description" content="${it.name} en uygun fiyatla">`;
    if (it.format === "microdata")
      return `<html><head>${head}</head><body><div itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">${it.name}</h1><span itemprop="brand">${it.brand}</span><meta itemprop="gtin13" content="${it.gtin ?? ""}"><div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><meta itemprop="price" content="${it.price}"><meta itemprop="priceCurrency" content="TRY"><link itemprop="availability" href="https://schema.org/${it.inStock ? "InStock" : "OutOfStock"}"></div></div></body></html>`;
    if (it.format === "none") return `<html><head>${head}</head><body><h1>${it.name}</h1><span>${it.price} TL</span></body></html>`;
    const ld = {
      "@context": "https://schema.org",
      "@type": "Product",
      name: it.name,
      brand: { "@type": "Brand", name: it.brand },
      sku: it.sku,
      gtin13: it.gtin,
      image: [`${this.origin}/img/${it.slug}.jpg`],
      aggregateRating: it.rating ? { "@type": "AggregateRating", ratingValue: it.rating, reviewCount: it.reviews ?? 1 } : undefined,
      review: it.reviews ? [{ "@type": "Review", reviewBody: "Kargo geç geldi ama ürün iyi", reviewRating: { ratingValue: 3 }, datePublished: "2026-11-01" }] : undefined,
      offers: {
        "@type": "Offer",
        price: String(it.price),
        priceCurrency: "TRY",
        availability: `https://schema.org/${it.inStock ? "InStock" : "OutOfStock"}`,
        seller: { "@type": "Organization", name: "Rakip Yapı" },
        priceSpecification: it.listPrice ? [{ "@type": "UnitPriceSpecification", priceType: "https://schema.org/ListPrice", price: it.listPrice, priceCurrency: "TRY" }] : undefined,
      },
    };
    return `<html><head>${head}<script type="application/ld+json">${JSON.stringify(ld)}</script></head><body><h1>${it.name}</h1><p>Açıklama metni burada.</p></body></html>`;
  }
}
