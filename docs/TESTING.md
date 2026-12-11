# Testler

| Komut | Kapsam |
|---|---|
| `npm test` | Vitest, `pricewatch_test` veritabanında (her testten önce tablolar boşaltılır). Gerçek IdeaSoft, Claude ya da internete istek gitmez. |
| `npm run test:e2e` | Playwright: uygulamayı 3999 portunda sahte servislerle başlatıp kayıt → kurulum → OAuth → canlı senkron → rakip → Genel Bakış → tema → çıkış akışını tarayıcıda dener. |
| `npm run typecheck`, `npm run lint`, `npm run build` | Tip, lint, üretim derlemesi |

Sahteler (`tests/fakes/`): `ideasoft.ts` (OAuth + Admin API, refresh rotasyonu, 429, izin reddi), `shop.ts` (robots, sitemap, JSON-LD/microdata ürün sayfaları, kampanya metni), `anthropic.ts` (Messages API).

## Son çalıştırma (2026-12-10)
- `npm test`: **29/29 geçti** — `ideasoft-sync` (8), `competitors` (10), `api` (5), `pipeline` (6).
- `npm run test:e2e`: **başarılı** (10 adım).
- `typecheck`: hatasız. `lint`: 0 hata. `next build`: başarılı.
- Arayüz: bütün sayfalar açık ve koyu temada ekran görüntüsüyle kontrol edildi; mobil (390px) Genel Bakış ve Fiyat ve Piyasa kontrol edildi.

## Kapsanan kritik davranışlar
OAuth state tek kullanımlık; tokenlar şifreli; token yenileme + rotasyon; reddedilen refresh → bağlantı koptu; sayfalama; 429 bekleme; zorunlu izin eksikse açık hata; artımlı/tam senkron, silinen ürün; fiyat/stok geçmişi; robots.txt; özel IP engeli; JSON-LD/microdata; kampanya başlangıç/bitiş; eşleştirme puanları (barkod, farklı model/teknik değer/marka); reddedilen eşleşmenin tekrar önerilmemesi; fiyat konumu ve öneri; tenant izolasyonu (7 uç); CSRF; AI araç döngüsü, hafıza ve hafıza izolasyonu; iş zinciri; zamanlayıcı tekilleştirme; webhook imzası; 11 rapor türü ve PDF/Excel; bildirim tercihleri; puanda “veri yetersiz”.
