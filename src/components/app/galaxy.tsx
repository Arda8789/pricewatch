"use client";
/**
 * Genel Bakış üst alanının görsel imzası: gezegen, yumuşak mor-mavi ışıklar ve ince akışkan ışık çizgileri.
 * Saf SVG; tek bir bulanıklık filtresi ve birkaç yavaş CSS animasyonu (reduced-motion'da durur). Görsel dosya yok.
 */
import { cn } from "@/components/ui";

export function Galaxy({ className, variant = "hero" }: { className?: string; variant?: "hero" | "auth" }) {
  const stars = [
    [62, 40, 1.1],
    [140, 110, 0.8],
    [230, 30, 1.3],
    [330, 160, 0.7],
    [410, 60, 1],
    [520, 200, 0.9],
    [600, 40, 1.2],
    [690, 130, 0.8],
    [760, 220, 1],
    [480, 18, 0.7],
    [300, 250, 0.9],
    [820, 70, 0.8],
    [880, 190, 1.1],
    [160, 230, 0.7],
  ];
  return (
    <div className={cn("pointer-events-none overflow-hidden", className)} aria-hidden>
      <svg viewBox="0 0 900 300" preserveAspectRatio={variant === "auth" ? "xMidYMid slice" : "xMaxYMid slice"} className="h-full w-full">
        <defs>
          <radialGradient id="gx-glow1" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#7b5cff" stopOpacity="0.55" />
            <stop offset="1" stopColor="#7b5cff" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="gx-glow2" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#2f7bff" stopOpacity="0.4" />
            <stop offset="1" stopColor="#2f7bff" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="gx-planet" cx="0.34" cy="0.3" r="0.85">
            <stop offset="0" stopColor="#d7d0ff" />
            <stop offset="0.22" stopColor="#9c8cff" />
            <stop offset="0.55" stopColor="#4c3fd6" />
            <stop offset="0.85" stopColor="#1d1a63" />
            <stop offset="1" stopColor="#0d0c33" />
          </radialGradient>
          <radialGradient id="gx-shade" cx="0.78" cy="0.8" r="0.75">
            <stop offset="0.35" stopColor="#05061a" stopOpacity="0" />
            <stop offset="1" stopColor="#05061a" stopOpacity="0.85" />
          </radialGradient>
          <linearGradient id="gx-atmo" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#b9adff" stopOpacity="0.9" />
            <stop offset="1" stopColor="#4c86ff" stopOpacity="0.15" />
          </linearGradient>
          <linearGradient id="gx-line" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8c7bff" stopOpacity="0" />
            <stop offset="0.45" stopColor="#a79bff" stopOpacity="0.85" />
            <stop offset="1" stopColor="#4f8cff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="gx-ring" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#c9c1ff" stopOpacity="0" />
            <stop offset="0.3" stopColor="#c9c1ff" stopOpacity="0.55" />
            <stop offset="0.7" stopColor="#7aa6ff" stopOpacity="0.45" />
            <stop offset="1" stopColor="#7aa6ff" stopOpacity="0" />
          </linearGradient>
          <filter id="gx-blur" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="18" />
          </filter>
          <clipPath id="gx-front">
            <rect x="0" y="150" width="900" height="200" />
          </clipPath>
        </defs>

        <circle cx="690" cy="140" r="220" fill="url(#gx-glow1)" />
        <circle cx="560" cy="260" r="180" fill="url(#gx-glow2)" />

        {stars.map(([x, y, r], i) => (
          <circle key={i} cx={x} cy={y} r={r} fill="#fff" opacity={0.35 + (i % 4) * 0.12} style={{ animation: `pulse-soft ${3 + (i % 5)}s ease-in-out ${i * 0.4}s infinite` }} />
        ))}

        {/* akışkan ışık çizgileri */}
        <g fill="none" strokeLinecap="round">
          <path d="M-20 230 C 180 150, 360 270, 560 170 S 860 90, 940 140" stroke="url(#gx-line)" strokeWidth="1.2" strokeDasharray="1400" strokeDashoffset="1400" style={{ animation: "dash 3.2s cubic-bezier(.22,1,.36,1) .2s forwards" }} />
          <path d="M-20 260 C 200 200, 380 300, 600 210 S 860 140, 940 190" stroke="url(#gx-line)" strokeWidth="0.8" opacity="0.6" strokeDasharray="1400" strokeDashoffset="1400" style={{ animation: "dash 3.6s cubic-bezier(.22,1,.36,1) .5s forwards" }} />
          <path d="M80 300 C 300 220, 480 280, 700 120" stroke="url(#gx-line)" strokeWidth="0.6" opacity="0.45" strokeDasharray="1400" strokeDashoffset="1400" style={{ animation: "dash 4s cubic-bezier(.22,1,.36,1) .8s forwards" }} />
        </g>

        <g style={{ animation: "float 9s ease-in-out infinite", transformOrigin: "700px 150px" }}>
          {/* halkanın arka yarısı */}
          <ellipse cx="700" cy="152" rx="150" ry="26" fill="none" stroke="url(#gx-ring)" strokeWidth="2.2" opacity="0.55" transform="rotate(-14 700 152)" />
          {/* atmosfer */}
          <circle cx="700" cy="150" r="92" fill="#6d5cff" opacity="0.35" filter="url(#gx-blur)" />
          <circle cx="700" cy="150" r="86" fill="url(#gx-planet)" />
          <circle cx="700" cy="150" r="86" fill="url(#gx-shade)" />
          <circle cx="700" cy="150" r="86.5" fill="none" stroke="url(#gx-atmo)" strokeWidth="1.2" opacity="0.8" />
          {/* yüzey bantları */}
          <g opacity="0.18" fill="none" stroke="#e5e0ff" strokeWidth="1">
            <path d="M622 128 Q 700 112 778 132" />
            <path d="M616 152 Q 700 140 784 156" />
            <path d="M626 178 Q 700 170 774 182" />
          </g>
          {/* halkanın ön yarısı */}
          <g clipPath="url(#gx-front)">
            <ellipse cx="700" cy="152" rx="150" ry="26" fill="none" stroke="url(#gx-ring)" strokeWidth="2.6" transform="rotate(-14 700 152)" />
          </g>
          {/* küçük uydu */}
          <g style={{ animation: "orbit 40s linear infinite", transformOrigin: "700px 150px" }}>
            <circle cx="845" cy="112" r="4.5" fill="#c9c1ff" />
            <circle cx="845" cy="112" r="9" fill="#c9c1ff" opacity="0.15" />
          </g>
        </g>
      </svg>
    </div>
  );
}

