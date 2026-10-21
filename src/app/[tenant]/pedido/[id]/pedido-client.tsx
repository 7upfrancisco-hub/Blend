"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { whatsappLink } from "@/lib/phone";
import ThemeToggle from "@/components/ThemeToggle";
import PushSubscribe from "@/components/PushSubscribe";
import LoyaltyBars, { type PanelProgram, type PendingEntry, type ProgressEntry } from "@/components/LoyaltyBars";
import OrderSurprise, { type OrderSurprises } from "@/components/OrderSurprise";
import {
  formatCurrency,
  ORDER_STATUS_FLOW,
  ORDER_STATUS_LABELS,
  ORDER_TYPE_LABELS,
  PAYMENT_PROVIDER_LABELS,
  type PublicOrderDTO,
} from "@/types";

// Mercado Pago: se intenta abrir la APP del cliente (no el navegador).
//  - Android: intent con el paquete de la app; si no la tiene, Chrome cae solo
//    a la web (S.browser_fallback_url).
//  - iPhone: esquema propio de la app; si no se abre (la página sigue a la
//    vista pasado un instante), se cae a la web.
//  - Computadora: la web, en otra pestaña.
// La app no publica un enlace directo a "transferir": abre su inicio, y desde
// ahí el cliente pega el alias (ya copiado).
const MERCADO_PAGO_WEB = "https://www.mercadopago.com.ar/";
const MERCADO_PAGO_ANDROID_INTENT = `intent://#Intent;scheme=mercadopago;package=com.mercadopago.wallet;S.browser_fallback_url=${encodeURIComponent(
  MERCADO_PAGO_WEB
)};end`;

function openMercadoPago() {
  const ua = navigator.userAgent;
  const isAndroid = /Android/i.test(ua);
  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  if (isAndroid) {
    window.location.href = MERCADO_PAGO_ANDROID_INTENT;
    return;
  }
  if (isIos) {
    const startedAt = Date.now();
    window.location.href = "mercadopago://";
    setTimeout(() => {
      // Si la app se abrió, este timer se demora y no entra acá.
      if (document.visibilityState === "visible" && Date.now() - startedAt < 2000) {
        window.location.href = MERCADO_PAGO_WEB;
      }
    }, 1500);
    return;
  }
  window.open(MERCADO_PAGO_WEB, "_blank", "noopener");
}

