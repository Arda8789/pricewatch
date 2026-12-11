import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const inter = localFont({
  src: [
    { path: "./fonts/Inter-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/Inter-Medium.woff2", weight: "500", style: "normal" },
    { path: "./fonts/Inter-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "./fonts/Inter-Bold.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-inter",
  display: "swap",
});
const interDisplay = localFont({ src: [{ path: "./fonts/InterDisplay-SemiBold.woff2", weight: "600" }], variable: "--font-inter-display", display: "swap" });

export const metadata: Metadata = {
  title: { default: "PriceWatch", template: "%s · PriceWatch" },
  description: "Yapay zekâ destekli rekabet istihbaratı ve e-ticaret büyüme platformu",
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5fb" },
    { media: "(prefers-color-scheme: dark)", color: "#090a17" },
  ],
};

// Tema, ilk boyamadan önce uygulanır (yanıp sönme olmasın). Tercih: localStorage → sunucudaki kullanıcı tercihi ile eşitlenir.
const themeScript = `(function(){try{var t=localStorage.getItem('pw-theme')||'system';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.setAttribute('data-theme',d?'dark':'light');}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="tr" className={`${inter.variable} ${interDisplay.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
