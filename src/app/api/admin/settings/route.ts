import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isValidHex, isOnAccentChoice, isThemeMode } from "@/lib/theme-color";
import { isStorefrontFontKey } from "@/lib/storefront-fonts";
import { getUserRole, requireTenantId } from "@/lib/tenant";
import { KITCHEN_SETTINGS_FIELDS } from "@/lib/permissions";
import { getActor } from "@/lib/audit";
import { MAX_DAY_CUTOFF_MINUTES } from "@/lib/jornada";

export const dynamic = "force-dynamic";

// Tope de banners del carrusel de /menu (más de esto vuelve pesada la carta).
const MAX_BANNERS = 8;

// Lo que la comanda y la toma de pedidos necesitan de la configuración. La cocina recibe SOLO esto:
// no el resto (conexión de Mercado Pago, alias, medios de pago, stock, diseño de la carta...).
const KITCHEN_READ_FIELDS = [
  "storeName",
  "storePhone",
  "storeAddress",
  "storeOpen",
  "deliveryEnabled",
  "pickupEnabled",
  "prepTimeDeliveryMinutes",
  "prepTimePickupMinutes",
  "deliveryFee",
] as const;

export async function GET(request: Request) {
  const tenantId = requireTenantId(request);
  const isManager = getUserRole(request) === "MANAGER";
  const [settings, tenant] = await Promise.all([
    prisma.settings.findUnique({ where: { tenantId } }),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } }),
  ]);
  // tenantSlug: para armar links a la carta pública (/<slug>/menu,
  // /<slug>/pedido/<id>) desde /comanda y /admin sin tener que resolverlo de
  // nuevo en cada pantalla.
  if (settings) {
    // mpAccessToken/mpRefreshToken nunca deberían salir del server (están
    // encriptados en reposo, pero no hay motivo para mandar ni el texto
    // cifrado al navegador) — se sacan del spread y se reemplazan por
    // mpOwnConnected, el único dato que la sección "Métodos de pago"
    // necesita mostrar (conectado / no conectado).
    const { mpAccessToken, mpRefreshToken, ...rest } = settings;
    void mpAccessToken;
    void mpRefreshToken;
    if (!isManager) {
      const row = settings as Record<string, unknown>;
      return NextResponse.json({
        ...Object.fromEntries(KITCHEN_READ_FIELDS.map((k) => [k, row[k]])),
        tenantSlug: tenant?.slug ?? null,
      });
    }
    return NextResponse.json({
      ...rest,
      tenantSlug: tenant?.slug ?? null,
      mpOwnConnected: !!settings.mpConnectedAt,
    });
  }

  return NextResponse.json({
    tenantId,
    tenantSlug: tenant?.slug ?? null,
    deliveryFee: 0,
    // Mismo neutro que usa el PATCH de acá abajo al crear la fila por
    // primera vez — este tenant todavía no tiene Settings (no debería pasar
    // para uno creado por el flujo normal de alta, que siempre la crea con
    // el nombre real, pero por las dudas no hay que mostrarle "Rowlys" al
    // dueño de OTRO local en su propio panel).
    storeName: "Mi local",
    storePhone: null,
    storeAddress: null,
    instagramHandle: null,
    tiktokHandle: null,
    bankAlias: null,
    storeOpen: true,
    deliveryEnabled: true,
    pickupEnabled: true,
    mpEnabled: true,
    cashEnabled: true,
    bankTransferEnabled: true,
    mpOwnConnected: false,
    closedTitle: null,
    closedMessage: null,
    closedImageUrl: null,
    prepTimeDeliveryMinutes: 10,
    prepTimePickupMinutes: 10,
    coverImageUrl: null,
    iconUrl: null,
    footerImageLeftUrl: null,
    footerImageRightUrl: null,
    footerColor: null,
    bannersEnabled: false,
    banners: [],
    themeColor: "#c92a2a",
    themeFont: "inter",
    themeOnAccent: "white",
    themeMode: "dark",
    updatedAt: new Date().toISOString(),
  });
}

// Todos los campos son opcionales: el form de /admin/configuracion los manda
// todos, pero el header de /comanda hace PATCH parciales de un solo toggle.
const settingsSchema = z.object({
  storeName: z.string().trim().min(1).optional(),
  storePhone: z.string().trim().optional(),
  storeAddress: z.string().trim().optional(),
  instagramHandle: z.string().trim().optional(),
  tiktokHandle: z.string().trim().optional(),
  bankAlias: z.string().trim().optional(),
  deliveryFee: z.number().min(0).optional(),
  storeOpen: z.boolean().optional(),
  deliveryEnabled: z.boolean().optional(),
  pickupEnabled: z.boolean().optional(),
  mpEnabled: z.boolean().optional(),
  cashEnabled: z.boolean().optional(),
  bankTransferEnabled: z.boolean().optional(),
  closedTitle: z.string().trim().optional(),
  closedMessage: z.string().trim().optional(),
  closedImageUrl: z.string().trim().nullable().optional(),
  prepTimeDeliveryMinutes: z.number().int().min(0).max(240).optional(),
  prepTimePickupMinutes: z.number().int().min(0).max(240).optional(),
  // Jornada operativa: minutos después de medianoche en que empieza el día del local.
  dayCutoffMinutes: z.number().int().min(0).max(MAX_DAY_CUTOFF_MINUTES).optional(),
  coverImageUrl: z.string().trim().nullable().optional(),
  iconUrl: z.string().trim().nullable().optional(),
  footerImageLeftUrl: z.string().trim().nullable().optional(),
  footerImageRightUrl: z.string().trim().nullable().optional(),
  footerColor: z
    .string()
    .trim()
    .nullable()
    .refine((v) => v == null || isValidHex(v), "Color inválido (usá formato #rrggbb).")
    .optional(),
  bannersEnabled: z.boolean().optional(),
  banners: z.array(z.string().trim().min(1)).max(MAX_BANNERS, `Podés cargar hasta ${MAX_BANNERS} banners.`).optional(),
  themeColor: z
    .string()
    .trim()
    .refine(isValidHex, "Color inválido (usá formato #rrggbb).")
    .optional(),
  themeFont: z
    .string()
    .trim()
    .refine(isStorefrontFontKey, "Tipografía inválida.")
    .optional(),
  themeOnAccent: z
    .string()
    .trim()
    .refine(isOnAccentChoice, "El color secundario es blanco o negro.")
    .optional(),
  themeMode: z
    .string()
    .trim()
    .refine(isThemeMode, "El tema es claro u oscuro.")
    .optional(),
});

