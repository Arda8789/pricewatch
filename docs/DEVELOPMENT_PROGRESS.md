# Geliştirme durumu (2026-12-10)

## Tamamlanma kriterleri (istem §32)
| # | Kriter | Durum |
|---|---|---|
| 1 | Kayıt ve giriş | ✅ |
| 2 | Mağaza oluşturma | ✅ |
| 3 | IdeaSoft OAuth | ✅ kod + sahte sunucu testi · ⏳ gerçek mağazada denenmedi |
| 4 | UstaPazar bağlanabiliyor | ⏳ Client ID/Secret ve yayın adresi bekleniyor |
| 5–6 | Ürünlerin çekilmesi, senkron | ✅ (tam/artımlı/webhook/silinen tespiti) |
| 7–8 | Rakip ekleme/yönetme, ürün takibi | ✅ |
| 9 | Ürün eşleştirme | ✅ |
| 10 | Fiyat geçmişi | ✅ |
| 11 | Rakip analizleri | ✅ |
| 12–13 | AI gerçek veri + mağaza hafızası | ✅ kod + sahte API testi · ⏳ `ANTHROPIC_API_KEY` bekleniyor |
| 14 | Günlük analiz | ✅ (AI yoksa kurala dayalı, etiketli) |
| 15–18 | Fırsat/tehdit, bildirim, rapor, aksiyon merkezi | ✅ |
| 19–23 | Genel Bakış, bütün sayfalar, iki tema, tasarım sistemi, responsive | ✅ |
| 24–25 | Güvenlik kontrolleri, kritik testler | ✅ |
| 26 | Dokümantasyon | ✅ |
| 27 | GitHub/Railway olmadan yerel geliştirme | ✅ |

## Sıradaki adımlar
1. UstaPazar API kaydı ile ilk gerçek bağlantı ve senkron (yalnızca okuma) — `discountType`, varyant ve görsel alanlarının doğrulanması.
2. `ANTHROPIC_API_KEY` ile AI asistanı ve analizlerin gerçek denemesi.
3. Gerçek rakip siteleriyle tarama denemesi (ağ erişimi olan ortamda).
4. GitHub + Railway (kullanıcı isteyince).
5. Sonraki sürüm: e-posta bildirimi, onaylı fiyat yazma modülü, diğer platform adaptörleri, IdeaSoft App Store çerçeve içi giriş.
