"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch, ApiError } from "@/lib/api-client";
import ThemeToggle from "@/components/ThemeToggle";
import AddressAutocomplete, {
  type AddressSelection,
} from "@/components/AddressAutocomplete";
import { useCartStore, cartSubtotal } from "@/lib/cart-store";
import { fmtDay } from "@/lib/billing-shared";
import BlendCoin from "@/components/BlendCoin";
import { COINS_NOTE, rewardConditionsText, rewardShort, type LoyaltyRewardDTO } from "@/lib/loyalty-shared";
import { coinsText } from "@/lib/coins";
import { saveLoyaltyIdentity } from "@/lib/loyalty-client";
import { clearPendingClubReward, loadPendingClubReward } from "@/lib/club-client";
import { normalizeArPhone } from "@/lib/phone";
import SurpriseInfo from "@/components/SurpriseInfo";
import type { PublicSurpriseDTO } from "@/lib/loyalty-surprise-shared";
import { checkoutConsentLabel } from "@/lib/marketing-shared";
import { formatCurrency, ORDER_TYPE_LABELS, type PublicOrderDTO } from "@/types";
import {
  priceAutomaticDiscounts,
  type DiscountRule,
  type PricingLine,
} from "@/lib/discount-pricing";

interface PublicSettings {
  storeName: string;
  storePhone: string | null;
  storeAddress: string | null;
  deliveryFee: number;
  bankAlias: string | null;
  mpEnabled: boolean;
  cashEnabled: boolean;
  bankTransferEnabled: boolean;
  storeOpen: boolean;
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  closedTitle: string | null;
  prepTimeDeliveryMinutes: number;
  prepTimePickupMinutes: number;
  // Programas de fidelización activos (null si el local no tiene la integración).
  loyaltyPrograms: { id: string }[] | null;
  // Sorpresas activas: se muestran sus reglas antes de pedir (lista vacía si no hay).
  loyaltySurprises?: PublicSurpriseDTO[];
  // El local tiene Blend Marketing: se ofrece la casilla de promociones por email.
  marketingOptIn?: boolean;
}

// Lo que elige el cliente. Los tres los confirma el local a mano:
//  - CASH: efectivo.
//  - TRANSFER: transferencia bancaria al alias del local.
//  - MP: transferencia desde Mercado Pago al alias del local (al confirmar, el
//    cliente pasa a una pantalla con el alias para copiar y abrir Mercado Pago).
type PaymentMethod = "CASH" | "TRANSFER" | "MP";

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: "Efectivo",
  TRANSFER: "Transferencia",
  MP: "Mercado Pago",
};

const PAYMENT_PROVIDER_BY_METHOD = {
  CASH: "CASH",
  TRANSFER: "BANK_TRANSFER",
  MP: "MP",
} as const;

// Código de país para el teléfono. Argentina por defecto; el resto cubre los
// países desde donde razonablemente puede pedir un cliente del local.
// Revisión simple del email antes de enviar (el server valida de nuevo).
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DIAL_CODES = [
  { code: "+54", label: "🇦🇷 +54" },
  { code: "+598", label: "🇺🇾 +598" },
  { code: "+55", label: "🇧🇷 +55" },
  { code: "+56", label: "🇨🇱 +56" },
  { code: "+595", label: "🇵🇾 +595" },
  { code: "+591", label: "🇧🇴 +591" },
  { code: "+51", label: "🇵🇪 +51" },
  { code: "+34", label: "🇪🇸 +34" },
  { code: "+1", label: "🇺🇸 +1" },
];

