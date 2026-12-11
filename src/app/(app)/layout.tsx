import { Suspense } from "react";
import { Providers } from "@/components/app/providers";
import { AppShell } from "@/components/app/shell";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Providers>
      {/* Kabuk adres bilgisini (usePathname) okur; ön-render sırasında Suspense sınırı gerekir. */}
      <Suspense fallback={<div className="min-h-screen bg-bg" />}>
        <AppShell>{children}</AppShell>
      </Suspense>
    </Providers>
  );
}
