# Veritabanı şeması

Kaynak: `src/server/db/schema.ts`. Göç: `npm run db:generate` (şema değişince) → `npm run db:migrate`.

| Tablo | İçerik |
|---|---|
| users, sessions, organizations, memberships, user_preferences | Kimlik, oturum (token özeti + CSRF), üyelik ve rol, tema/kenar çubuğu/aktif mağaza/bildirim tercihleri |
| stores | Mağaza (org'a bağlı), alan adı, platform, durum, ayarlar (strateji, marjlar, tarama/senkron sıklığı) |
| store_integrations, oauth_states | Şifreli anahtarlar ve tokenlar, izinler, senkron zamanları; tek kullanımlık OAuth state |
| categories, brands | Mağaza kataloğu (dış kimlikle tekil) |
| store_products, product_variants | Normalleştirilmiş ürünler (fiyat, indirimli fiyat, maliyet, stok, SEO alanları, görseller, içerik özeti) |
| product_events | Mağaza ürün değişiklik kaydı (yeni, güncellendi, silindi, fiyat, stok) |
| price_history, stock_history | Hem mağaza hem rakip ürünleri için ayrı ama ilişkili geçmiş |
| competitors, competitor_products, product_offers | Rakipler, takip edilen ürün sayfaları ve okunan alanlar, pazaryeri satıcı teklifleri |
| product_matches | Eşleşmeler: güven, yöntem, gerekçeler, durum (suggested/confirmed/rejected), karar veren |
| market_events, campaigns | Rakip hareketleri; kampanyalar (başlangıç/bitiş, parmak iziyle tekil) |
| reviews, seo_snapshots | Mağaza ve rakip yorumları (duygu, konu); site SEO anlık görüntüleri |
| insights, analysis_results, score_snapshots | Fırsat/tehditler (parmak izi), AI/kural analiz sonuçları, puan geçmişi |
| ai_conversations, ai_messages, ai_memory | Konuşmalar (modele geri gönderilen ham bloklar dahil), mağazaya özel hafıza |
| notifications, tasks, task_events, reports | Bildirimler (tekilleştirme anahtarı), görevler ve geçmişi, raporlar |
| jobs | İş kuyruğu (SyncJobs/MonitoringJobs bu tablodaki `type` ile: `store.sync`, `competitor.scan` …) |
| host_states, webhook_events, system_logs, knowledge_entries | robots.txt önbelleği ve site bekleme durumu, gelen webhooklar, sistem kayıtları, sistem bilgi hafızası |

Önemli indeksler: ürünlerde `(store_id, external_id)` tekil, barkod/SKU; geçmişlerde `(ürün, zaman)`; hareketlerde `(store_id, occurred_at)`;
kuyrukta `(status, run_at, priority)` ve aktif işler için kısmi tekil `dedupe_key`.
Saklama: fiyat geçmişi 400 gün, satıcı teklifleri 90 gün, sistem kayıtları 30 gün, biten işler 14 gün (`maintenance.cleanup`).
