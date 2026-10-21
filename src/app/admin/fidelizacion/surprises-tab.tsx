"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { fmtDay } from "@/lib/billing-shared";
import { formatCurrency } from "@/types";
import BlendCoin from "@/components/BlendCoin";
import { coinsText } from "@/lib/coins";
import {
  LOYALTY_PROGRAM_STATUS_LABELS,
  daysLabel,
  rewardBoth,
  type LoyaltyProgramStatus,
  type LoyaltyRewardType,
} from "@/lib/loyalty-shared";
import {
  SURPRISE_HOW_IT_WORKS,
  SURPRISE_MAX_PRIZES,
  SURPRISE_MODE_LABELS,
  SURPRISE_ORDER_TYPE_LABELS,
  SURPRISE_OUTCOME_LABELS,
  type LoyaltySurpriseDTO,
  type SurpriseEntryRowDTO,
  type SurpriseMode,
  type SurpriseOrderType,
  maxCostEstimate,
  percentText,
  prizeShares,
  surpriseEligibilityText,
  surpriseHeadline,
  surprisePrizesText,
  surpriseRedeemText,
} from "@/lib/loyalty-surprise-shared";
import { prettyPhone } from "@/lib/loyalty-panel-shared";

// Sorpresas: el local elige cuándo regalar (cada N pedidos entregados o por probabilidad), qué
// regalar y con qué condiciones. El pedido ganador recibe un beneficio común de Fidelización,
// que usa en su próxima compra. Cada cambio rige para lo que venga: los premios ya emitidos
// conservan las condiciones con las que se ganaron.

const STATUS_STYLES: Record<LoyaltyProgramStatus, string> = {
  ACTIVE: "bg-green-100 text-green-700",
  PAUSED: "bg-amber-100 text-amber-700",
  FINISHED: "bg-neutral-200 text-neutral-600",
};

// Lunes a domingo, con el número de día que usa el sistema (0 = domingo).
const WEEK: { day: number; label: string }[] = [
  { day: 1, label: "Lun" },
  { day: 2, label: "Mar" },
  { day: 3, label: "Mié" },
  { day: 4, label: "Jue" },
  { day: 5, label: "Vie" },
  { day: 6, label: "Sáb" },
  { day: 0, label: "Dom" },
];

interface PrizeDraft {
  type: LoyaltyRewardType;
  value: string;
  weight: string;
}

interface Draft {
  name: string;
  mode: SurpriseMode;
  everyN: string;
  chancePercent: string;
  minPurchase: string;
  orderTypes: SurpriseOrderType[];
  orderDays: number[];
  prizes: PrizeDraft[];
  minRedeem: string;
  validDays: string;
  enabledDays: number[];
  maxRewards: string;
  maxPerCustomer: string;
  terms: string;
  endsOn: string;
}

const EMPTY: Draft = {
  name: "",
  mode: "EVERY_N",
  everyN: "30",
  chancePercent: "5",
  minPurchase: "0",
  orderTypes: [],
  orderDays: [],
  prizes: [{ type: "FIXED", value: "", weight: "1" }],
  minRedeem: "0",
  validDays: "15",
  enabledDays: [],
  maxRewards: "",
  maxPerCustomer: "1",
  terms: "",
  endsOn: "",
};

function toDraft(s: LoyaltySurpriseDTO): Draft {
  return {
    name: s.name,
    mode: s.mode,
    everyN: s.everyN != null ? String(s.everyN) : EMPTY.everyN,
    chancePercent: s.chancePercent != null ? String(s.chancePercent).replace(".", ",") : EMPTY.chancePercent,
    minPurchase: String(s.minPurchase),
    orderTypes: s.orderTypes,
    orderDays: s.orderDays,
    prizes: s.prizes.map((p) => ({ type: p.type, value: String(p.value), weight: String(p.weight) })),
    minRedeem: String(s.minRedeem),
    validDays: String(s.validDays),
    enabledDays: s.enabledDays,
    maxRewards: s.maxRewards != null ? String(s.maxRewards) : "",
    maxPerCustomer: s.maxPerCustomer != null ? String(s.maxPerCustomer) : "",
    terms: s.terms ?? "",
    endsOn: s.endsOn ?? "",
  };
}