export async function PATCH(request: Request) {
  const tenantId = requireTenantId(request);
  const raw = await request.json().catch(() => null);

  // La cocina solo puede abrir/cerrar el local, pausar canales y ajustar la demora (lo que hace
  // desde la comanda). Cualquier otro campo —aunque venga mezclado con uno permitido— se rechaza
  // entero: no se guarda nada a medias.
  const isManager = getUserRole(request) === "MANAGER";
  if (!isManager) {
    const allowed: readonly string[] = KITCHEN_SETTINGS_FIELDS;
    const keys = raw && typeof raw === "object" ? Object.keys(raw) : [];
    if (keys.length === 0 || keys.some((k) => !allowed.includes(k))) {
      return NextResponse.json(
        { error: "No tenés permiso para cambiar esa configuración.", code: "forbidden" },
        { status: 403 }
      );
    }
  }

  const parsed = settingsSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 }
    );
  }
  const body = parsed.data;

  // Auditoría: qué campos cambiaron de verdad (valor anterior y nuevo). Los textos largos y las
  // listas se resumen para que el registro no se llene de imágenes o banners.
  const current = await prisma.settings.findUnique({ where: { tenantId } });
  const brief = (v: unknown) =>
    Array.isArray(v) ? `${v.length} elementos` : typeof v === "string" && v.length > 120 ? `${v.slice(0, 120)}…` : v;
  const beforeVals: Record<string, unknown> = {};
  const afterVals: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    const old = (current as Record<string, unknown> | null)?.[key];
    if (JSON.stringify(old ?? null) !== JSON.stringify(value ?? null)) {
      beforeVals[key] = brief(old ?? null);
      afterVals[key] = brief(value ?? null);
    }
  }
  const auditOps =
    Object.keys(afterVals).length > 0
      ? [
          prisma.auditLog.create({
            data: {
              tenantId,
              actorUsername: getActor(request).username,
              actorRole: getActor(request).role,
              action: "SETTINGS_CHANGED",
              entityType: "SETTINGS",
              before: beforeVals as Prisma.InputJsonValue,
              after: afterVals as Prisma.InputJsonValue,
            },
          }),
        ]
      : [];

  // storeName es obligatorio al CREAR la fila (no tiene default razonable);
  // si todavía no existe Settings para este tenant y el PATCH no lo manda
  // (ej. el toggle suelto del header de /comanda), usamos "Mi local" en vez
  // de fallar — se corrige después desde /admin/configuracion.
  const [settings] = await prisma.$transaction([
    prisma.settings.upsert({
      where: { tenantId },
      create: { tenantId, storeName: "Mi local", ...body },
      update: body,
    }),
    // Tenant.name y Settings.storeName son dos campos separados: el primero
    // lo carga el super-admin al dar de alta el local (Fase 26c), el segundo
    // lo edita cada local desde acá. Sin este update quedaban
    // desincronizados — el local cambiaba su nombre y /blend-admin (la tabla
    // y la ficha de detalle) seguía mostrando el nombre viejo. Se sincroniza
    // en el mismo `$transaction` que el upsert de Settings para que las dos
    // escrituras salgan o entren juntas.
    ...(body.storeName
      ? [prisma.tenant.update({ where: { id: tenantId }, data: { name: body.storeName } })]
      : []),
    ...auditOps,
  ]);

  // Mismo criterio que el GET: nunca devolver los tokens de MP al navegador.
  const { mpAccessToken, mpRefreshToken, ...rest } = settings;
  void mpAccessToken;
  void mpRefreshToken;
  if (!isManager) {
    // La cocina recibe solo los campos que puede tocar, no la configuración completa.
    return NextResponse.json({
      storeOpen: settings.storeOpen,
      deliveryEnabled: settings.deliveryEnabled,
      pickupEnabled: settings.pickupEnabled,
      prepTimeDeliveryMinutes: settings.prepTimeDeliveryMinutes,
      prepTimePickupMinutes: settings.prepTimePickupMinutes,
    });
  }
  return NextResponse.json({ ...rest, mpOwnConnected: !!settings.mpConnectedAt });
}
