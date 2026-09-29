import { billingState, fmtDay } from "@/lib/billing-shared";

// Estado de facturación de un local para el super-admin (Fase 33): sin
// facturación, prueba gratuita hasta X, o facturando.
export default function BillingStateBadge({
  billingStartsAt,
}: {
  billingStartsAt: string | null;
}) {
  const state = billingState(billingStartsAt);
  if (state.kind === "off") {
    return (
      <span className="whitespace-nowrap rounded-full bg-neutral-200 px-3 py-1 text-xs font-semibold text-neutral-600">
        Sin facturación
      </span>
    );
  }
  if (state.kind === "trial") {
    return (
      <span className="whitespace-nowrap rounded-full bg-sky-100 px-3 py-1 text-xs font-semibold text-sky-700">
        Prueba hasta {fmtDay(state.until)}
      </span>
    );
  }
  return (
    <span className="whitespace-nowrap rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-700">
      Facturando
    </span>
  );
}
