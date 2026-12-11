import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

// Güvenlik başlıkları. Panel IdeaSoft yönetim paneli içinde çerçevede açılabilir (App Store); bu yüzden
// frame-ancestors IdeaSoft alan adlarına izin verir. Ayrıntı: docs/ARCHITECTURE.md → Güvenlik.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "frame-ancestors 'self' https://*.myideasoft.com https://*.ideasoft.com.tr",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Testler ayrı bir derleme klasörüyle ikinci bir sunucu açabilsin diye.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  devIndicators: false,
  poweredByHeader: false,
  // pdfkit yazı tipi ve AFM dosyalarını kendi klasöründen okur; paketlenmeden kullanılır.
  serverExternalPackages: ["pdfkit", "exceljs"],
  // PDF yazı tipleri sunucusuz paketlere de girsin (Vercel).
  outputFileTracingIncludes: { "/api/**": ["./assets/fonts/**"] },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
        ],
      },
    ];
  },
};

export default nextConfig;
