"use client";

import { coinsText } from "@/lib/coins";
import { daysLabel } from "@/lib/loyalty-shared";
import {
  SURPRISE_HOW_IT_WORKS,
  surpriseEligibilityText,
  surpriseHeadline,
  surprisePrizesText,
  type PublicSurpriseDTO,
} from "@/lib/loyalty-surprise-shared";
import { fmtDay } from "@/lib/billing-shared";

// Las reglas de las Sorpresas que ve el cliente (en "Mis beneficios" y en el checkout): cómo se
// participa, qué se puede ganar, cuándo se sabe y las bases. Todo en coins. Usa el tema del
// storefront.

export default function SurpriseInfo({ surprises }: { surprises: PublicSurpriseDTO[] }) {
  if (surprises.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      {surprises.map((s) => {
        const redeem = [
          s.minRedeem > 0 ? `Pedido mínimo: ${coinsText(s.minRedeem)}` : null,
          `Lo usás dentro de ${s.validDays} ${s.validDays === 1 ? "día" : "días"}`,
          s.enabledDays.length > 0 && s.enabledDays.length < 7 ? `Solo ${daysLabel(s.enabledDays)}` : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <div key={s.id} className="rounded-xl border border-line p-4">
            <p className="font-semibold text-fg">🎁 {s.name}</p>
            <p className="mt-1 text-sm text-fg">{surpriseHeadline(s)}</p>
            <p className="mt-0.5 text-xs text-muted">{surpriseEligibilityText(s, true)}</p>
            <p className="mt-2 text-sm text-fg">{surprisePrizesText(s.prizes, true)}</p>
            <p className="mt-1 text-xs text-muted">{SURPRISE_HOW_IT_WORKS}</p>
            <p className="mt-0.5 text-xs text-muted">
              {redeem}
              {s.endsAt ? ` · Pedidos hasta el ${fmtDay(s.endsAt)}` : ""}
            </p>
            {s.terms && <p className="mt-2 whitespace-pre-line text-xs text-muted">{s.terms}</p>}
          </div>
        );
      })}
    </div>
  );
}