export default function PedidoClient({
  id,
  tenantSlug,
}: {
  id: string;
  tenantSlug: string;
}) {
  const [order, setOrder] = useState<PublicOrderDTO | null>(null);

  // Si el local tiene programas de fidelización activos, se muestra el avance del
  // cliente: lo ganado en color y lo de este pedido (aún sin cobrar) en gris. Se
  // vuelve a pedir cuando el pedido cambia de estado: al entregarse, lo pendiente
  // pasa a ganado.
  const [loyalty, setLoyalty] = useState<{
    programs: PanelProgram[];
    progress: ProgressEntry[];
    pending: PendingEntry[];
    surprises: OrderSurprises;
  } | null>(null);
  const orderStatus = order?.status;
  useEffect(() => {
    let cancelled = false;
    const fetchLoyalty = () =>
      apiFetch<{
        enabled: boolean;
        programs?: PanelProgram[];
        progress?: ProgressEntry[];
        pending?: PendingEntry[];
        surprises?: OrderSurprises;
      }>(`/api/${tenantSlug}/loyalty/order/${id}`)
        .then((r) => {
          if (cancelled) return;
          setLoyalty(
            r.enabled && r.programs
              ? {
                  programs: r.programs,
                  progress: r.progress ?? [],
                  pending: r.pending ?? [],
                  surprises: r.surprises ?? { results: [], pending: [] },
                }
              : null
          );
        })
        .catch(() => {});
    fetchLoyalty();
    // Al entregarse, los coins se suman (y se sortean las sorpresas) un instante después de
    // cambiar el estado: se vuelve a mirar un par de veces.
    const retries =
      orderStatus === "DELIVERED" ? [setTimeout(fetchLoyalty, 4000), setTimeout(fetchLoyalty, 12000)] : [];
    return () => {
      cancelled = true;
      retries.forEach(clearTimeout);
    };
  }, [id, tenantSlug, orderStatus]);
  const [prepTimes, setPrepTimes] = useState({ delivery: 10, pickup: 10 });
  const [bankAlias, setBankAlias] = useState<string | null>(null);
  const [storePhone, setStorePhone] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [copied, setCopied] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval>>();

  // Copia el alias al portapapeles. Tiene que llamarse directo desde el click
  // (el navegador solo deja copiar durante un gesto del usuario), sin await
  // antes. El respaldo con execCommand cubre navegadores sin la API moderna.
  function copyAlias(alias: string) {
    const done = () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    };
    try {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(alias).then(done, () => fallbackCopy(alias, done));
        return;
      }
    } catch {
      /* cae al respaldo */
    }
    fallbackCopy(alias, done);
  }

  function fallbackCopy(alias: string, done: () => void) {
    const el = document.createElement("textarea");
    el.value = alias;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    try {
      if (document.execCommand("copy")) done();
    } catch {
      /* el cliente puede seleccionar el alias a mano */
    }
    document.body.removeChild(el);
  }

  // Un solo toque: copia el alias y abre la app de Mercado Pago para pegarlo.
  function copyAndOpenMp(alias: string) {
    copyAlias(alias);
    openMercadoPago();
  }

  useEffect(() => {
    let cancelled = false;

    function load() {
      apiFetch<PublicOrderDTO>(`/api/orders/${id}`)
        .then((data) => {
          if (!cancelled) setOrder(data);
        })
        .catch((err: ApiError) => {
          if (!cancelled && err.message.toLowerCase().includes("no encontrado")) {
            setNotFound(true);
          }
        });
    }

    load();
    intervalRef.current = setInterval(load, 5000);

    apiFetch<{
      prepTimeDeliveryMinutes?: number;
      prepTimePickupMinutes?: number;
      bankAlias?: string | null;
      storePhone?: string | null;
    }>(`/api/${tenantSlug}/settings`)
      .then((s) => {
        if (cancelled) return;
        setPrepTimes({
          delivery: s.prepTimeDeliveryMinutes ?? 10,
          pickup: s.prepTimePickupMinutes ?? 10,
        });
        setBankAlias(s.bankAlias ?? null);
        setStorePhone(s.storePhone ?? null);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      clearInterval(intervalRef.current);
    };
  }, [id, tenantSlug]);

  if (notFound) {
    return (
      <div className="storefront">
      <ThemeToggle />
        <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
          <p className="text-muted">No encontramos ese pedido.</p>
        </main>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="storefront">
      <ThemeToggle />
        <main className="mx-auto max-w-md px-6 py-12">
          <p className="text-muted">Cargando...</p>
        </main>
      </div>
    );
  }

  const currentIndex = ORDER_STATUS_FLOW.indexOf(order.status);
  // Mercado Pago (transferencia al alias): mismo criterio que la transferencia
  // bancaria — el local ya recibió el pedido y confirma el cobro a mano.
  const awaitingMp =
    order.payment?.provider === "MP" &&
    order.payment.status !== "CONFIRMED" &&
    order.status !== "CANCELLED";
  // Transferencia manual sin acreditar todavía: mostramos el alias de nuevo
  // (por si el cliente ya cerró el checkout) y un acceso directo a WhatsApp
  // con el pedido y el total precargados, para que solo tenga que adjuntar
  // la foto del comprobante y mandar.
  const awaitingBankTransfer =
    order.payment?.provider === "BANK_TRANSFER" &&
    order.payment.status !== "CONFIRMED" &&
    order.status !== "CANCELLED";
  const receiptWaLink = storePhone
    ? whatsappLink(
        storePhone,
        `Hola! Te paso el comprobante de la transferencia del pedido #${order.number} (${formatCurrency(order.total)}).`
      )
    : null;
  const showEta =
    (order.status === "PENDING" ||
      order.status === "CONFIRMED" ||
      order.status === "IN_PROGRESS");
  const etaMinutes =
    (order.orderType === "DELIVERY" ? prepTimes.delivery : prepTimes.pickup) +
    order.extraDelayMinutes;
  // Hora aproximada de entrega/retiro: cuando entró el pedido + preparación +
  // demora extra. Se muestra en horario de Argentina.
  const etaClock = new Date(
    new Date(order.createdAt).getTime() + etaMinutes * 60000
  ).toLocaleTimeString("es-AR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "America/Argentina/Buenos_Aires",
  });

  return (
    <div className="storefront">
      <ThemeToggle />
      <main className="mx-auto max-w-md px-6 py-10">
        <h1 className="mb-1 text-2xl font-bold text-accent">
          Tu pedido <span className="text-muted">#{order.number}</span>
        </h1>
        <p className="mb-4 text-sm text-muted">
          {ORDER_TYPE_LABELS[order.orderType]}
          {order.deliveryAddress && ` · ${order.deliveryAddress}`}
        </p>

        {order.status !== "CANCELLED" &&
          order.status !== "DELIVERED" &&
          order.status !== "READY" && <PushSubscribe orderId={order.id} />}

        {showEta && (
          <p className="mb-6 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-fg">
            ⏱️ {order.orderType === "DELIVERY" ? "Entrega estimada" : "Listo estimado"}{" "}
            <span className="font-semibold">{etaClock} hs</span>
            {order.extraDelayMinutes > 0 && (
              <span className="text-muted">
                {" "}
                (incluye +{order.extraDelayMinutes} min de demora)
              </span>
            )}
          </p>
        )}

        {order.status === "CANCELLED" ? (
          <div className="mb-6 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-red-500">
            Este pedido fue cancelado.
          </div>
        ) : (
          <div className="mb-6 flex items-center justify-between">
            {ORDER_STATUS_FLOW.map((status, i) => (
              <div key={status} className="flex flex-1 flex-col items-center">
                <div
                  className={
                    "h-3 w-3 rounded-full " +
                    (i <= currentIndex ? "bg-accent-solid" : "bg-line")
                  }
                />
                <p
                  className={
                    "mt-1 text-center text-xs " +
                    (i <= currentIndex
                      ? "font-medium text-accent"
                      : "text-muted")
                  }
                >
                  {ORDER_STATUS_LABELS[status]}
                </p>
              </div>
            ))}
          </div>
        )}

        <section className="mb-4 rounded-2xl border border-line bg-surface p-6 shadow-sm">
          <h2 className="mb-3 font-semibold text-fg">Ítems</h2>
          <ul className="flex flex-col gap-1 text-sm text-muted">
            {order.items.map((item) => (
              <li key={item.id}>
                {item.quantity}× {item.productName}
                {item.options.length > 0 &&
                  ` (${item.options.map((o) => o.name).join(", ")})`}
              </li>
            ))}
          </ul>
          {order.discountApplications.map((app, i) => (
            <div
              // Una regla DIRECT por categoría puede generar dos
              // aplicaciones con el mismo título (una por línea del
              // carrito en esa categoría) — el índice garantiza una key
              // única aunque eso pase.
              key={`${app.title}-${i}`}
              className={
                "flex justify-between text-sm text-accent " +
                (i === 0 ? "mt-3 border-t border-line pt-3" : "mt-1")
              }
            >
              <span>{app.title}</span>
              <span>−{formatCurrency(app.amount)}</span>
            </div>
          ))}
          {order.couponRedemption && (
            <div
              className={
                "flex justify-between text-sm text-accent " +
                (order.discountApplications.length === 0
                  ? "mt-3 border-t border-line pt-3"
                  : "mt-1")
              }
            >
              <span>Cupón {order.couponRedemption.coupon.code}</span>
              <span>−{formatCurrency(order.couponRedemption.discountAmount)}</span>
            </div>
          )}
          {order.loyaltyReward && (
            <div
              className={
                "flex justify-between text-sm text-accent " +
                (order.discountApplications.length === 0 && !order.couponRedemption
                  ? "mt-3 border-t border-line pt-3"
                  : "mt-1")
              }
            >
              <span>Beneficio {order.loyaltyReward.programName}</span>
              <span>−{formatCurrency(order.loyaltyReward.discountAmount)}</span>
            </div>
          )}
          <div
            className={
              "flex justify-between font-semibold text-fg " +
              (order.couponRedemption || order.loyaltyReward || order.discountApplications.length > 0
                ? "mt-1 pt-1"
                : "mt-3 border-t border-line pt-3")
            }
          >
            <span>Total</span>
            <span>{formatCurrency(order.total)}</span>
          </div>
        </section>

        {loyalty && order.status !== "CANCELLED" && (
          <OrderSurprise orderId={id} tenantSlug={tenantSlug} surprises={loyalty.surprises} />
        )}

        {loyalty && loyalty.programs.length > 0 && order.status !== "CANCELLED" && (
          <section className="mb-4 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <h2 className="font-semibold text-fg">Tu avance</h2>
            <LoyaltyBars programs={loyalty.programs} progress={loyalty.progress} pending={loyalty.pending} />
            <a
              href={`/${tenantSlug}/menu?beneficios=1`}
              className="self-start text-sm font-medium text-muted underline hover:text-fg"
            >
              Ver mis beneficios
            </a>
          </section>
        )}

        {order.payment && (
          <section className="rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <h2 className="mb-1 font-semibold text-fg">Pago</h2>
            <p className="text-sm text-muted">
              {PAYMENT_PROVIDER_LABELS[order.payment.provider]} ·{" "}
              {order.payment.status === "CONFIRMED"
                ? "Pagado"
                : order.payment.status === "FAILED"
                  ? "Rechazado"
                  : "Pendiente"}
            </p>
            {awaitingMp && (
              <div className="mt-3 flex flex-col gap-3">
                {bankAlias ? (
                  <>
                    <p className="text-sm text-fg">
                      Para pagar, transferí{" "}
                      <span className="font-semibold">{formatCurrency(order.total)}</span>{" "}
                      a este alias desde Mercado Pago:
                    </p>
                    <p className="select-all rounded-lg bg-surface-2 px-3 py-2 text-center font-mono text-lg font-semibold text-accent">
                      {bankAlias}
                    </p>
                    <button
                      type="button"
                      onClick={() => copyAndOpenMp(bankAlias)}
                      className="rounded-lg bg-accent-solid px-4 py-3 text-sm font-semibold text-on-accent hover:bg-accent-solid-hover"
                    >
                      Copiar alias y abrir la app de Mercado Pago
                    </button>
                    <button
                      type="button"
                      onClick={() => copyAlias(bankAlias)}
                      className="w-fit text-sm font-medium text-muted underline hover:text-fg"
                    >
                      {copied ? "¡Alias copiado!" : "Solo copiar el alias"}
                    </button>
                    <p className="text-xs text-muted">
                      Cuando el local vea tu transferencia, confirma el pago.
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-muted">
                    Consultale al local el alias para transferir.
                  </p>
                )}
                {receiptWaLink && (
                  <a
                    href={receiptWaLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-fit rounded-lg border border-line px-4 py-2 text-sm font-semibold text-fg hover:bg-surface-2"
                  >
                    Enviar comprobante por WhatsApp
                  </a>
                )}
              </div>
            )}
            {awaitingBankTransfer && (
              <div className="mt-3 flex flex-col gap-2">
                {bankAlias && (
                  <p className="text-sm text-fg">
                    Transferí a{" "}
                    <span className="font-semibold">{bankAlias}</span> y
                    mandanos el comprobante para que confirmemos tu pedido.
                  </p>
                )}
                {receiptWaLink ? (
                  <a
                    href={receiptWaLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-fit rounded-lg bg-accent-solid px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-solid-hover"
                  >
                    Enviar comprobante por WhatsApp
                  </a>
                ) : (
                  <p className="text-sm text-muted">
                    Mandanos el comprobante de la transferencia para que
                    confirmemos tu pedido.
                  </p>
                )}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
