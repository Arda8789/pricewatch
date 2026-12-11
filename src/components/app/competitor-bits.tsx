"use client";
import { useState } from "react";
import type { Tone } from "@/components/ui";

export type CompetitorRow = {
  id: string;
  name: string;
  website: string;
  domain: string;
  logoUrl: string | null;
  kind: string;
  presetKey: string | null;
  groupLabel: string | null;
  trackingEnabled: boolean;
  status: string;
  accessNote: string | null;
  lastScanAt: string | null;
  lastError: string | null;
  trackedProducts: number;
  matchedProducts: number;
  events7d: number;
  activeCampaigns: number;
};

export const STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Analiz ediliyor", tone: "accent" },
  active: { label: "Takipte", tone: "success" },
  limited: { label: "Sınırlı erişim", tone: "warning" },
  paused: { label: "Duraklatıldı", tone: "neutral" },
  blocked: { label: "Erişim engelli", tone: "danger" },
  error: { label: "Hata", tone: "danger" },
};
export const KIND: Record<string, string> = { store: "Mağaza", marketplace: "Pazaryeri", price_comparison: "Fiyat karşılaştırma" };

export function CompetitorAvatar({ name, logo, size = 40 }: { name: string; logo: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="grid shrink-0 place-items-center overflow-hidden rounded-[var(--radius-control)] bg-surface-3 font-semibold text-ink-2 ring-1 ring-line" style={{ width: size, height: size, fontSize: size / 2.6 }}>
      {logo && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" className="size-full object-contain p-1.5" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        name.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

