"use client";
import { Search } from "lucide-react";
import { useState } from "react";
import { Button, Input, Modal, useToast } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { money } from "@/lib/format";

export function ManualMatch({ storeId, product, onClose }: { storeId: string; product: { productId: string; name: string }; onClose: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState(product.name.split(" ").slice(0, 3).join(" "));
  const { data } = useApi<{ id: string; title: string; price: number | null; competitor: string; url: string }[]>(`/stores/${storeId}/competitor-products?q=${encodeURIComponent(q)}`);
  return (
    <Modal open onClose={onClose} title="Elle eşleştir" description={product.name} size="lg">
      <Input autoFocus icon={<Search className="size-4" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rakip ürün ara" />
      <ul className="mt-3 max-h-96 space-y-1 overflow-y-auto">
        {data?.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 rounded-[var(--radius-control)] px-3 py-2 hover:bg-surface-hover">
            <div className="min-w-0">
              <div className="truncate text-sm text-ink-1">{c.title}</div>
              <div className="text-xs text-ink-3">
                {c.competitor} · {money(c.price)}
              </div>
            </div>
            <Button
              size="sm"
              variant="soft"
              onClick={async () => {
                await api(`/stores/${storeId}/matches/manual`, { method: "POST", body: { storeProductId: product.productId, competitorProductId: c.id } });
                toast({ tone: "success", title: "Eşleştirildi", body: "Kararınız eşleştirme geçmişine kaydedildi." });
                onClose();
              }}
            >
              Eşleştir
            </Button>
          </li>
        ))}
        {data && !data.length && <li className="px-3 py-6 text-center text-sm text-ink-3">Sonuç yok</li>}
      </ul>
    </Modal>
  );
}

