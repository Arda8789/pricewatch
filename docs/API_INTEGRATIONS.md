# API entegrasyonları

| Servis | Durum | Yöntem | Yapılandırma |
|---|---|---|---|
| IdeaSoft Admin API + OAuth | Uygulandı, sahte sunucuyla test edildi; gerçek mağazada bekliyor | OAuth 2.0 authorization code | Mağaza başına Client ID/Secret (kurulum ekranı) ya da `IDEASOFT_CLIENT_ID/SECRET` |
| IdeaSoft Webhook | Uygulandı | HMAC-SHA256 | IdeaSoft panelinde adres tanımı |
| Claude API (Anthropic) | Uygulandı, sahte API ile test edildi; gerçek anahtar yok | `@anthropic-ai/sdk` | `ANTHROPIC_API_KEY`, `AI_MODEL` |
| Claude web araması | AI rakip keşfinde | Sunucu aracı `web_search_20260318` | Organizasyonda web araması açık olmalı; kapalıysa model bilgisine düşer ve “doğrulanmamış” etiketlenir |
| Rakip web siteleri | Uygulandı | Herkese açık sayfalar, schema.org JSON-LD/microdata/OpenGraph, sitemap, robots.txt | — |
| Pazaryerleri (Trendyol, Hepsiburada, n11, Amazon TR, ÇiçekSepeti, Pazarama) | Yalnızca eklenen ürün sayfaları | Aynı okuyucu, robots.txt'ye uygunsa | Resmi rakip-fiyat API'si yok (satıcı API'leri yalnızca kendi ürünleri için) |
| Akakçe, Cimri | Yalnızca eklenen ürün sayfaları | Aynı | Herkese açık veri API'si yok |

## PriceWatch iç API'si
Tümü `/api` altında JSON. Oturum çerezi + değiştiren isteklerde `x-csrf-token` (CSRF belirteci `/api/auth/me`'den).
Mağaza uçları `/api/stores/:storeId/...`: `overview, products, products/:id(/price-history|/recommendation|/ai-content|/description), filters,
competitors(/presets|/:id(/scan|/analyze|/discover|/products)), competitor-products, competitors/discover-ai, competitors-discovery,
matches(/:id/decision|/bulk|/manual), matching/run, prices, events, campaigns, content, reviews(/analyze), missing-products,
insights(/refresh|/:id|/:id/task), summary/refresh, score, tasks(/:id|/:id/history), notifications(/read), reports(/:id|/:id/download?format=pdf|xlsx),
ai/conversations(/:id(/messages → SSE)), ai/memory(/:id), connect, disconnect, sync, permissions, jobs(/:id), logs`.
Genel: `auth/register|login|logout|me`, `me/preferences`, `stores`, `integrations/ideasoft/callback`, `webhooks/ideasoft`, `health`.
