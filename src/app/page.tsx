import type { Metadata } from "next";
import Link from "next/link";
import BlendLogo from "@/components/BlendLogo";
import BlendCoin from "@/components/BlendCoin";
import { formatCurrency } from "@/types";
import { getGeneralTiers, pickTier, type Tier } from "@/lib/billing";
import { planRangeLabel } from "@/lib/billing-shared";
import { BLEND_EMAIL, BLEND_WHATSAPPS, blendWhatsappLink, whatsappLink } from "@/lib/blend-contact";
import { baseUrl } from "@/lib/base-url";

export const dynamic = "force-dynamic";

// Vista previa al compartir el link (WhatsApp, redes): imagen de Blend. Sin esto
// los chats caían al ícono de la app, que es el del local "singleton" (Rowlys).
const SHARE_TITLE = "Blend";
const SHARE_DESCRIPTION = "Menú digital y comanda para locales gastronómicos";
// URL absoluta a propósito: los chats no resuelven una relativa contra el dominio
// correcto en todos los casos.
const SHARE_IMAGE = `${baseUrl()}/blend-logo.png`;
export const metadata: Metadata = {
  openGraph: {
    type: "website",
    siteName: "Blend",
    title: SHARE_TITLE,
    description: SHARE_DESCRIPTION,
    images: [{ url: SHARE_IMAGE, width: 1200, height: 630, alt: "Blend" }],
  },
  twitter: {
    card: "summary_large_image",
    title: SHARE_TITLE,
    description: SHARE_DESCRIPTION,
    images: [SHARE_IMAGE],
  },
};

// Portada de Blend (la plataforma, no un local): página comercial para
// locales interesados + acceso "Ingresar" para los que ya son clientes. Los
// planes salen de la escala general de facturación (Fase 33), así un cambio
// de precio en el super-admin se refleja acá solo. Las cartas de cada local
// viven en /<slug>/menu (y el viejo /menu sigue redirigiendo a Rowlys, ver
// next.config.mjs) — la portada ya no linkea a ninguna en particular.

const FEATURES = [
  {
    title: "Carta digital con tu marca",
    text: "Tus productos con fotos, adicionales y stock, con los colores, la tipografía y la portada de tu local.",
  },
  {
    title: "Pedidos para retirar o delivery",
    text: "Tus clientes piden desde el celular, sin descargar nada. Con zonas de envío y tarifa por zona.",
  },
  {
    title: "Comanda en vivo",
    text: "Los pedidos llegan al instante a la cocina, con aviso sonoro e impresión automática del ticket.",
  },
  {
    title: "Cobrás como quieras",
    text: "Efectivo, transferencia o Mercado Pago por alias. Confirmás cada cobro desde la comanda.",
  },
  {
    title: "Seguimiento para el cliente",
    text: "Cada cliente ve el estado de su pedido en tiempo real y recibe avisos en el celular.",
  },
  {
    title: "Cupones y promociones",
    text: "Códigos de descuento, 2x1, combos, descuentos por medio de pago y envío gratis.",
  },
  {
    title: "Stock y recetas",
    text: "Cargá tus insumos y las recetas: Blend descuenta lo que se vende, te avisa cuando algo se acaba y registra las mermas.",
  },
  {
    title: "Métricas y reportes",
    text: "Ventas por día, productos más vendidos, clientes y cancelaciones. Todo exportable en PDF.",
  },
  {
    title: "Tus clientes, tuyos",
    text: "Base de clientes con historial de compras y direcciones, para volver a venderles.",
  },
  {
    title: "Pedidos por teléfono también",
    text: "Cargá a mano los pedidos del mostrador o del teléfono, y asigná repartidores.",
  },
];

// Integraciones: funciones extra que cada local activa cuando las necesita. Se suman
// como una línea aparte en la factura mensual (el precio se consulta, no se publica
// acá: lo define Blend por integración).
const INTEGRATIONS = [
  {
    name: "Fidelización de clientes",
    badge: "Con Blend Coins",
    tagline: "Que tus clientes vuelvan, y vuelvan más seguido.",
    points: [
      "Programas por cantidad de compras o por monto acumulado, con descuentos que se aplican solos.",
      "Cada compra suma Blend Coins: tus clientes ven su avance en una barra, en tu carta y en el seguimiento del pedido.",
      "Se identifican con su teléfono y su email, sin apps ni cuentas.",
      "Vos definís las reglas una sola vez y ves cuánto vuelven tus clientes.",
    ],
  },
  {
    name: "Blend Intelligence",
    badge: "Nuevo",
    tagline: "Tus números, explicados: qué pasa, por qué importa y qué revisar.",
    points: [
      "Alertas de stock bajo, suba de costos de insumos, merma y caída de ventas.",
      "Compra sugerida según lo que realmente consumís, mostrada como estimación y con la cuenta a la vista.",
      "Rentabilidad por producto: costo de receta, food cost y margen, para detectar lo que se vende mucho y deja poco.",
      "Los días, horarios y productos que más venden. Sin cambiar precios ni comprar nada por tu cuenta.",
    ],
  },
];

