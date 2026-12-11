# Bilinen sınırlamalar

## IdeaSoft
- Gerçek bir IdeaSoft mağazasına henüz bağlanılmadı (anahtar yok). Davranış resmi belgeye ve SEOVisi'nin UstaPazar gözlemlerine göre yazıldı; sahte sunucuyla test edildi.
- `discountType=0` yorumu (indirim alanı = indirimli fiyat) SEOVisi gözlemine dayanır; ilk senkronda doğrulanmalı.
- `startUpdatedAt` saat dilimi belgede belirtilmemiş; Türkiye saati varsayıldı ve 2 saat örtüşmeyle güvenceye alındı.
- Liste yanıtında `detail.details` gelmezse açıklama boş kalır; ürün sayfasında “IdeaSoft'tan oku” ile tek tek okunur.
- Maliyet (`buyingPrice`) girilmemişse marj ve taban fiyat hesaplanmaz (uydurulmaz).
- App Store çerçeve içi açılış (imzalı mağaza bilgisi, abonelik bildirimi) IdeaSoft'un App Store belgelerine göre ayrıca eklenecek. SameSite=Lax çerez çerçeve içinde çalışmayabilir; panel yeni sekmede açılmalı.
- Yerelde http yönlendirme adresini IdeaSoft kabul etmeyebilir; o zaman yayın adresiyle bağlanmak gerekir.

## Rakip verisi
- Yalnızca sayfada yapılandırılmış veri (schema.org JSON-LD, microdata, OpenGraph) olan sitelerde fiyat okunur. Yalnızca HTML metinde fiyat olan siteler “sınırlı erişim” olarak işaretlenir.
- Pazaryerleri ve fiyat karşılaştırma siteleri çoğunlukla bot koruması uygular; bu durumda takip yapılamaz ve kullanıcıya bildirilir. Koruma aşılmaz. Pazaryerinde birden çok satıcı teklifi yalnızca sayfa JSON-LD'de `offers` olarak veriyorsa okunur.
- JavaScript ile sonradan yüklenen fiyatlar okunmaz (başsız tarayıcı kullanılmıyor).
- Kampanya tespiti sayfa metnindeki işaretlere dayanır (sinyal; kesin bilgi değil). Kupon kodlarının geçerliliği denetlenmez.
- Rakip blog içerik analizi ve kırık bağlantı taraması bu sürümde yok; SEO karşılaştırması ürün sayfası ve ana sayfa düzeyinde.
- Bu geliştirme ortamının ağ izinleri dar olduğundan gerçek rakip siteleri burada taranmadı.

## AI
- `ANTHROPIC_API_KEY` olmadan AI özellikleri kapalıdır. Gerçek API ile uçtan uca deneme yapılmadı (sahte API ile araç döngüsü test edildi).
- Rakip keşfinde web araması organizasyonda kapalıysa öneriler model bilgisine dayanır ve “doğrulanmamış” etiketlenir.
- Konuşma geçmişi çok uzarsa (bağlam sınırı) sıkıştırma henüz yok; yeni konuşma önerilir.

## Altyapı
- Oran sınırlayıcı bellek içidir; birden çok web süreci varsa ortak depoya taşınmalı.
- Bildirim yalnızca uygulama içi; e-posta kanalı mimaride hazır, uygulanmadı.
- Mağaza başına tek organizasyon sahibi; ekip davet ekranı yok (veri modeli destekliyor).
- Fiyatı IdeaSoft'a yazma kodu var ama arayüze bağlı değil (ilk sürümde yalnızca öneri).