export default function CheckoutClient({ tenantSlug }: { tenantSlug: string }) {
  const router = useRouter();
  const orderType = useCartStore((s) => s.orderType);
  const lines = useCartStore((s) => s.lines);
  const clear = useCartStore((s) => s.clear);

  // El carrito es de un solo local: al entrar a otro, se vacía.
  useEffect(() => {
    useCartStore.getState().claimTenant(tenantSlug);
  }, [tenantSlug]);

  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [dialCode, setDialCode] = useState("+54");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  // Casilla de promociones por email: arranca sin tildar y no hace falta para pedir.
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [address, setAddress] = useState("");
  // Coordenadas de la dirección elegida en el autocompletar de Google — se
  // pierden si el cliente sigue tipeando después de elegir una sugerencia
  // (ver handleAddressChange), porque ya no representan lo que hay escrito.
  const [addressCoords, setAddressCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [zonePreview, setZonePreview] = useState<{
    fee: number;
    zoneName: string | null;
  } | null>(null);
  const [zoneError, setZoneError] = useState<string | null>(null);
  const [checkingZone, setCheckingZone] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [changeFor, setChangeFor] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [couponCode, setCouponCode] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountAmount: number;
    // Subtotal post-descuentos-automáticos contra el que se cotizó este
    // monto — si cambia (el cliente modifica el carrito, cambia de canal,
    // etc.), el monto mostrado queda desactualizado y hay que invalidarlo.
    quotedAgainst: number;
  } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [checkingCoupon, setCheckingCoupon] = useState(false);
  const [discountRules, setDiscountRules] = useState<DiscountRule[]>([]);
  // Beneficio de fidelización: el cliente se identifica con el teléfono y el email de
  // arriba, elige uno de sus beneficios y se ve el descuento antes de pagar.
  const [benefits, setBenefits] = useState<LoyaltyRewardDTO[] | null>(null);
  const [benefitsError, setBenefitsError] = useState<string | null>(null);
  const [checkingBenefits, setCheckingBenefits] = useState(false);
  const [appliedReward, setAppliedReward] = useState<{
    rewardId: string;
    programName: string;
    discountAmount: number;
    // Igual que el cupón: si el subtotal contra el que se cotizó cambia, se invalida.
    quotedAgainst: number;
  } | null>(null);
  const [applyingReward, setApplyingReward] = useState(false);
  // Premio que el cliente eligió en el Club, a la espera de aplicarse (ver más abajo).
  const [clubReward, setClubReward] = useState<{ rewardId: string; stage: "ready" | "applying" } | null>(null);

  useEffect(() => {
    apiFetch<PublicSettings>(`/api/${tenantSlug}/settings`).then(setSettings).catch(() => {});
    apiFetch<DiscountRule[]>(`/api/${tenantSlug}/discounts`).then(setDiscountRules).catch(() => {});
  }, [tenantSlug]);

  // Si cambia el teléfono o el email, los beneficios mostrados dejan de corresponder.
  useEffect(() => {
    setBenefits(null);
    setAppliedReward(null);
    setBenefitsError(null);
  }, [dialCode, phone, email]);

  const itemsSubtotal = cartSubtotal(lines);
  // Mientras no se resolvió la zona (o no hay zonas cargadas) se muestra la
  // tarifa plana de siempre; apenas el cliente elige una dirección real del
  // autocompletar, `zonePreview` la reemplaza por la tarifa de su zona.
  const baseDeliveryFee =
    orderType === "DELIVERY" ? zonePreview?.fee ?? settings?.deliveryFee ?? 0 : 0;

  function handleAddressChange(value: string) {
    setAddress(value);
    // Se perdió la selección puntual del autocompletar: hasta que no elija
    // de nuevo una sugerencia, no hay coordenadas confiables.
    setAddressCoords(null);
    setZonePreview(null);
    setZoneError(null);
  }

  function handleAddressSelect(selection: AddressSelection) {
    setAddress(selection.address);
    setAddressCoords({ lat: selection.lat, lng: selection.lng });
    setZonePreview(null);
    setZoneError(null);
    setCheckingZone(true);
    apiFetch<{ fee: number; zoneName: string | null }>(
      `/api/${tenantSlug}/delivery-zones/resolve?lat=${selection.lat}&lng=${selection.lng}`
    )
      .then((result) => setZonePreview(result))
      .catch((err: ApiError) => setZoneError(err.message))
      .finally(() => setCheckingZone(false));
  }

  // Medio de pago real (el que ve el server).
  const provider = PAYMENT_PROVIDER_BY_METHOD[paymentMethod];

  // Descuentos automáticos (Directo/Combo/Método de pago/Envío gratis): se
  // recalculan solos con cada cambio del carrito o el medio de pago, sin que
  // el cliente haga nada — a diferencia del cupón. Es solo preview: el
  // server vuelve a calcular todo esto de cero en `createOrder`.
  const pricingLines: PricingLine[] = useMemo(
    () =>
      lines.map((line) => ({
        productId: line.productId,
        categoryId: line.categoryId ?? null,
        quantity: line.quantity,
        unitPrice: line.price,
        optionsPricePerUnit: (line.options ?? []).reduce((s, o) => s + o.price, 0),
      })),
    [lines]
  );
  const automatic = useMemo(
    () =>
      priceAutomaticDiscounts(
        pricingLines,
        orderType,
        provider,
        baseDeliveryFee,
        discountRules
      ),
    [pricingLines, orderType, provider, baseDeliveryFee, discountRules]
  );

  // Si el beneficio aplicado es un descuento fijo, se le muestra al cliente en coins.
  const appliedRewardDto = appliedReward ? benefits?.find((r) => r.id === appliedReward.rewardId) : undefined;
  const appliedRewardCoins =
    appliedRewardDto?.rewardType === "FIXED" ? coinsText(appliedRewardDto.rewardValue) : null;
  const couponDiscountAmount = appliedCoupon?.discountAmount ?? 0;
  const rewardDiscountAmount = appliedReward?.discountAmount ?? 0;
  const deliveryFee = automatic.deliveryFee;
  const total =
    Math.max(0, automatic.itemsTotal - couponDiscountAmount - rewardDiscountAmount) + deliveryFee;

  async function handleLoadBenefits() {
    setBenefitsError(null);
    if (!phone.trim() || !email.trim()) {
      setBenefitsError("Completá tu teléfono y tu email arriba para ver tus beneficios.");
      return;
    }
    setCheckingBenefits(true);
    try {
      const fullPhone = `${dialCode} ${phone.trim()}`;
      const result = await apiFetch<{ rewards: LoyaltyRewardDTO[] }>(
        `/api/${tenantSlug}/loyalty/me`,
        { method: "POST", body: JSON.stringify({ phone: fullPhone, email: email.trim() }) }
      );
      saveLoyaltyIdentity(tenantSlug, { phone: fullPhone, email: email.trim() });
      setBenefits(result.rewards.filter((r) => r.state === "AVAILABLE"));
    } catch (err) {
      setBenefits(null);
      setBenefitsError((err as ApiError).message);
    } finally {
      setCheckingBenefits(false);
    }
  }

  async function handleApplyReward(rewardId: string) {
    setBenefitsError(null);
    if (appliedCoupon) {
      setBenefitsError("Quitá el cupón para usar un beneficio de fidelización: no se combinan.");
      return;
    }
    setApplyingReward(true);
    try {
      const result = await apiFetch<{ rewardId: string; programName: string; discountAmount: number }>(
        `/api/${tenantSlug}/loyalty/validate`,
        {
          method: "POST",
          body: JSON.stringify({
            phone: `${dialCode} ${phone.trim()}`,
            email: email.trim(),
            rewardId,
            orderType,
            paymentMethod: provider,
            items: lines.map((line) => ({
              productId: line.productId,
              quantity: line.quantity,
              optionIds: line.options?.map((o) => o.optionId),
            })),
          }),
        }
      );
      setAppliedReward({ ...result, quotedAgainst: automatic.itemsTotal });
    } catch (err) {
      setAppliedReward(null);
      setBenefitsError((err as ApiError).message);
    } finally {
      setApplyingReward(false);
    }
  }

  function removeReward() {
    setAppliedReward(null);
    setBenefitsError(null);
  }

  // Premio elegido en el Club ("Usar en mi próximo pedido"): se completan el teléfono y el email
  // con los que se identificó y, apenas hay productos en el carrito, se aplica solo. Es una
  // comodidad: el descuento lo valida el servidor igual que si lo eligiera a mano, y si no se
  // puede aplicar (pedido mínimo, cupón puesto, venció) se muestra el motivo en el mismo lugar.
  useEffect(() => {
    const pending = loadPendingClubReward(tenantSlug);
    if (!pending) return;
    const raw = pending.phone.trim();
    // Otro país: se separa el código. Argentina (lo habitual): el teléfono se normaliza, así da lo
    // mismo si el cliente lo escribió con 54, con 9, con 0 o con 15, y queda área + número.
    const foreign = [...DIAL_CODES]
      .filter((c) => c.code !== "+54")
      .sort((a, b) => b.code.length - a.code.length)
      .find((c) => raw.startsWith(c.code));
    const normalized = foreign ? null : normalizeArPhone(raw);
    if (!foreign && !normalized && raw.startsWith("+")) return;
    setDialCode(foreign?.code ?? "+54");
    setPhone(foreign ? raw.slice(foreign.code.length).trim() : (normalized?.slice(3) ?? raw));
    setEmail(pending.email);
    setClubReward({ rewardId: pending.rewardId, stage: "ready" });
  }, [tenantSlug]);

  useEffect(() => {
    if (!clubReward || clubReward.stage !== "ready" || !settings || lines.length === 0) return;
    if (!phone.trim() || !email.trim()) return;
    const rewardId = clubReward.rewardId;
    setClubReward({ rewardId, stage: "applying" });
    (async () => {
      await handleLoadBenefits();
      await handleApplyReward(rewardId);
      clearPendingClubReward(tenantSlug);
      setClubReward(null);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clubReward, settings, lines.length, phone, email]);

  async function handleApplyCoupon() {
    setCouponError(null);
    if (!couponCode.trim()) return;
    if (appliedReward) {
      setCouponError("Quitá el beneficio de fidelización para usar un cupón: no se combinan.");
      return;
    }
    if (!phone.trim()) {
      setCouponError("Completá tu teléfono antes de aplicar un cupón.");
      return;
    }
    setCheckingCoupon(true);
    try {
      const result = await apiFetch<{ code: string; discountAmount: number }>(
        `/api/${tenantSlug}/coupons/validate`,
        {
          method: "POST",
          body: JSON.stringify({
            code: couponCode.trim(),
            phone: `${dialCode} ${phone.trim()}`,
            orderType,
            paymentMethod: provider,
            items: lines.map((line) => ({
              productId: line.productId,
              quantity: line.quantity,
              optionIds: line.options?.map((o) => o.optionId),
            })),
          }),
        }
      );
      setAppliedCoupon({ ...result, quotedAgainst: automatic.itemsTotal });
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError((err as ApiError).message);
    } finally {
      setCheckingCoupon(false);
    }
  }

  function removeCoupon() {
    setAppliedCoupon(null);
    setCouponCode("");
    setCouponError(null);
  }

  // El monto de un cupón aplicado se cotiza contra `automatic.itemsTotal` en
  // ese momento. Si esa base cambia después (el cliente vuelve al carrito y
  // agrega/saca cosas, cambia de canal, o cambia el medio de pago y eso
  // mueve el subtotal por un descuento de PAYMENT_METHOD), el monto
  // mostrado queda desactualizado — se invalida acá para no mostrar un
  // número que no coincide con lo que se va a cobrar. Queda el código
  // cargado para que sea un click volver a aplicarlo.
  useEffect(() => {
    if (appliedCoupon && appliedCoupon.quotedAgainst !== automatic.itemsTotal) {
      setAppliedCoupon(null);
      setCouponError("El total cambió — volvé a aplicar el cupón.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [automatic.itemsTotal]);

  // Lo mismo para el beneficio de fidelización: su descuento se cotizó contra un
  // subtotal que ya no es el actual.
  useEffect(() => {
    if (appliedReward && appliedReward.quotedAgainst !== automatic.itemsTotal) {
      setAppliedReward(null);
      setBenefitsError("El total cambió — volvé a elegir el beneficio.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [automatic.itemsTotal]);

  // El default es "CASH". Si el medio elegido no está disponible (apagado, o
  // sin alias cargado), se pasa solo al primero que sí lo esté apenas llega
  // settings — sin esto, un cliente que nunca toca el selector terminaría
  // intentando pagar con algo que el local no ofrece. Deliberadamente solo
  // depende de `settings` (no de `paymentMethod`): corrige el default una vez
  // al cargar, sin pelearse con un click manual del cliente después.
  useEffect(() => {
    if (!settings) return;
    const available: Record<PaymentMethod, boolean> = {
      CASH: settings.cashEnabled,
      TRANSFER: settings.bankTransferEnabled,
      MP: settings.mpEnabled,
    };
    if (!available[paymentMethod]) {
      const first = (Object.keys(available) as PaymentMethod[]).find((m) => available[m]);
      if (first) setPaymentMethod(first);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  // Pedir queda bloqueado si el local está cerrado o el canal elegido pausado.
  const storeClosed = !!settings && !settings.storeOpen;
  const channelPaused =
    !storeClosed &&
    !!settings &&
    (orderType === "DELIVERY"
      ? !settings.deliveryEnabled
      : !settings.pickupEnabled);
  // El server ya combina cada medio con si el local lo prendió y, para
  // Transferencia y Mercado Pago, con que tenga el alias cargado.
  const showCashPill = !settings || settings.cashEnabled;
  const showTransferPill = !settings || settings.bankTransferEnabled;
  const showMpPill = !settings || settings.mpEnabled;
  const noPaymentMethods =
    !!settings && !showCashPill && !showTransferPill && !showMpPill;

  const orderBlocked = storeClosed || channelPaused || noPaymentMethods;
  const orderBlockedReason = storeClosed
    ? settings?.closedTitle || "El local está cerrado en este momento"
    : channelPaused
      ? orderType === "DELIVERY"
        ? "El envío a domicilio está pausado en este momento"
        : "El retiro en el local está pausado en este momento"
      : "No hay medios de pago disponibles en este momento";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (orderBlocked) {
      setError(`${orderBlockedReason}. No se pueden tomar pedidos.`);
      return;
    }
    if (!firstName.trim() || !lastName.trim() || !phone.trim()) {
      setError("Faltan completar nombre, apellido o teléfono.");
      return;
    }
    if (!email.trim()) {
      setError("Falta tu email.");
      return;
    }
    if (!EMAIL_PATTERN.test(email.trim())) {
      setError("Revisá tu email: no parece válido.");
      return;
    }
    if (orderType === "DELIVERY" && !address.trim()) {
      setError("Falta la dirección de envío.");
      return;
    }
    if (orderType === "DELIVERY" && zoneError) {
      setError(zoneError);
      return;
    }

    setSubmitting(true);
    try {
      const order = await apiFetch<PublicOrderDTO>(`/api/${tenantSlug}/orders`, {
        method: "POST",
        body: JSON.stringify({
          orderType,
          customerFirstName: firstName.trim(),
          customerLastName: lastName.trim(),
          customerPhone: `${dialCode} ${phone.trim()}`,
          customerEmail: email.trim(),
          deliveryAddress: orderType === "DELIVERY" ? address.trim() : undefined,
          deliveryLat:
            orderType === "DELIVERY" ? addressCoords?.lat : undefined,
          deliveryLng:
            orderType === "DELIVERY" ? addressCoords?.lng : undefined,
          notes: notes.trim() || undefined,
          paymentMethod: provider,
          couponCode: appliedCoupon?.code,
          loyaltyRewardId: appliedReward?.rewardId,
          marketingOptIn: settings?.marketingOptIn && marketingOptIn ? true : undefined,
          changeFor:
            paymentMethod === "CASH" && changeFor.trim()
              ? Number(changeFor)
              : undefined,
          items: lines.map((line) => ({
            productId: line.productId,
            quantity: line.quantity,
            notes: line.notes,
            optionIds: line.options?.map((o) => o.optionId),
          })),
        }),
      });
      clear();
      router.push(`/${tenantSlug}/pedido/${order.id}`);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSubmitting(false);
    }
  }

  if (lines.length === 0) {
    return (
      <div className="storefront">
      <ThemeToggle />
        <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-muted">Tu carrito está vacío.</p>
          <Link
            href={`/${tenantSlug}/menu`}
            className="rounded-lg bg-accent-solid px-4 py-3 font-semibold text-on-accent hover:bg-accent-solid-hover"
          >
            Ver el menú
          </Link>
        </main>
      </div>
    );
  }

  const pillClass = (active: boolean) =>
    "rounded-lg px-4 py-2 text-sm font-medium " +
    (active ? "bg-accent-solid text-on-accent" : "border border-line text-muted");

  const inputClass =
    "min-w-0 rounded-lg border border-line bg-surface-2 px-4 py-2 focus:border-accent focus:outline-none";

  return (
    <div className="storefront">
      <ThemeToggle />
      <main className="mx-auto max-w-lg px-6 py-10">
        <h1 className="mb-2 text-2xl font-bold text-accent">
          Finalizar compra
        </h1>
        <p className="mb-6 text-sm text-muted">
          Tenemos un tiempo de demora estimado de{" "}
          {(orderType === "DELIVERY"
            ? settings?.prepTimeDeliveryMinutes
            : settings?.prepTimePickupMinutes) ?? 10}{" "}
          minutos.
          {orderType === "PICKUP" && settings?.storeAddress && (
            <> Retirá tu pedido en {settings.storeName}, {settings.storeAddress}.</>
          )}
        </p>

        {orderBlocked && (
          <div className="mb-6 rounded-2xl border border-accent/30 bg-accent/10 p-4">
            <p className="font-semibold text-accent">{orderBlockedReason}</p>
            <p className="mt-1 text-sm text-muted">
              {settings?.closedTitle && storeClosed
                ? "Podés ver el menú, pero no se pueden tomar pedidos ahora."
                : "Probá con el otro canal o volvé más tarde."}
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <h2 className="font-semibold text-fg">Mis datos</h2>
            <p className="text-sm text-muted">
              Canal: {ORDER_TYPE_LABELS[orderType]}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <input
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Nombre*"
                className={inputClass}
              />
              <input
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Apellido*"
                className={inputClass}
              />
            </div>
            <div className="flex gap-2">
              <select
                value={dialCode}
                onChange={(e) => setDialCode(e.target.value)}
                aria-label="Código de país"
                className={inputClass + " shrink-0 bg-surface-2 pr-2"}
              >
                {DIAL_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                inputMode="tel"
                placeholder="Teléfono*"
                className={inputClass + " flex-1"}
              />
            </div>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              placeholder="Email*"
              className={inputClass}
            />
            {settings?.marketingOptIn && (
              <label className="flex items-start gap-2 text-sm text-fg">
                <input
                  type="checkbox"
                  checked={marketingOptIn}
                  onChange={(e) => setMarketingOptIn(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0"
                />
                <span>
                  {checkoutConsentLabel(settings.storeName)}
                  <span className="block text-xs text-muted">
                    Es opcional: no hace falta para hacer tu pedido. Podés pedir la baja cuando quieras.
                  </span>
                </span>
              </label>
            )}
            {orderType === "DELIVERY" && (
              <div className="flex flex-col gap-1">
                <AddressAutocomplete
                  value={address}
                  onChange={handleAddressChange}
                  onSelect={handleAddressSelect}
                  placeholder="Dirección de envío*"
                  className={inputClass}
                />
                {checkingZone && (
                  <p className="text-xs text-muted">Calculando el envío...</p>
                )}
                {zoneError && (
                  <p className="text-xs text-accent">{zoneError}</p>
                )}
                {zonePreview?.zoneName && (
                  <p className="text-xs text-muted">
                    Zona: {zonePreview.zoneName} —{" "}
                    {formatCurrency(zonePreview.fee)} de envío
                  </p>
                )}
              </div>
            )}
          </section>

          <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <h2 className="font-semibold text-fg">Método de pago</h2>
            <div className="flex flex-wrap gap-2">
              {showCashPill && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod("CASH")}
                  className={pillClass(paymentMethod === "CASH")}
                >
                  Efectivo
                </button>
              )}
              {showTransferPill && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod("TRANSFER")}
                  className={pillClass(paymentMethod === "TRANSFER")}
                >
                  Transferencia
                </button>
              )}
              {showMpPill && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod("MP")}
                  className={pillClass(paymentMethod === "MP")}
                >
                  Mercado Pago
                </button>
              )}
            </div>
            {paymentMethod === "CASH" && (
              <input
                value={changeFor}
                onChange={(e) => setChangeFor(e.target.value)}
                type="number"
                placeholder="¿Con cuánto vas a pagar? (opcional)"
                className={inputClass}
              />
            )}
            {paymentMethod === "TRANSFER" && (
              <div className="rounded-lg bg-surface-2 p-3 text-sm text-fg">
                Transferí a este alias/CBU y aclaralo con tu nombre:
                <p className="mt-1 font-mono font-semibold text-accent">
                  {settings?.bankAlias ?? "Consultá el alias al confirmar"}
                </p>
              </div>
            )}
            {paymentMethod === "MP" && (
              <p className="rounded-lg bg-surface-2 p-3 text-sm text-fg">
                Al confirmar te mostramos el alias de {settings?.storeName ?? "el local"}{" "}
                para que lo copies y transfieras desde Mercado Pago. El local
                confirma tu pago a mano.
              </p>
            )}
          </section>

          <section className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <label className="text-sm font-medium text-fg">
              ¿Quieres aclarar algo sobre tu pedido?
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value.slice(0, 150))}
              rows={2}
              className={inputClass}
            />
          </section>

          <section className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <label className="text-sm font-medium text-fg">Código de cupón</label>
            {appliedCoupon ? (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-2 px-3 py-2 text-sm">
                <span className="text-fg">
                  <span className="font-mono font-semibold text-accent">
                    {appliedCoupon.code}
                  </span>{" "}
                  aplicado: −{formatCurrency(appliedCoupon.discountAmount)}
                </span>
                <button
                  type="button"
                  onClick={removeCoupon}
                  className="shrink-0 font-medium text-muted underline hover:text-fg"
                >
                  Quitar
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                  placeholder="Ej: BIENVENIDA10"
                  className={inputClass + " flex-1 font-mono uppercase"}
                />
                <button
                  type="button"
                  onClick={handleApplyCoupon}
                  disabled={checkingCoupon || !couponCode.trim()}
                  className="shrink-0 rounded-lg border border-line px-4 py-2 text-sm font-medium text-fg transition hover:bg-surface-2 disabled:opacity-60"
                >
                  {checkingCoupon ? "Verificando..." : "Aplicar"}
                </button>
              </div>
            )}
            {couponError && <p className="text-sm text-red-500">{couponError}</p>}
          </section>

          {(settings?.loyaltyPrograms || (settings?.loyaltySurprises?.length ?? 0) > 0) && (
            <section className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-6 shadow-sm">
              <label className="text-sm font-medium text-fg">Beneficios de fidelización</label>
              {appliedReward ? (
                <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-2 px-3 py-2 text-sm">
                  <span className="text-fg">
                    <span className="font-semibold text-accent">{appliedReward.programName}</span>{" "}
                    aplicado:{" "}
                    {appliedRewardCoins
                      ? `usás ${appliedRewardCoins}`
                      : `−${formatCurrency(appliedReward.discountAmount)}`}
                  </span>
                  <button
                    type="button"
                    onClick={removeReward}
                    className="shrink-0 font-medium text-muted underline hover:text-fg"
                  >
                    Quitar
                  </button>
                </div>
              ) : benefits === null ? (
                <>
                  <p className="text-xs text-muted">
                    Si ya sos cliente, usá el mismo teléfono y email de tus pedidos para ver tus
                    beneficios.
                  </p>
                  <button
                    type="button"
                    onClick={handleLoadBenefits}
                    disabled={checkingBenefits || !phone.trim() || !email.trim()}
                    className="self-start rounded-lg border border-line px-4 py-2 text-sm font-medium text-fg transition hover:bg-surface-2 disabled:opacity-60"
                  >
                    {checkingBenefits ? "Verificando..." : "Ver mis beneficios"}
                  </button>
                </>
              ) : benefits.length === 0 ? (
                <p className="text-sm text-muted">Por ahora no tenés beneficios para usar.</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {benefits.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => handleApplyReward(r.id)}
                      disabled={applyingReward}
                      className="rounded-lg border border-line px-3 py-2 text-left transition hover:bg-surface-2 disabled:opacity-60"
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold text-accent">
                        {r.rewardType === "FIXED" && <BlendCoin size={20} />}
                        {rewardShort(r.rewardType, r.rewardValue, true)}{" "}
                        <span className="font-normal text-fg">· {r.programName}</span>
                      </span>
                      <span className="block text-xs text-muted">
                        Vence el {fmtDay(r.expiresAt)}
                        {rewardConditionsText(r, true) && ` · ${rewardConditionsText(r, true)}`}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {benefitsError && <p className="text-sm text-red-500">{benefitsError}</p>}
              {(benefits !== null || appliedReward) && <p className="text-xs text-muted">{COINS_NOTE}</p>}
              {settings?.loyaltySurprises && settings.loyaltySurprises.length > 0 && (
                <div className="mt-2">
                  <SurpriseInfo surprises={settings.loyaltySurprises} />
                </div>
              )}
            </section>
          )}

          <section className="rounded-2xl border border-line bg-surface p-6 shadow-sm">
            <h2 className="mb-3 font-semibold text-fg">Resumen</h2>
            <ul className="mb-3 flex flex-col gap-1 text-sm text-muted">
              {lines.map((line, i) => (
                <li key={i}>
                  {line.quantity}× {line.name}
                  {line.options && line.options.length > 0 && (
                    <span className="text-muted">
                      {" "}
                      ({line.options.map((o) => o.name).join(", ")})
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex justify-between text-sm text-muted">
              <span>Subtotal</span>
              <span>{formatCurrency(itemsSubtotal)}</span>
            </div>
            {automatic.applications.map((app, i) => (
              <div key={i} className="flex justify-between text-sm text-accent">
                <span>{app.title}</span>
                <span>−{formatCurrency(app.amount)}</span>
              </div>
            ))}
            {appliedCoupon && (
              <div className="flex justify-between text-sm text-accent">
                <span>Cupón {appliedCoupon.code}</span>
                <span>−{formatCurrency(couponDiscountAmount)}</span>
              </div>
            )}
            {appliedReward && (
              <div className="flex justify-between text-sm text-accent">
                <span>Beneficio {appliedReward.programName}</span>
                <span>−{formatCurrency(rewardDiscountAmount)}</span>
              </div>
            )}
            {orderType === "DELIVERY" && (
              <div className="flex justify-between text-sm text-muted">
                <span>Envío</span>
                {deliveryFee < baseDeliveryFee ? (
                  <span>
                    <span className="mr-1 line-through">
                      {formatCurrency(baseDeliveryFee)}
                    </span>
                    {formatCurrency(deliveryFee)}
                  </span>
                ) : (
                  <span>{formatCurrency(deliveryFee)}</span>
                )}
              </div>
            )}
            <div className="mt-2 flex justify-between border-t border-line pt-2 font-semibold text-fg">
              <span>Total</span>
              <span>{formatCurrency(total)}</span>
            </div>
          </section>

          {error && <p className="text-sm text-red-500">{error}</p>}

          <button
            type="submit"
            disabled={submitting || orderBlocked}
            className="rounded-lg bg-accent-solid px-4 py-4 font-semibold text-on-accent transition hover:bg-accent-solid-hover disabled:opacity-60"
          >
            {orderBlocked
              ? "Pedidos pausados"
              : submitting
                ? "Enviando..."
                : `Pagar ${formatCurrency(total)} (${PAYMENT_METHOD_LABELS[paymentMethod]})`}
          </button>
        </form>
      </main>
    </div>
  );
}