const STEPS = [
  {
    title: "Te damos de alta",
    text: "Creamos tu local en Blend y te pasamos tu usuario.",
  },
  {
    title: "Cargás tu carta",
    text: "Productos, precios, fotos y horarios, desde tu panel.",
  },
  {
    title: "Compartís tu link",
    text: "En redes, WhatsApp o con un QR en el local. Y a recibir pedidos.",
  },
];

async function loadPlans(): Promise<Tier[]> {
  try {
    return await getGeneralTiers();
  } catch {
    // Sin base no hay planes para mostrar, pero la portada tiene que andar.
    return [];
  }
}

export default async function HomePage() {
  const plans = await loadPlans();
  const whatsapp = blendWhatsappLink("Hola! Quiero saber más sobre Blend para mi local.");

  return (
    <div className="min-h-screen bg-white font-blend text-slate-700">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-100 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4">
          <Link href="/" aria-label="Blend — inicio">
            <BlendLogo className="text-2xl" />
          </Link>
          <nav className="flex items-center gap-1 text-sm font-medium sm:gap-2">
            <a href="#funciones" className="hidden rounded-lg px-3 py-2 hover:bg-blend-mist sm:block">
              Funciones
            </a>
            <a href="#integraciones" className="hidden rounded-lg px-3 py-2 hover:bg-blend-mist sm:block">
              Integraciones
            </a>
            <a href="#planes" className="hidden rounded-lg px-3 py-2 hover:bg-blend-mist sm:block">
              Planes
            </a>
            <Link
              href="/login"
              className="rounded-lg border border-blend-navy px-4 py-2 font-semibold text-blend-navy transition hover:bg-blend-navy hover:text-white"
            >
              Ingresar
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="bg-gradient-to-b from-blend-mist to-white">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-16 sm:py-24 lg:grid-cols-[1.1fr_0.9fr]">
          <div>
            <p className="mb-4 inline-block rounded-full bg-white px-3 py-1 text-xs font-semibold uppercase tracking-wide text-blend-red shadow-sm">
              Para locales gastronómicos
            </p>
            <h1 className="text-4xl font-extrabold leading-tight tracking-tight text-blend-navy sm:text-5xl">
              Tu carta digital y tus pedidos, en un solo lugar.
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-600">
              Tus clientes piden desde el celular, para retirar o con delivery. Vos los
              recibís en la cocina al instante, cobrás en efectivo, por transferencia o con Mercado Pago y ves cómo crece
              tu local.{" "}
              <strong className="text-blend-navy">
                Sin porcentajes sobre el monto de tus ventas: un precio por rango de pedidos.
              </strong>
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              {whatsapp ? (
                <a
                  href={whatsapp}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-xl bg-blend-red px-6 py-3.5 font-semibold text-white shadow-lg shadow-blend-red/20 transition hover:bg-blend-red-dark"
                >
                  Quiero Blend en mi local
                </a>
              ) : (
                <a
                  href="#planes"
                  className="rounded-xl bg-blend-red px-6 py-3.5 font-semibold text-white shadow-lg shadow-blend-red/20 transition hover:bg-blend-red-dark"
                >
                  Ver planes
                </a>
              )}
              <Link
                href="/login"
                className="rounded-xl border border-slate-300 bg-white px-6 py-3.5 font-semibold text-blend-navy transition hover:border-blend-navy"
              >
                Ya soy cliente · Ingresar
              </Link>
            </div>
          </div>

          <HeroMockup />
        </div>
      </section>

      {/* Funciones */}
      <section id="funciones" className="scroll-mt-20">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <h2 className="text-3xl font-extrabold tracking-tight text-blend-navy">
            Todo lo que tu local necesita para vender online
          </h2>
          <p className="mt-3 max-w-2xl text-slate-600">
            Una sola herramienta para la carta, los pedidos, la cocina y los números.
          </p>
          <div className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="border-l-2 border-blend-red pl-4">
                <h3 className="font-bold text-blend-navy">{f.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Integraciones */}
      <section id="integraciones" className="scroll-mt-20 bg-blend-mist">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <p className="mb-3 inline-block rounded-full bg-white px-3 py-1 text-xs font-semibold uppercase tracking-wide text-blend-red shadow-sm">
            Integraciones
          </p>
          <h2 className="text-3xl font-extrabold tracking-tight text-blend-navy">
            Sumá más herramientas cuando las necesites
          </h2>
          <p className="mt-3 max-w-2xl text-slate-600">
            Además de todo lo del panel, podés activar funciones extra para vender más y
            decidir mejor. Las pedís desde tu panel y se suman como una línea aparte en tu
            factura mensual.
          </p>
          <div className="mt-10 grid gap-6 lg:grid-cols-2">
            {INTEGRATIONS.map((it) => (
              <div key={it.name} className="flex flex-col rounded-2xl bg-white p-7 shadow-sm ring-1 ring-slate-100">
                <div className="flex flex-wrap items-center gap-3">
                  {it.name === "Fidelización de clientes" && <BlendCoin size={32} />}
                  <h3 className="text-xl font-extrabold text-blend-navy">{it.name}</h3>
                  <span className="rounded-full bg-blend-navy px-2.5 py-0.5 text-xs font-semibold text-white">
                    {it.badge}
                  </span>
                </div>
                <p className="mt-3 font-semibold text-blend-red">{it.tagline}</p>
                <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-slate-600">
                  {it.points.map((p) => (
                    <li key={p} className="flex gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blend-red" />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          {whatsapp && (
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <p className="text-sm text-slate-500">
                ¿Querés ver cómo funcionan en tu local? Escribinos y te las mostramos.
              </p>
              <a
                href={whatsapp}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl bg-blend-navy px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blend-navy-dark"
              >
                Consultar por las integraciones
              </a>
            </div>
          )}
        </div>
      </section>

      {/* Cómo funciona */}
      <section>
        <div className="mx-auto max-w-6xl px-5 py-20">
          <h2 className="text-3xl font-extrabold tracking-tight text-blend-navy">
            Empezar es simple
          </h2>
          <ol className="mt-10 grid gap-6 sm:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-2xl bg-blend-mist p-6">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-blend-navy text-sm font-bold text-white">
                  {i + 1}
                </span>
                <h3 className="mt-4 font-bold text-blend-navy">{s.title}</h3>
                <p className="mt-1.5 text-sm text-slate-600">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Planes */}
      {plans.length > 0 && (
        <section id="planes" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <h2 className="text-3xl font-extrabold tracking-tight text-blend-navy">Planes</h2>
            <p className="mt-3 max-w-2xl text-slate-600">
              Pagás según los pedidos que recibís en el mes. A fin de mes contamos tus
              pedidos y te facturamos el plan que te corresponde: si vendés menos, pagás
              menos. Todos los planes incluyen todas las funciones del panel; las integraciones
              se suman aparte.
            </p>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {plans.map((p, i) => (
                <div
                  key={p.name}
                  className="flex flex-col rounded-2xl border border-slate-200 p-5 transition hover:border-blend-navy hover:shadow-md"
                >
                  <p className="text-xs font-bold uppercase tracking-wide text-blend-red">
                    {p.name}
                  </p>
                  <p className="mt-3 text-3xl font-extrabold text-blend-navy">
                    {formatCurrency(p.price)}
                  </p>
                  <p className="text-xs text-slate-500">por mes</p>
                  <p className="mt-4 border-t border-slate-100 pt-4 text-sm font-medium text-slate-700">
                    {planRangeLabel(plans, i)}
                  </p>
                </div>
              ))}
            </div>
            <PlanExamples plans={plans} />
            <p className="mt-4 text-sm text-slate-500">
              Precios en pesos argentinos. Se factura por mes calendario completo, del 1
              al último día.
            </p>
          </div>
        </section>
      )}

      {/* Contacto */}
      <section id="contacto" className="bg-blend-navy">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-5 py-16 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-2xl font-extrabold text-white sm:text-3xl">
              ¿Querés Blend en tu local?
            </h2>
            <p className="mt-2 text-blue-100/80">
              Escribinos y lo dejamos funcionando con tu carta.
            </p>
          </div>
          {BLEND_WHATSAPPS.length > 0 || BLEND_EMAIL ? (
            <div className="flex flex-col items-start gap-3 sm:items-end">
              <div className="flex flex-wrap gap-3">
                {BLEND_WHATSAPPS.map((w) => (
                  <a
                    key={w.number}
                    href={whatsappLink(w.number, "Hola! Quiero saber más sobre Blend para mi local.")}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-xl bg-white px-5 py-3.5 font-semibold text-blend-navy transition hover:bg-blend-mist"
                  >
                    WhatsApp {w.display}
                  </a>
                ))}
              </div>
              {BLEND_EMAIL && (
                <a
                  href={`mailto:${BLEND_EMAIL}?subject=${encodeURIComponent("Quiero Blend para mi local")}`}
                  className="text-sm font-medium text-blue-100 underline-offset-4 hover:underline"
                >
                  o escribinos a {BLEND_EMAIL}
                </a>
              )}
            </div>
          ) : (
            <Link
              href="/login"
              className="rounded-xl bg-white px-6 py-3.5 font-semibold text-blend-navy transition hover:bg-blend-mist"
            >
              Ingresar
            </Link>
          )}
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-100">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-slate-500">
          <BlendLogo className="text-xl" />
          <p>© {new Date().getFullYear()} Blend · Carta digital y pedidos para locales</p>
          <Link href="/login" className="font-medium text-blend-navy hover:underline">
            Ingresar
          </Link>
        </div>
      </footer>
    </div>
  );
}

// Ejemplo con los planes reales (no montos escritos a mano): cuánto pagaría
// un local en un mes flojo y en uno fuerte.
function PlanExamples({ plans }: { plans: Tier[] }) {
  const examples = [190, 1000]
    .map((orders) => ({ orders, plan: pickTier(plans, orders) }))
    .filter((e): e is { orders: number; plan: Tier } => e.plan !== null);
  if (examples.length === 0) return null;
  return (
    <div className="mt-8 rounded-2xl bg-blend-mist p-5 text-sm text-slate-700">
      <p className="font-semibold text-blend-navy">Por ejemplo</p>
      <ul className="mt-2 space-y-1">
        {examples.map(({ orders, plan }) => (
          <li key={orders}>
            Un mes con <strong>{orders.toLocaleString("es-AR")} pedidos</strong> →{" "}
            {plan.name}, <strong>{formatCurrency(plan.price)}</strong>.
          </li>
        ))}
      </ul>
    </div>
  );
}

// Ilustración del producto armada con HTML (sin imágenes): un pedido entrando
// a la comanda, al lado de un pedazo de carta en el celular.
function HeroMockup() {
  return (
    <div aria-hidden className="relative mx-auto mb-12 w-full max-w-sm">
      <div className="rounded-[2rem] border-8 border-blend-navy bg-white p-4 shadow-2xl shadow-blend-navy/20">
        <p className="text-center text-sm font-bold text-blend-navy">Tu Local</p>
        <p className="mb-3 text-center text-[11px] text-slate-400">Abierto · Retiro y delivery</p>
        {[
          ["Hamburguesa doble", "$ 9.500"],
          ["Papas con cheddar", "$ 5.200"],
          ["Limonada", "$ 2.800"],
        ].map(([name, price]) => (
          <div key={name} className="mb-2 flex items-center gap-3 rounded-xl bg-blend-mist p-2.5">
            <div className="h-10 w-10 shrink-0 rounded-lg bg-gradient-to-br from-blend-red/80 to-blend-navy/70" />
            <div className="flex-1">
              <p className="text-xs font-semibold text-slate-800">{name}</p>
              <p className="text-[11px] text-slate-500">{price}</p>
            </div>
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blend-red text-sm font-bold text-white">
              +
            </span>
          </div>
        ))}
        <div className="mt-3 rounded-xl bg-blend-red py-2.5 text-center text-xs font-semibold text-white">
          Ver pedido · $ 17.500
        </div>
      </div>
      <div className="absolute -bottom-14 -left-3 w-48 rotate-[-4deg] rounded-2xl bg-white p-4 shadow-xl ring-1 ring-slate-100 sm:-left-10">
        <p className="text-[11px] font-bold uppercase tracking-wide text-blend-red">Nuevo pedido</p>
        <p className="mt-1 text-sm font-bold text-blend-navy">#1042 · Delivery</p>
        <p className="text-[11px] text-slate-500">Pago con Mercado Pago</p>
      </div>
    </div>
  );
}