const num = (s: string) => Number(s.replace(",", ".")) || 0;
const optInt = (s: string) => (s.trim() === "" ? null : Math.round(num(s)));

function toPayload(d: Draft) {
  return {
    name: d.name.trim(),
    mode: d.mode,
    everyN: d.mode === "EVERY_N" ? Math.round(num(d.everyN)) : null,
    chancePercent: d.mode === "CHANCE" ? num(d.chancePercent) : null,
    minPurchase: num(d.minPurchase),
    orderTypes: d.orderTypes,
    orderDays: d.orderDays,
    prizes: d.prizes.map((p) => ({ type: p.type, value: num(p.value), weight: Math.round(num(p.weight)) })),
    minRedeem: num(d.minRedeem),
    validDays: Math.round(num(d.validDays)),
    enabledDays: d.enabledDays,
    maxRewards: optInt(d.maxRewards),
    maxPerCustomer: optInt(d.maxPerCustomer),
    terms: d.terms.trim() === "" ? null : d.terms.trim(),
    endsOn: d.endsOn === "" ? null : d.endsOn,
  };
}

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

export default function SurprisesTab() {
  const [items, setItems] = useState<LoyaltySurpriseDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // "new" = creando; un id = editando esa sorpresa; null = cerrado.
  const [editing, setEditing] = useState<string | "new" | null>(null);

  function load() {
    apiFetch<LoyaltySurpriseDTO[]>("/api/admin/loyalty/surprises")
      .then(setItems)
      .catch((err: ApiError) => setError(err.message));
  }
  useEffect(load, []);

  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <b>Antes de activar una sorpresa:</b> un premio al azar vinculado a una compra puede requerir
        autorización o inscripción según tu provincia. Revisalo con un profesional. Las bases y
        condiciones que cargues se muestran a tus clientes.
      </p>

      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {editing === "new" && (
        <SurpriseForm
          initial={EMPTY}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}

      {!items ? (
        !error && <p className="text-neutral-500">Cargando...</p>
      ) : (
        <>
          {editing !== "new" && (
            <button
              onClick={() => setEditing("new")}
              className="w-fit rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
            >
              + Crear sorpresa
            </button>
          )}

          {items.length === 0 && editing !== "new" && (
            <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600 shadow-sm">
              Todavía no tenés ninguna sorpresa. Un ejemplo: <i>&ldquo;Entre cada 30 pedidos de $ 20.000 o
              más, uno gana $ 5.000 de descuento para su próxima compra.&rdquo;</i>
            </p>
          )}

          {items.map((s) =>
            editing === s.id ? (
              <SurpriseForm
                key={s.id}
                id={s.id}
                initial={toDraft(s)}
                lockMode={s.entries > 0}
                onCancel={() => setEditing(null)}
                onSaved={() => {
                  setEditing(null);
                  load();
                }}
              />
            ) : (
              <SurpriseCard key={s.id} item={s} onEdit={() => setEditing(s.id)} onChanged={load} />
            )
          )}
        </>
      )}
    </div>
  );
}