/**
 * Genel Bakış karşılama alanının gökyüzü: kutusuz, zeminle bütünleşik. Parlayan küre + akışkan dalga çizgileri +
 * seyrek yıldızlar. Açık temada aynı kompozisyon daha yumuşak tonlarla.
 */
export function HeroSky({ className }: { className?: string }) {
  const stars = [
    [120, 40, 1], [210, 96, 0.8], [300, 28, 1.2], [372, 120, 0.7], [452, 60, 1], [530, 22, 0.8], [560, 150, 0.9],
    [640, 48, 1.1], [700, 128, 0.7], [760, 30, 0.9], [812, 92, 1], [880, 140, 0.8], [905, 46, 1.2], [600, 190, 0.7],
  ];
  // Kürenin altından geçen, birbirine yakın ince dalga çizgileri (referanstaki "akış")
  const waves = Array.from({ length: 14 }, (_, i) => {
    const o = i * 5.5;
    return `M-20 ${175 + o} C 160 ${120 + o * 0.6}, 300 ${210 + o}, 470 ${150 + o * 0.8} S 760 ${80 + o * 0.9}, 960 ${118 + o * 1.1}`;
  });
  return (
    <div className={cn("pointer-events-none overflow-hidden", className)} aria-hidden>
      <svg viewBox="0 0 960 240" preserveAspectRatio="xMaxYMid slice" className="h-full w-full">
        <defs>
          <radialGradient id="hs-orb" cx="0.36" cy="0.32" r="0.78">
            <stop offset="0" stopColor="#e9e5ff" />
            <stop offset="0.28" stopColor="#a99bff" />
            <stop offset="0.62" stopColor="#6c55f2" />
            <stop offset="1" stopColor="#3b2bb8" />
          </radialGradient>
          <radialGradient id="hs-halo" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#8b78ff" stopOpacity="0.55" />
            <stop offset="0.45" stopColor="#7a66ff" stopOpacity="0.18" />
            <stop offset="1" stopColor="#7a66ff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="hs-wave" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="var(--hs-wave)" stopOpacity="0" />
            <stop offset="0.35" stopColor="var(--hs-wave)" stopOpacity="0.5" />
            <stop offset="0.75" stopColor="var(--hs-wave)" stopOpacity="0.35" />
            <stop offset="1" stopColor="var(--hs-wave)" stopOpacity="0" />
          </linearGradient>
          <filter id="hs-soft" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
        </defs>
        <g fill="none" stroke="url(#hs-wave)" strokeWidth="0.7">
          {waves.map((d, i) => (
            <path key={i} d={d} opacity={0.25 + (i % 4) * 0.12} style={{ animation: `float ${10 + (i % 5)}s ease-in-out ${i * 0.3}s infinite` }} />
          ))}
        </g>
        {stars.map(([x, y, r], i) => (
          <circle key={i} cx={x} cy={y} r={r} fill="var(--hs-star)" opacity={0.3 + (i % 4) * 0.15} style={{ animation: `pulse-soft ${3 + (i % 5)}s ease-in-out ${i * 0.35}s infinite` }} />
        ))}
        <g style={{ animation: "float 8s ease-in-out infinite", transformOrigin: "780px 96px" }}>
          <circle cx="780" cy="96" r="110" fill="url(#hs-halo)" />
          <circle cx="780" cy="96" r="44" fill="#7d68ff" opacity="0.55" filter="url(#hs-soft)" />
          <circle cx="780" cy="96" r="40" fill="url(#hs-orb)" />
          <circle cx="780" cy="96" r="40.5" fill="none" stroke="#d9d2ff" strokeOpacity="0.55" strokeWidth="0.8" />
        </g>
      </svg>
    </div>
  );
}
