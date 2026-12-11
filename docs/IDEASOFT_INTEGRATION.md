# IdeaSoft entegrasyonu

Resmi kaynaklar (2026-12-10'da incelendi; OpenAPI: Admin 3.2.0, OAuth 1.0.0):
- Store API: https://ideasoft.dev/tr/store-api
- Admin API: https://ideasoft.dev/tr/admin-api
- OAuth: https://ideasoft.dev/tr/oauth

Kod: `src/server/integrations/ideasoft/adapter.ts`, `src/server/integrations/connection.ts`.

## OAuth (authorization code)
1. Mağaza panelinde **Entegrasyonlar → API → Ekle**: Redirect URL = `<APP_URL>/api/integrations/ideasoft/callback`. Client ID/Secret sistem üretir. İzinler istek başına değil, bu kayıtta sabittir.
2. `GET https://{mağaza}/panel/auth?client_id&response_type=code&state&redirect_uri` — state 15 dk, tek kullanımlık, başlatan kullanıcıya bağlı.
3. Dönüş `?code&state` (kod **30 saniye** geçerli) ya da `?error=access_denied`.
4. `POST https://{mağaza}/oauth/v2/token` (form): `grant_type=authorization_code, client_id, client_secret, code, redirect_uri`.
5. Access token **24 saat**; refresh token **2 ay**, her kullanımda **yenilenir (rotate)**. PriceWatch süresi 5 dk'dan az kalınca satır kilidiyle (FOR UPDATE) yeniler; yeni refresh token aynı işlemde saklanır. 400/401 ile reddedilirse bağlantı “koptu” olur, kritik bildirim gönderilir.

## Gerekli izinler
Zorunlu: `product_read`, `category_read`, `brand_read`. İsteğe bağlı: `product_comment_read` (yorum analizi). İlerisi için: `product_update` (onaylı fiyat yazma — kapalı).
Senkron başında uçlar denenerek izinler doğrulanır; zorunlu izin yoksa açık hata.

## Kullanılan uçlar (Admin API, `Authorization: Bearer`)
| Uç | Kullanım |
|---|---|
| `GET /admin-api/products?limit=100&sort=id&sinceId=` | Sayfalama (limit en çok 100; sinceId ≥1) |
| `…&startUpdatedAt=yyyy-mm-dd hh:mm:ss` | Artımlı senkron (2 sa örtüşme; Türkiye saati) |
| `GET /admin-api/products/count` | `{"total_count": n}` |
| `GET /admin-api/categories`, `/brands` | `page`/`limit` ile |
| `GET /admin-api/product_comments` | Mağaza yorumları (`rank`, `content`, `product`) |
| `GET /admin-api/product_details?product=` | Açıklama senkronda gelmezse tek ürün için |
| `GET/PUT /admin-api/products/{id}` | Yalnızca onaylı fiyat yazımı için (arayüzde kapalı) |

Ürün alanları: `id, name, fullName, slug, sku, barcode, price1, discount, discountType, buyingPrice, currency{abbr}, tax, taxIncluded, stockAmount, status, brand, categories, images{originalUrl, thumbUrl, alt}, pageTitle, metaDescription, detail{details}, shortDetails, searchKeywords, children (varyantlar), parent, createdAt, updatedAt`.
- **İndirimli fiyat:** `discountType=1` → yüzde; `0` → `discount` indirimli fiyatın kendisidir (SEOVisi'de UstaPazar üzerinde gözlemlendi; ilk gerçek senkronda doğrulanacak).
- `buyingPrice=0` girilmemiş sayılır (null). Varyantlar `children` içinde; `parent` dolu kayıtlar üst düzey ürün sayılmaz.
- Vitrin ürün adresi `https://{alan}/urun/{slug}` (SEOVisi'de doğrulandı).

## Hız sınırı ve hatalar
Belgeye göre 429 sınırı dinamik. Mağaza başına jeton kovası (`IDEASOFT_MAX_RPM`, varsayılan 240/dk); 429 ve 5xx'te `Retry-After`/üstel bekleme ile en çok 5 deneme; 401'de bir kez token yenileme; diğer 4xx tekrar denenmez. Hata gövdesi `{code, errorMessage, errorCode, errors}` Türkçe mesaja çevrilir (`x-ideasoft-locale: tr`).

## Webhook
`POST /api/webhooks/ideasoft` — imza `base64(HMAC-SHA256(ham gövde, client_secret))`, başlık `X-Ideashop-Hmac-Sha256`. Gövde `{"product/update": {...}, "domain": ...}`. Doğrulanınca olay kaydedilir, 3 sn içinde 200 döner, senkron işi kuyruğa girer. IdeaSoft panelinde webhook adresi olarak tanımlanmalıdır (product/create|update|delete).

## SEOVisi / Sorbiv'den alınanlar
Sorbiv deposunda yalnızca iskelet vardı. SEOVisi'den: OAuth adresleri, token yenileme ve 429 bekletme mantığı, `discountType` yorumu, `/urun/` vitrin yolu, yazma güvenliği (önce oku → yaz → geri okuyup doğrula), “gerçek mağazaya test amaçlı yazma” yasağı (testler sahte IdeaSoft ile: `tests/fakes/ideasoft.ts`).
Değiştirilenler: dosya/SQLite yerine Postgres çok kiracılı yapı, token yenilemede satır kilidi (çok işçi güvenliği), artımlı senkron (`startUpdatedAt`), platform arayüzünün ortak veri modeline normalleştirme.

## Henüz gerçek mağazada doğrulanmayanlar
Bkz. `KNOWN_LIMITATIONS.md` → IdeaSoft.
