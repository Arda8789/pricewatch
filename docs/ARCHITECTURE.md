# Mimari

## Teknoloji
- **Next.js 16 (App Router) + React 19 + TypeScript**, Tailwind CSS 4. Arayüz istemci bileşenleri; veriler `/api/*` uçlarından.
- **PostgreSQL 16 + Drizzle ORM** (`src/server/db/schema.ts`, göçler `drizzle/`).
- **İş kuyruğu:** PostgreSQL üzerinde (`jobs` tablosu, `FOR UPDATE SKIP LOCKED`). Ek altyapı (Redis) gerekmez; birden çok işçi güvenle çalışır.
- **AI:** Claude API, resmi `@anthropic-ai/sdk` (varsayılan model `claude-opus-5-5`).
- **Grafik:** Recharts. **PDF:** pdfkit (DejaVu Sans, Türkçe karakter). **Excel:** exceljs.

## Katmanlar (`src/server`)
| Modül | Görev |
|---|---|
| `api/` | Tek merkezi yönlendirici (`core.ts`): oturum, CSRF, tenant denetimi, doğrulama, hata yanıtları. Uçlar `routes-*.ts`. Next.js tarafında tek dosya: `src/app/api/[...path]/route.ts`. |
| `auth.ts`, `tenancy.ts` | Kayıt/giriş/oturum; mağaza erişim denetimi (`requireStore`). |
| `integrations/` | **Store Integration Layer.** `types.ts` platformdan bağımsız arayüz (`PlatformAdapter`, `StoreApi`, `NormalizedProduct`); `ideasoft/adapter.ts` IdeaSoft'a özgü her şey; `connection.ts` OAuth, şifreli token saklama/yenileme. |
| `sync/productSync.ts` | **Product Synchronization Service.** Tam/artımlı senkron, içerik özeti ile değişiklik tespiti, fiyat/stok geçmişi, ürün olayları. |
| `competitors/` | **Competitor Monitoring Engine.** `fetcher.ts` (SSRF koruması, robots.txt, hız), `extract.ts` (JSON-LD/microdata/OpenGraph, SEO, kampanya işaretleri), `service.ts` (analiz, keşif, tarama, piyasa hareketleri), `presets.ts`. |
| `matching/engine.ts` | **Product Matching Engine.** Barkod/GTIN, SKU/MPN, marka, model kodu, teknik değer, başlık benzerliği, fiyat makullüğü; güven puanı. |
| `pricing/analytics.ts` | Fiyat konumu, istatistikler, fiyat geçmişi serileri, kâr odaklı fiyat önerisi. |
| `analysis/` | İçerik/SEO denetimi, yorum sınıflandırma, eksik ürünler (`content.ts`), rekabet puanı (`score.ts`), fırsat/tehdit motoru ve günlük özet (`insights.ts`). |
| `ai/` | **AI Intelligence Engine.** İstemci, araçlar, asistan döngüsü, hafıza, arka plan AI analizleri. |
| `notifications.ts` | **Notification Engine** (kanal mimarisi; bugün uygulama içi). |
| `reports/` | **Reporting Engine** (11 rapor türü, PDF/Excel). |
| `tasks.ts` | Aksiyon merkezi. |
| `jobs/` | Kuyruk, işleyiciler, zamanlayıcı, işçi. |

## Çok kiracılı yapı
Kullanıcı → organizasyon (üyelik) → mağaza. Mağazaya ait her tablo `store_id` taşır ve silme zincirlemedir.
Her `/stores/:storeId/...` isteği `requireStore` ile kullanıcının organizasyonuna ait olduğu doğrulanmadan işlenmez;
değilse 404 döner (varlık sızdırılmaz). AI araçları yalnızca çağrının mağazasına bağlıdır; AI hafızası mağaza başınadır.
Test: `tests/api.test.ts → tenant izolasyonu`.

## Veri akışı
1. OAuth → `store.sync(full)` işi → ürünler/kategoriler/markalar/yorumlar.
2. Rakip eklenir → `competitor.analyze` → `competitor.discover` → `competitor.scan` → `matching.run` → `insights.generate`.
3. Zamanlayıcı (dakikada bir): artımlı senkron (6 sa), günlük tam senkron, rakip taraması (12 sa), Türkiye saatiyle 07:00 sonrası günlük analiz + özet, gece bakımı.
4. IdeaSoft webhook (`/api/webhooks/ideasoft`, HMAC doğrulamalı) → senkron işi.

## Güvenlik
- Parola bcrypt(12); oturum çerezi httpOnly + SameSite=Lax (+Secure HTTPS'te); veritabanında yalnızca özet.
- CSRF: değiştiren her istekte `x-csrf-token` + Origin denetimi.
- IdeaSoft client secret / access / refresh token AES-256-GCM ile şifreli (`ENCRYPTION_KEY`). İstemciye gönderilmez.
- SQL: Drizzle parametreli sorgular. XSS: React kaçışı; AI yanıtları kendi güvenli Markdown işleyicimizle (HTML eklenmez).
- Oran sınırlama: giriş (IP+e-posta), kayıt, kullanıcı başına API, AI istekleri.
- Dış istekler: yalnızca herkese açık adresler (her yönlendirmede DNS denetimi), boyut/zaman sınırı.
- Kayıtlarda token/secret/parola/çerez maskelenir (`lib/logger.ts`).
- Güvenlik başlıkları ve CSP: `next.config.ts`. Panel IdeaSoft panelinde çerçevede açılabilir (`frame-ancestors`).

## Önemli kararlar
- **Tek API yönlendiricisi:** kimlik/tenant/CSRF/hata işleme tek yerde; uçlar Next.js olmadan test edilebilir.
- **Postgres kuyruğu:** tek bağımlılık, işlem güvenliği, kolay Railway kurulumu.
- **Pazaryerlerinde katalog taraması yok:** resmi API'ler yalnızca satıcının kendi ürünleri için; yalnızca kullanıcının eklediği ürün sayfaları, robots.txt'ye uygun okunur.
- **Eşleşmeler otomatik onaylanmaz:** analizlere onaylı ya da güveni ≥80 olanlar girer, “doğrulanmamış” etiketiyle.
- **Fiyat değişikliği uygulanmaz:** ilk sürümde yalnızca öneri + onaylı görev. (`IdeasoftApi.updateProductPrice` yazma güvenliğiyle hazır ama arayüze bağlı değil.)
