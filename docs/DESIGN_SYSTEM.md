# Tasarım sistemi

Kaynak: `src/app/globals.css` (tokenlar), `src/components/ui/index.tsx` (bileşenler), `src/components/app/*`.

## Tokenlar
Bütün renkler rol tokenıdır; bileşenlerde sabit renk yok. İki tema ayrı ayrı tasarlandı (`html[data-theme=light|dark]`):
- Yüzeyler: `bg, bg-elev, surface-1/2/3, surface-hover`, kenarlık `line, line-strong`.
- Metin: `ink-1` (birincil), `ink-2`, `ink-3` — iki temada da WCAG AA (≥4.5:1) ölçüldü.
- Vurgu: `accent` (mor), `accent-2` (elektrik mavisi), `lavender`; `accent-solid`+`on-accent` düğmeler (≥4.8:1).
- Durum: `success` (yeşil), `warning` (amber), `danger` (kırmızı), `info` (mavi) ve `*-soft` zeminleri. Durum rengi hiçbir zaman tek başına anlam taşımaz (ikon + etiket).
- Koyu tema saf siyah kullanmaz (#090a17 → #1d2142 katmanları).

## Köşe ve gölge
Kart 20px (`--radius-card`), iç öğe 14, kontrol 12, küçük 8, hap 999. Gölgeler `--shadow-md/lg` temaya göre.

## Tipografi
Inter (yerel, Türkçe alt kümeli woff2), başlıklar Inter Display.

## Grafik paleti
Sıra sabit ve renk körlüğü denetiminden geçti (açık ve koyu yüzeyde): 1 mor (mağazanız), 2 turuncu, 3 turkuaz, 4 kırmızı, 5 mavi, 6 sarı, 7 pembe, 8 yeşil.
Tek eksen, ince çizgiler, ızgara geri planda, her grafikte ipucu ve ≥2 seride açıklama. Fiyat geçmişi basamaklı çizgidir.

## Hareket
Kısa giriş animasyonları (`fade-up`, `scale-in`, `slide-in`), iskelet ışıltısı, AI analiz göstergesi, galaksi alanında yavaş süzülme. `prefers-reduced-motion` ile hepsi durur. Tema geçişinde 250 ms renk geçişi.

## Genel Bakış imzası
`components/app/galaxy.tsx`: saf SVG gezegen, halka, ışık çizgileri; yalnızca Genel Bakış ve giriş ekranında. Görsel dosya yok; tek bulanıklık filtresi.
Referans görsel (2026-12-10) esas alındı: kutusuz karşılama alanı, sağ üstte parlayan küre (`HeroSky`), ince akışkan dalga çizgileri ve seyrek yıldızlar; zeminde sağ üstten yumuşak mor ortam ışığı (`--ambient`).

## Navigasyon
Varsayılan: 88px ikon şeridi (referanstaki gibi) — üstte hap içinde yıldız logo, aktif öğe mor-mavi gradyanlı yumuşak kare, altta tema ve Ayarlar. İstenirse etiketli geniş menüye açılır (tercih kaydedilir). Mobilde çekmece menü. Alt özellikler sayfa içi sekmeler.

## Kart dili
Başlık "İkon Başlık · kısa alt başlık" tek satırda, sağda hap rozet ya da bağlantı. İçerik koyu iç karolarla (`rounded-[14px] bg-surface-2 border-line`), vurgu şeritleri ve skor kartı mor→mavi saydam gradyanla. Genel Bakış: üstte 3 kart (AI Özeti, Rakip Hareketleri zaman çizelgesi, Fiyat Rekabeti brifingi), altta Otomasyonlar ve Bugünün Odağı + Rekabet Skoru.
