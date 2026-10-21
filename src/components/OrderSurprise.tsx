"use client";

import { useEffect, useState } from "react";
import BlendCoin from "@/components/BlendCoin";
import { fmtDay } from "@/lib/billing-shared";
import { rewardConditionsText, rewardShort } from "@/lib/loyalty-shared";
import type { OrderSurpriseDTO, OrderSurprisePendingDTO } from "@/lib/loyalty-surprise-shared";

// Sorpresas de un pedido, en el seguimiento: en cuáles participa (todavía no se sabe) y, cuando
// se lo entregan, si ganó. Si ganó se muestra una sola vez un aviso grande («¡Ganaste...!») y la
// tarjeta queda fija. Usa el tema del storefront.

export interface OrderSurprises {
  results: OrderSurpriseDTO[];
  pending: OrderSurprisePendingDTO[];
}

const seenKey = (orderId: string, surpriseId: string) => `blend-surprise-seen-${orderId}-${surpriseId}`;

// Todo con try/catch: el almacenamiento puede estar bloqueado (modo privado).
function wasSeen(orderId: string, surpriseId: string): boolean {
  try {
    return localStorage.getItem(seenKey(orderId, surpriseId)) === "1";
  } catch {
    return false;
  }
}
function markSeen(orderId: string, surpriseId: string) {
  try {
    localStorage.setItem(seenKey(orderId, surpriseId), "1");
  } catch {
    /* sin almacenamiento: puede volver a aparecer, no pasa nada */
  }
}

export default function OrderSurprise({
  orderId,
  tenantSlug,
  surprises,
}: {
  orderId: string;
  tenantSlug: string;
  surprises: OrderSurprises;
}) {
  const win = surprises.results.find((r) => r.won && r.reward);
  // El aviso grande aparece una sola vez por premio y pedido.
  const [modal, setModal] = useState<OrderSurpriseDTO | null>(null);
  useEffect(() => {
    if (win && !wasSeen(orderId, win.surpriseId)) setModal(win);
  }, [win, orderId]);

  function closeModal() {
    if (modal) markSeen(orderId, modal.surpriseId);
    setModal(null);
  }

  if (surprises.results.length === 0 && surprises.pending.length === 0) return null;

  return (
    <>
      <section className="mb-4 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-6 shadow-sm">
        <h2 className="font-semibold text-fg">🎁 Sorpresa</h2>

        {surprises.results.map((r) =>
          r.won && r.reward ? (
            <div key={r.surpriseId} className="rounded-xl border-2 border-accent bg-accent/10 p-4">
              <p className="text-sm font-semibold text-fg">¡Ganaste un premio sorpresa! · {r.name}</p>
              <p className="mt-1 flex items-center gap-2 text-xl font-bold text-accent">
                {r.reward.rewardType === "FIXED" && <BlendCoin size={28} />}
                {rewardShort(r.reward.rewardType, r.reward.rewardValue, true)}
              </p>
              <p className="mt-1 text-sm text-fg">Lo usás en tu próxima compra, no en este pedido.</p>
              <p className="mt-1 text-xs text-muted">
                Vence el {fmtDay(r.reward.expiresAt)}
                {rewardConditionsText(r.reward, true) && ` · ${rewardConditionsText(r.reward, true)}`}
              </p>
              <a
                href={`/${tenantSlug}/menu?beneficios=1`}
                className="mt-3 inline-block rounded-lg bg-accent-solid px-4 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-solid-hover"
              >
                Ver mi premio
              </a>
            </div>
          ) : (
            <p key={r.surpriseId} className="text-sm text-muted">
              <span className="font-semibold text-fg">{r.name}:</span> esta vez no tocó. ¡Gracias por participar!
            </p>
          )
        )}

        {surprises.pending.map((p) => (
          <p key={p.surpriseId} className="text-sm text-muted">
            Este pedido participa de <span className="font-semibold text-fg">{p.name}</span>. Te enterás si
            ganaste cuando te lo entreguen.
          </p>
        ))}
      </section>

      {modal?.reward && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-6 text-center shadow-xl">
            <p className="text-4xl">🎁</p>
            <h2 className="mt-2 text-xl font-bold text-fg">¡Ganaste un premio sorpresa!</h2>
            <p className="mt-3 flex items-center justify-center gap-2 text-2xl font-bold text-accent">
              {modal.reward.rewardType === "FIXED" && <BlendCoin size={32} />}
              {rewardShort(modal.reward.rewardType, modal.reward.rewardValue, true)}
            </p>
            <p className="mt-2 text-sm text-fg">para tu próxima compra.</p>
            <p className="mt-2 text-xs text-muted">
              No se aplica a este pedido. Vence el {fmtDay(modal.reward.expiresAt)}
              {rewardConditionsText(modal.reward, true) && ` · ${rewardConditionsText(modal.reward, true)}`}.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <a
                href={`/${tenantSlug}/menu?beneficios=1`}
                onClick={() => modal && markSeen(orderId, modal.surpriseId)}
                className="rounded-lg bg-accent-solid px-4 py-3 font-semibold text-on-accent transition hover:bg-accent-solid-hover"
              >
                Ver mi premio
              </a>
              <button
                type="button"
                onClick={closeModal}
                className="rounded-lg border border-line px-4 py-3 text-sm font-medium text-fg transition hover:bg-surface-2"
              >
                Seguir
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