function SurpriseCard({
  item: s,
  onEdit,
  onChanged,
}: {
  item: LoyaltySurpriseDTO;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showEntries, setShowEntries] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  const action = (a: "pause" | "resume" | "finish") =>
    run(() =>
      apiFetch(`/api/admin/loyalty/surprises/${s.id}`, {
        method: "PATCH",
        body: JSON.stringify({ action: a }),
      })
    );

  const hasActivity = s.entries > 0 || s.won > 0;
  const shares = prizeShares(s.prizes);
  const cost = maxCostEstimate(s);
  const rate = s.won > 0 ? `${Math.round((s.used / s.won) * 100)}%` : "—";

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-bold text-navy-900">{s.name}</h3>
            <span className={"rounded-full px-2.5 py-0.5 text-xs font-semibold " + STATUS_STYLES[s.status]}>
              {LOYALTY_PROGRAM_STATUS_LABELS[s.status]}
            </span>
            <span className="text-xs text-neutral-400">{SURPRISE_MODE_LABELS[s.mode]}</span>
          </div>
          <p className="mt-1 text-sm text-neutral-700">{surpriseHeadline(s)}</p>
          <p className="mt-0.5 text-xs text-neutral-500">{surpriseEligibilityText(s)}</p>
          <ul className="mt-2 flex flex-col gap-0.5 text-sm text-neutral-700">
            {s.prizes.map((p, i) => (
              <li key={i} className="flex items-center gap-1.5">
                {p.type === "FIXED" && <BlendCoin size={14} />}
                <b>{rewardBoth(p.type, p.value)}</b>
                {s.prizes.length > 1 && (
                  <span className="text-xs text-neutral-400">· {percentText(shares[i])}% de los premios</span>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-neutral-400">
            {surpriseRedeemText(s)}
            {s.maxRewards != null && ` · Máximo ${s.maxRewards.toLocaleString("es-AR")} premios`}
            {s.maxPerCustomer != null && ` · ${s.maxPerCustomer} por cliente`}
            {cost != null && ` · Costo máximo ${formatCurrency(cost)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold">
          {s.status !== "FINISHED" && (
            <button onClick={onEdit} disabled={busy} className="text-navy-700 hover:underline disabled:opacity-50">
              Editar
            </button>
          )}
          {s.status === "ACTIVE" && (
            <button onClick={() => action("pause")} disabled={busy} className="text-amber-700 hover:underline disabled:opacity-50">
              Pausar
            </button>
          )}
          {s.status === "PAUSED" && (
            <button onClick={() => action("resume")} disabled={busy} className="text-green-700 hover:underline disabled:opacity-50">
              Reanudar
            </button>
          )}
          {s.status !== "FINISHED" && (
            <button
              onClick={() => {
                if (
                  confirm(
                    "¿Finalizar la sorpresa? Es definitivo: deja de sortear y no se puede reanudar. Los premios que tus clientes ya ganaron se pueden usar hasta que venzan."
                  )
                ) {
                  action("finish");
                }
              }}
              disabled={busy}
              className="text-neutral-500 hover:underline disabled:opacity-50"
            >
              Finalizar
            </button>
          )}
          {!hasActivity && (
            <button
              onClick={() => {
                if (confirm("¿Borrar esta sorpresa? Todavía no tuvo actividad.")) {
                  run(() => apiFetch(`/api/admin/loyalty/surprises/${s.id}`, { method: "DELETE" }));
                }
              }}
              disabled={busy}
              className="text-red-600 hover:underline disabled:opacity-50"
            >
              Borrar
            </button>
          )}
        </div>
      </div>

      {s.currentBlock && (
        <div className="mt-3">
          <div className="flex h-2.5 overflow-hidden rounded-full bg-neutral-100">
            <div
              className="h-full bg-navy-700 transition-all"
              style={{ width: `${(s.currentBlock.filled / s.currentBlock.size) * 100}%` }}
            />
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            Bloque {s.currentBlock.block}: van {s.currentBlock.filled} de {s.currentBlock.size} pedidos. El ganador
            de cada bloque se sortea al abrirlo.
          </p>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-neutral-500">
        <span>
          <b className="text-neutral-800">{s.entries.toLocaleString("es-AR")}</b>{" "}
          {s.entries === 1 ? "pedido participó" : "pedidos participaron"}
        </span>
        <span>
          <b className="text-neutral-800">{s.won}</b> {s.won === 1 ? "premio emitido" : "premios emitidos"}
        </span>
        <span>
          <b className="text-neutral-800">{s.used}</b> {s.used === 1 ? "usado" : "usados"} ({rate})
        </span>
        {s.blocked > 0 && (
          <span title="Le tocaba el premio a un pedido pero no se emitió porque se llegó a un tope">
            <b className="text-neutral-800">{s.blocked}</b> sin emitir por tope
          </span>
        )}
        {s.discountTotal > 0 && (
          <span>
            Descontado <b className="text-neutral-800">{formatCurrency(s.discountTotal)}</b> · Ventas con premio{" "}
            <b className="text-neutral-800">{formatCurrency(s.salesWithBenefit)}</b>
          </span>
        )}
        <span className="text-neutral-400">
          Participan los pedidos hechos desde el {fmtDay(s.startsAt)}
          {s.endsAt ? ` hasta el ${fmtDay(s.endsAt)}` : ""}, una vez entregados
        </span>
      </div>
      {s.status === "PAUSED" && (
        <p className="mt-2 text-xs text-amber-700">
          Pausada: no sortea pedidos nuevos. Los premios ya ganados se pueden usar hasta que venzan.
        </p>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      {s.entries > 0 && (
        <div className="mt-3">
          <button
            onClick={() => setShowEntries((v) => !v)}
            className="text-xs font-semibold text-navy-700 hover:underline"
          >
            {showEntries ? "Ocultar participaciones" : "Ver participaciones"}
          </button>
          {showEntries && <EntriesTable surpriseId={s.id} mode={s.mode} />}
        </div>
      )}
    </div>
  );
}

function EntriesTable({ surpriseId, mode }: { surpriseId: string; mode: SurpriseMode }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{
    rows: SurpriseEntryRowDTO[];
    total: number;
    page: number;
    pageSize: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ rows: SurpriseEntryRowDTO[]; total: number; page: number; pageSize: number }>(
      `/api/admin/loyalty/surprises/${surpriseId}/entries?page=${page}`
    )
      .then((d) => !cancelled && setData(d))
      .catch((err: ApiError) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [surpriseId, page]);

  if (error) return <p className="mt-2 text-sm text-red-600">{error}</p>;
  if (!data) return <p className="mt-2 text-sm text-neutral-500">Cargando...</p>;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <div className="mt-2 overflow-x-auto rounded-xl border border-neutral-200">
      <table className="w-full text-left text-sm">
        <thead className="bg-neutral-50 text-xs uppercase tracking-wide text-neutral-400">
          <tr>
            <th className="px-3 py-2">Pedido</th>
            <th className="px-3 py-2">Cliente</th>
            <th className="px-3 py-2">Fecha</th>
            {mode === "EVERY_N" && <th className="px-3 py-2">Bloque · lugar</th>}
            <th className="px-3 py-2">Resultado</th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.id} className="border-t border-neutral-100">
              <td className="px-3 py-2 font-medium text-neutral-800">{r.orderNumber != null ? `#${r.orderNumber}` : "—"}</td>
              <td className="px-3 py-2 text-neutral-700">
                {r.customerName}
                <span className="block text-xs text-neutral-400">{r.customerPhone ? prettyPhone(r.customerPhone) : ""}</span>
              </td>
              <td className="px-3 py-2 text-neutral-500">{fmtWhen(r.createdAt)}</td>
              {mode === "EVERY_N" && (
                <td className="px-3 py-2 text-neutral-500">
                  {r.block != null ? `${r.block} · ${r.position}` : "—"}
                </td>
              )}
              <td className="px-3 py-2">
                {r.outcome === "WON" && r.prize ? (
                  <span className="font-semibold text-green-700">
                    Ganó {rewardBoth(r.prize.type, r.prize.value)}
                    {r.rewardState === "USED" && <span className="ml-1 font-normal text-neutral-500">(usado)</span>}
                    {r.rewardState === "EXPIRED" && <span className="ml-1 font-normal text-neutral-500">(vencido)</span>}
                    {r.rewardState === "CANCELLED" && <span className="ml-1 font-normal text-neutral-500">(anulado)</span>}
                  </span>
                ) : r.outcome === "BLOCKED" ? (
                  <span className="text-amber-700" title={r.note ?? undefined}>
                    {SURPRISE_OUTCOME_LABELS.BLOCKED}
                  </span>
                ) : (
                  <span className="text-neutral-400">{SURPRISE_OUTCOME_LABELS.LOST}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pages > 1 && (
        <div className="flex items-center justify-between border-t border-neutral-100 px-3 py-2 text-xs text-neutral-500">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="font-semibold text-navy-700 disabled:opacity-40">
            ← Anterior
          </button>
          <span>
            Página {page} de {pages}
          </span>
          <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="font-semibold text-navy-700 disabled:opacity-40">
            Siguiente →
          </button>
        </div>
      )}
    </div>
  );
}

function SurpriseForm({
  id,
  initial,
  lockMode,
  onCancel,
  onSaved,
}: {
  id?: string;
  initial: Draft;
  lockMode?: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setD((prev) => ({ ...prev, [key]: value }));
  const setPrize = (i: number, patch: Partial<PrizeDraft>) =>
    setD((prev) => ({ ...prev, prizes: prev.prizes.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = toPayload(d);
      if (id) {
        await apiFetch(`/api/admin/loyalty/surprises/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ surprise: payload }),
        });
      } else {
        await apiFetch("/api/admin/loyalty/surprises", { method: "POST", body: JSON.stringify(payload) });
      }
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  const preview = toPayload(d);
  const previewPrizes = preview.prizes.filter((p) => p.value > 0);
  const previewOk =
    previewPrizes.length > 0 &&
    ((preview.mode === "EVERY_N" && (preview.everyN ?? 0) >= 2) ||
      (preview.mode === "CHANCE" && (preview.chancePercent ?? 0) > 0));
  const shares = prizeShares(preview.prizes);
  const cost = maxCostEstimate({ maxRewards: preview.maxRewards, prizes: preview.prizes });

  const input =
    "rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-navy-500 focus:outline-none";
  const label = "text-sm font-medium text-neutral-700";
  const hint = "text-xs text-neutral-400";
  const pill = (active: boolean) =>
    "rounded-lg border px-3 py-1.5 text-sm font-medium transition " +
    (active
      ? "border-navy-800 bg-navy-800 text-white"
      : "border-neutral-300 text-neutral-600 hover:bg-neutral-50");

  const toggleDay = (key: "orderDays" | "enabledDays", day: number) =>
    set(key, d[key].includes(day) ? d[key].filter((x) => x !== day) : [...d[key], day]);

  const dayPills = (key: "orderDays" | "enabledDays", allLabel: string) => (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => set(key, [])} className={pill(d[key].length === 0)}>
        {allLabel}
      </button>
      {WEEK.map((w) => (
        <button key={w.day} type="button" onClick={() => toggleDay(key, w.day)} className={pill(d[key].includes(w.day))}>
          {w.label}
        </button>
      ))}
    </div>
  );

  return (
    <form onSubmit={save} className="flex flex-col gap-4 rounded-2xl border-2 border-navy-200 bg-white p-5 shadow-sm">
      <h3 className="text-lg font-bold text-navy-900">{id ? "Editar sorpresa" : "Nueva sorpresa"}</h3>

      <div className="flex flex-col gap-1">
        <label className={label}>Nombre de la sorpresa</label>
        <input
          value={d.name}
          onChange={(e) => set("name", e.target.value)}
          maxLength={60}
          placeholder="Ej: Sorpresa de octubre"
          className={input}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className={label}>¿Cuándo se regala?</label>
        <div className="flex flex-wrap gap-2">
          {(["EVERY_N", "CHANCE"] as SurpriseMode[]).map((m) => (
            <button
              key={m}
              type="button"
              disabled={lockMode && d.mode !== m}
              onClick={() => set("mode", m)}
              className={pill(d.mode === m) + (lockMode && d.mode !== m ? " opacity-40" : "")}
            >
              {SURPRISE_MODE_LABELS[m]}
            </button>
          ))}
        </div>
        {lockMode && (
          <p className={hint}>
            Ya participaron pedidos: no se puede cambiar la forma de sortear ni el tamaño del bloque. Para eso
            creá otra sorpresa.
          </p>
        )}
      </div>

      {d.mode === "EVERY_N" ? (
        <div className="flex flex-col gap-1">
          <label className={label}>Pedidos por bloque</label>
          <input
            value={d.everyN}
            onChange={(e) => set("everyN", e.target.value)}
            inputMode="numeric"
            disabled={lockMode}
            className={input + " sm:w-48"}
          />
          <p className={hint}>
            En cada bloque de {d.everyN || "N"} pedidos entregados gana exactamente uno, al azar. El lugar
            ganador se sortea al abrir el bloque y el cliente se entera cuando le entregan el pedido.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <label className={label}>Chances de ganar de cada pedido (%)</label>
          <input
            value={d.chancePercent}
            onChange={(e) => set("chancePercent", e.target.value)}
            inputMode="decimal"
            className={input + " sm:w-48"}
          />
          <p className={hint}>
            Cada pedido entregado tira una vez con esta chance. Es azar puro: no se garantiza una cantidad
            exacta de premios. Usá el tope de premios para limitar el costo.
          </p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className={label}>Compra mínima para participar ($)</label>
          <input
            value={d.minPurchase}
            onChange={(e) => set("minPurchase", e.target.value)}
            inputMode="decimal"
            className={input}
          />
          <p className={hint}>Solo participan los pedidos de este monto o más (sin contar el envío). 0 = todos.</p>
        </div>
        <div className="flex flex-col gap-1">
          <label className={label}>Pedidos que participan</label>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => set("orderTypes", [])} className={pill(d.orderTypes.length === 0)}>
              Retiro y envío
            </button>
            {(["PICKUP", "DELIVERY"] as SurpriseOrderType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => set("orderTypes", [t])}
                className={pill(d.orderTypes.length === 1 && d.orderTypes[0] === t)}
              >
                Solo {SURPRISE_ORDER_TYPE_LABELS[t].toLowerCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className={label}>Días en que se hizo el pedido</label>
        {dayPills("orderDays", "Todos los días")}
        <p className={hint}>Por ejemplo, solo los pedidos de martes y miércoles. Cuenta el día en que el cliente pidió.</p>
      </div>

      <div className="flex flex-col gap-2">
        <label className={label}>Premios (el ganador recibe uno al azar)</label>
        {d.prizes.map((p, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2 rounded-xl bg-neutral-50 p-3">
            <div className="flex gap-2">
              <button type="button" onClick={() => setPrize(i, { type: "FIXED" })} className={pill(p.type === "FIXED")}>
                $ de descuento
              </button>
              <button type="button" onClick={() => setPrize(i, { type: "PERCENT" })} className={pill(p.type === "PERCENT")}>
                % de descuento
              </button>
            </div>
            <div className="flex flex-col gap-1">
              <span className={hint}>{p.type === "FIXED" ? "Valor ($)" : "Valor (%)"}</span>
              <input
                value={p.value}
                onChange={(e) => setPrize(i, { value: e.target.value })}
                inputMode="decimal"
                placeholder={p.type === "FIXED" ? "Ej: 5000" : "Ej: 20"}
                className={input + " w-32"}
              />
            </div>
            {d.prizes.length > 1 && (
              <div className="flex flex-col gap-1">
                <span className={hint}>Chance relativa</span>
                <input
                  value={p.weight}
                  onChange={(e) => setPrize(i, { weight: e.target.value })}
                  inputMode="numeric"
                  className={input + " w-24"}
                />
              </div>
            )}
            {d.prizes.length > 1 && (
              <span className="pb-2 text-xs text-neutral-500">{percentText(shares[i])}% de los premios</span>
            )}
            {p.type === "FIXED" && num(p.value) > 0 && (
              <span className="pb-2 text-xs text-neutral-500">
                Tu cliente lo ve como <b>{coinsText(num(p.value))}</b>
              </span>
            )}
            {d.prizes.length > 1 && (
              <button
                type="button"
                onClick={() => set("prizes", d.prizes.filter((_, j) => j !== i))}
                className="pb-2 text-xs font-semibold text-red-600 hover:underline"
              >
                Quitar
              </button>
            )}
          </div>
        ))}
        {d.prizes.length < SURPRISE_MAX_PRIZES && (
          <button
            type="button"
            onClick={() => set("prizes", [...d.prizes, { type: "FIXED", value: "", weight: "1" }])}
            className="w-fit text-sm font-semibold text-navy-700 hover:underline"
          >
            + Agregar otro premio
          </button>
        )}
        <p className={hint}>
          El descuento es sobre los productos; nunca toca el envío. Con varios premios, la chance relativa
          define cuál sale: uno con 3 y otro con 1 salen en proporción 3 a 1.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className={label}>Compra mínima para canjear el premio ($)</label>
          <input
            value={d.minRedeem}
            onChange={(e) => set("minRedeem", e.target.value)}
            inputMode="decimal"
            className={input}
          />
          <p className={hint}>Pedido mínimo (en productos) para poder usarlo. 0 = sin mínimo.</p>
        </div>
        <div className="flex flex-col gap-1">
          <label className={label}>Vigencia del premio (días)</label>
          <input
            value={d.validDays}
            onChange={(e) => set("validDays", e.target.value)}
            inputMode="numeric"
            className={input}
          />
          <p className={hint}>Cuántos días dura desde que el cliente lo gana.</p>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className={label}>Días habilitados para usar el premio</label>
        {dayPills("enabledDays", "Todos los días")}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <label className={label}>Máximo de premios en total</label>
          <input
            value={d.maxRewards}
            onChange={(e) => set("maxRewards", e.target.value)}
            inputMode="numeric"
            placeholder="Sin tope"
            className={input}
          />
          <p className={hint}>
            {cost != null ? `Costo máximo: ${formatCurrency(cost)}.` : "Vacío = sin tope. Con tope y premios en $ se calcula el costo máximo."}
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <label className={label}>Máximo por cliente</label>
          <input
            value={d.maxPerCustomer}
            onChange={(e) => set("maxPerCustomer", e.target.value)}
            inputMode="numeric"
            placeholder="Sin tope"
            className={input}
          />
          <p className={hint}>Evita que un mismo cliente se lleve varios.</p>
        </div>
        <div className="flex flex-col gap-1">
          <label className={label}>Último día para pedir</label>
          <input
            type="date"
            value={d.endsOn}
            onChange={(e) => set("endsOn", e.target.value)}
            className={input}
          />
          <p className={hint}>Vacío = sin fecha de fin. Participan los pedidos hechos desde que la creás.</p>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className={label}>Bases y condiciones (opcional)</label>
        <textarea
          value={d.terms}
          onChange={(e) => set("terms", e.target.value)}
          maxLength={800}
          rows={3}
          placeholder="Ej: Promoción válida en pedidos de este local. El premio no es transferible ni canjeable por dinero."
          className={input}
        />
        <p className={hint}>Se le muestra a tus clientes junto con las reglas.</p>
      </div>

      {previewOk && (
        <div className="rounded-xl bg-neutral-50 px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Así lo ve tu cliente</p>
          <p className="mt-1 text-sm font-semibold text-navy-900">{preview.name || "(sin nombre)"}</p>
          <p className="text-sm text-neutral-700">{surpriseHeadline(preview)}</p>
          <p className="text-xs text-neutral-500">
            {surpriseEligibilityText({ ...preview, prizes: previewPrizes }, true)}
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-neutral-700">
            <BlendCoin size={16} />
            {surprisePrizesText(previewPrizes, true)}
          </p>
          <p className="text-xs text-neutral-500">{SURPRISE_HOW_IT_WORKS}</p>
          <p className="text-xs text-neutral-400">
            {[
              preview.minRedeem > 0 ? `Pedido mínimo: ${coinsText(preview.minRedeem)}` : null,
              `Lo usás dentro de ${preview.validDays} ${preview.validDays === 1 ? "día" : "días"}`,
              preview.enabledDays.length > 0 && preview.enabledDays.length < 7 ? `Solo ${daysLabel(preview.enabledDays)}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {preview.terms && <p className="mt-1 text-xs text-neutral-400">{preview.terms}</p>}
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-navy-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-900 disabled:opacity-60"
        >
          {saving ? "Guardando..." : id ? "Guardar cambios" : "Crear sorpresa"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-600 transition hover:bg-neutral-50 disabled:opacity-60"
        >
          Cancelar
        </button>
      </div>
      {id && (
        <p className="text-xs text-neutral-400">
          Los cambios rigen para lo que venga: los premios que tus clientes ya ganaron mantienen las
          condiciones con las que se emitieron.
        </p>
      )}
    </form>
  );
}
