# AI sistemi

## Bileşenler
- `ai/client.ts`: Claude istemcisi. Model `AI_MODEL` (varsayılan `claude-opus-5-5`), uyarlamalı düşünme, effort `medium` (`AI_EFFORT`), sunucu tarafı yedek model (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`). Adres her zaman açıkça verilir. Reddetme (`stop_reason: refusal`) ele alınır.
- `ai/tools.ts`: Mağazaya bağlı araçlar — `get_store_overview, get_store_products, get_competitors, get_competitor_products, compare_product_prices, get_price_history, get_price_recommendation, analyze_product_content, analyze_competitor, find_product_opportunities, get_opportunities_threats, get_recent_market_changes, get_reviews_summary, generate_competitive_report, create_action_task, save_memory`. Girdi zod ile doğrulanır; hiçbir araç IdeaSoft'a yazmaz; `create_action_task` yalnızca onay bekleyen öneri ekler.
- `ai/assistant.ts`: Elle yazılmış araç döngüsü (en çok 10 adım). Neden elle: araçlar mağaza kimliğine bağlanmalı, ilerleme kullanıcıya SSE ile akmalı, her adım kaydedilmeli. Konuşma geçmişi yalnızca sona eklenir; her turun ham blokları (düşünme ve araç blokları dahil) aynen geri gönderilir. Sistem talimatı önbelleklenir, mağaza hafızası ondan sonra gelir.
- `ai/memory.ts`: Mağazaya özel hafıza (tercih, hedef, mağaza bilgisi, rakip notu, karar). Asistan `save_memory` ile yazar; görev kabul/ret kararları otomatik “karar” olarak eklenir. Her istekte sistem talimatına eklenir.
- `ai/analyses.ts`: Yapılandırılmış çıktılı (zod şeması) arka plan analizleri — günlük özet, rakip keşfi (web araması + adres doğrulaması), ürün içerik taslağı (rakip metni kopyalanmaz, eksik bilgi uydurulmaz), yorum sınıflandırma, %60–79 eşleşmelerin doğrulanması, strateji raporu anlatısı.

## İlkeler (sistem talimatında)
Mağazaya özgü her bilgi araçtan gelir; veri yoksa söylenir. Her veri yanıtı “Kaynak · Veri tarihi · Güven — varsayımlar” satırıyla biter. Kârlılık-rekabet dengesi; hafızadaki tercihler önceliklidir. Doğrulanmamış eşleşmeler belirtilir.

## AI yokken
`ANTHROPIC_API_KEY` yoksa asistan/keşif/içerik üretimi açıkça “yapılandırılmamış” der. Günlük özet, fırsat/tehdit, puan, fiyat önerisi, yorum sınıflandırma **kurala dayalı** çalışır ve “Kurala dayalı” etiketiyle gösterilir.

## Kurala dayalı analizler
- Fiyat önerisi (`pricing/analytics.ts → recommendPrice`): strateji (kâr/dengeli/rekabet), min/hedef marj, stokta olmayan rakiplerin dışlanması, 30 günlük oynaklık, onay durumu → öneri, taban fiyat, beklenen marj, güven.
- Fırsat/tehdit (`analysis/insights.ts`): pahalı (≥%5), fiyat artırma alanı, bütün rakiplerde stok yok, sizde stok yok, yeni kampanyalar, rakip fiyat artışı, eksik ürünler, içerik eksikleri, sık şikâyet, puan düşüşü.
- Rekabet puanı (`analysis/score.ts`): 6 bileşen, ağırlıklı; verisi yetersiz bileşen 0 sayılmaz.
- İçerik denetimi ve yorum konuları (`analysis/content.ts`).

## PriceWatch sistem bilgi hafızası
`knowledge_entries` tablosu: teknik kararlar, entegrasyon bilgileri, test sonuçları, sürüm notları. `npm run knowledge:sync` bu klasördeki belgeleri yükler; bu belgeler kaynak kabul edilir.
