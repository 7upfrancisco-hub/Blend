"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { fmtDay } from "@/lib/billing-shared";
import BlendCoin from "@/components/BlendCoin";
import { coinsText } from "@/lib/coins";
import {
  type LoyaltyProgramDTO,
  type LoyaltyProgramStatus,
  type LoyaltyProgramType,
  type LoyaltyRewardType,
  LOYALTY_PROGRAM_STATUS_LABELS,
  LOYALTY_PROGRAM_TYPE_LABELS,
  programConditionsText,
  programRuleText,
} from "@/lib/loyalty-shared";

// Programas / reglas (spec de Fidelización V1, puntos 4 y 5): crear, editar,
// pausar, finalizar o borrar. Cada cambio rige para lo que venga: los beneficios
// que ya se emitieron no cambian.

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

interface Draft {
  name: string;
  type: LoyaltyProgramType;
  goal: string;
  minPurchase: string;
  rewardType: LoyaltyRewardType;
  rewardValue: string;
  minRedeem: string;
  validDays: string;
  enabledDays: number[];
  repeatable: boolean;
}

const EMPTY: Draft = {
  name: "",
  type: "PURCHASES",
  goal: "5",
  minPurchase: "0",
  rewardType: "FIXED",
  rewardValue: "",
  minRedeem: "0",
  validDays: "30",
  enabledDays: [],
  repeatable: true,
};

function toDraft(p: LoyaltyProgramDTO): Draft {
  return {
    name: p.name,
    type: p.type,
    goal: String(p.goal),
    minPurchase: String(p.minPurchase),
    rewardType: p.rewardType,
    rewardValue: String(p.rewardValue),
    minRedeem: String(p.minRedeem),
    validDays: String(p.validDays),
    enabledDays: p.enabledDays,
    repeatable: p.repeatable,
  };
}

const num = (s: string) => Number(s.replace(",", ".")) || 0;

function toPayload(d: Draft) {
  return {
    name: d.name.trim(),
    type: d.type,
    goal: num(d.goal),
    minPurchase: num(d.minPurchase),
    rewardType: d.rewardType,
    rewardValue: num(d.rewardValue),
    minRedeem: num(d.minRedeem),
    validDays: Math.round(num(d.validDays)),
    enabledDays: d.enabledDays,
    repeatable: d.repeatable,
  };
}

export default function ProgramsTab() {
  const [programs, setPrograms] = useState<LoyaltyProgramDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // "new" = creando; un id = editando ese programa; null = cerrado.
  const [editing, setEditing] = useState<string | "new" | null>(null);

  function load() {
    apiFetch<LoyaltyProgramDTO[]>("/api/admin/loyalty/programs")
      .then(setPrograms)
      .catch((err: ApiError) => setError(err.message));
  }
  useEffect(load, []);

  return (
    <div className="flex flex-col gap-4">
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {editing === "new" && (
        <ProgramForm
          initial={EMPTY}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}

      {!programs ? (
        !error && <p className="text-neutral-500">Cargando...</p>
      ) : (
        <>
          {editing !== "new" && (
            <button
              onClick={() => setEditing("new")}
              className="w-fit rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700"
            >
              + Crear programa
            </button>
          )}

          {programs.length === 0 && editing !== "new" && (
            <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-sm text-neutral-600 shadow-sm">
              Todavía no tenés ningún programa. Un ejemplo: <i>&ldquo;Cada compra de $ 15.000 o más suma
              1. Al completar 5 compras: $ 8.000 de descuento.&rdquo;</i>
            </p>
          )}

          {programs.map((p) =>
            editing === p.id ? (
              <ProgramForm
                key={p.id}
                id={p.id}
                initial={toDraft(p)}
                lockType
                onCancel={() => setEditing(null)}
                onSaved={() => {
                  setEditing(null);
                  load();
                }}
              />
            ) : (
              <ProgramCard
                key={p.id}
                program={p}
                onEdit={() => setEditing(p.id)}
                onChanged={load}
              />
            )
          )}
        </>
      )}
    </div>
  );
}

function ProgramCard({
  program: p,
  onEdit,
  onChanged,
}: {
  program: LoyaltyProgramDTO;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      apiFetch(`/api/admin/loyalty/programs/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({ action: a }),
      })
    );

  const hasActivity = p.customers > 0 || p.issued > 0;

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-bold text-navy-900">{p.name}</h3>
            <span className={"rounded-full px-2.5 py-0.5 text-xs font-semibold " + STATUS_STYLES[p.status]}>
              {LOYALTY_PROGRAM_STATUS_LABELS[p.status]}
            </span>
            <span className="text-xs text-neutral-400">{LOYALTY_PROGRAM_TYPE_LABELS[p.type]}</span>
          </div>
          <p className="mt-1 text-sm text-neutral-700">{programRuleText(p)}</p>
          {p.rewardType === "FIXED" && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-neutral-500">
              <BlendCoin size={16} />
              Tu cliente lo ve como <b className="text-neutral-700">{coinsText(p.rewardValue)}</b>
            </p>
          )}
          <p className="mt-0.5 text-xs text-neutral-400">
            {programConditionsText(p)}
            {!p.repeatable && " · Se gana una sola vez por cliente"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold">
          {p.status !== "FINISHED" && (
            <button onClick={onEdit} disabled={busy} className="text-navy-700 hover:underline disabled:opacity-50">
              Editar
            </button>
          )}
          {p.status === "ACTIVE" && (
            <button onClick={() => action("pause")} disabled={busy} className="text-amber-700 hover:underline disabled:opacity-50">
              Pausar
            </button>
          )}
          {p.status === "PAUSED" && (
            <button onClick={() => action("resume")} disabled={busy} className="text-green-700 hover:underline disabled:opacity-50">
              Reanudar
            </button>
          )}
          {p.status !== "FINISHED" && (
            <button
              onClick={() => {
                if (
                  confirm(
                    "¿Finalizar el programa? Es definitivo: deja de sumar avance y no se puede reanudar. Los beneficios que los clientes ya ganaron se pueden usar hasta que venzan."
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
                if (confirm("¿Borrar este programa? Todavía no tuvo actividad.")) {
                  run(() => apiFetch(`/api/admin/loyalty/programs/${p.id}`, { method: "DELETE" }));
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

      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-neutral-500">
        <span>
          <b className="text-neutral-800">{p.customers}</b> {p.customers === 1 ? "cliente" : "clientes"}
        </span>
        <span>
          <b className="text-neutral-800">{p.issued}</b> {p.issued === 1 ? "beneficio emitido" : "beneficios emitidos"}
        </span>
        <span>
          <b className="text-neutral-800">{p.used}</b> {p.used === 1 ? "usado" : "usados"}
        </span>
        <span className="text-neutral-400">Suma pedidos entregados desde el {fmtDay(p.startsAt)}</span>
      </div>
      {p.status === "PAUSED" && (
        <p className="mt-2 text-xs text-amber-700">
          Pausado: no suma avance nuevo. Los beneficios ya ganados se pueden usar hasta que venzan.
        </p>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}

function ProgramForm({
  id,
  initial,
  lockType,
  onCancel,
  onSaved,
}: {
  id?: string;
  initial: Draft;
  lockType?: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setD((prev) => ({ ...prev, [key]: value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = toPayload(d);
      if (id) {
        await apiFetch(`/api/admin/loyalty/programs/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ program: payload }),
        });
      } else {
        await apiFetch("/api/admin/loyalty/programs", { method: "POST", body: JSON.stringify(payload) });
      }
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  const preview = toPayload(d);
  const previewOk = preview.goal > 0 && preview.rewardValue > 0;

  const input =
    "rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-navy-500 focus:outline-none";
  const label = "text-sm font-medium text-neutral-700";
  const hint = "text-xs text-neutral-400";

  const pill = (active: boolean) =>
    "rounded-lg border px-3 py-1.5 text-sm font-medium transition " +
    (active
      ? "border-navy-800 bg-navy-800 text-white"
      : "border-neutral-300 text-neutral-600 hover:bg-neutral-50");

  return (
    <form onSubmit={save} className="flex flex-col gap-4 rounded-2xl border-2 border-navy-200 bg-white p-5 shadow-sm">
      <h3 className="text-lg font-bold text-navy-900">{id ? "Editar programa" : "Nuevo programa"}</h3>

      <div className="flex flex-col gap-1">
        <label className={label}>Nombre del programa</label>
        <input
          value={d.name}
          onChange={(e) => set("name", e.target.value)}
          maxLength={60}
          placeholder="Ej: Club ROWLY'S"
          className={input}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className={label}>Tipo de objetivo</label>
        <div className="flex flex-wrap gap-2">
          {(["PURCHASES", "AMOUNT"] as LoyaltyProgramType[]).map((t) => (
            <button
              key={t}
              type="button"
              disabled={lockType && d.type !== t}
              onClick={() => set("type", t)}
              className={pill(d.type === t) + (lockType && d.type !== t ? " opacity-40" : "")}
            >
              {LOYALTY_PROGRAM_TYPE_LABELS[t]}
            </button>
          ))}
        </div>
        {lockType && <p className={hint}>El tipo no se puede cambiar: para eso creá otro programa.</p>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className={label}>
            {d.type === "PURCHASES" ? "Meta: cantidad de compras" : "Meta: monto a acumular ($)"}
          </label>
          <input value={d.goal} onChange={(e) => set("goal", e.target.value)} inputMode="decimal" className={input} />
          <p className={hint}>
            {d.type === "PURCHASES" ? "Ej: 5 compras." : "Ej: $ 100.000 acumulados en compras."}
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <label className={label}>Compra mínima válida ($)</label>
          <input
            value={d.minPurchase}
            onChange={(e) => set("minPurchase", e.target.value)}
            inputMode="decimal"
            className={input}
          />
          <p className={hint}>Solo suman los pedidos de este monto o más (sin contar el envío). 0 = todos.</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className={label}>Recompensa</label>
          <div className="flex gap-2">
            <button type="button" onClick={() => set("rewardType", "FIXED")} className={pill(d.rewardType === "FIXED")}>
              $ de descuento
            </button>
            <button type="button" onClick={() => set("rewardType", "PERCENT")} className={pill(d.rewardType === "PERCENT")}>
              % de descuento
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <label className={label}>{d.rewardType === "FIXED" ? "Valor ($)" : "Valor (%)"}</label>
          <input
            value={d.rewardValue}
            onChange={(e) => set("rewardValue", e.target.value)}
            inputMode="decimal"
            placeholder={d.rewardType === "FIXED" ? "Ej: 8000" : "Ej: 20"}
            className={input}
          />
          <p className={hint}>
            El descuento es sobre los productos; nunca toca el envío.
            {d.rewardType === "FIXED" && num(d.rewardValue) > 0 && (
              <> Tu cliente lo ve como <b>{coinsText(num(d.rewardValue))}</b> (100 pesos = 1 coin).</>
            )}
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className={label}>Compra mínima para canjear ($)</label>
          <input
            value={d.minRedeem}
            onChange={(e) => set("minRedeem", e.target.value)}
            inputMode="decimal"
            className={input}
          />
          <p className={hint}>Pedido mínimo (en productos) para poder usar el beneficio. 0 = sin mínimo.</p>
        </div>
        <div className="flex flex-col gap-1">
          <label className={label}>Vigencia del beneficio (días)</label>
          <input
            value={d.validDays}
            onChange={(e) => set("validDays", e.target.value)}
            inputMode="numeric"
            className={input}
          />
          <p className={hint}>Cuántos días dura desde que el cliente lo desbloquea.</p>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className={label}>Días habilitados para usar el beneficio</label>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => set("enabledDays", [])} className={pill(d.enabledDays.length === 0)}>
            Todos los días
          </button>
          {WEEK.map((w) => {
            const on = d.enabledDays.includes(w.day);
            return (
              <button
                key={w.day}
                type="button"
                onClick={() =>
                  set("enabledDays", on ? d.enabledDays.filter((x) => x !== w.day) : [...d.enabledDays, w.day])
                }
                className={pill(on)}
              >
                {w.label}
              </button>
            );
          })}
        </div>
      </div>

      <label className="flex items-start gap-2 text-sm text-neutral-700">
        <input
          type="checkbox"
          checked={d.repeatable}
          onChange={(e) => set("repeatable", e.target.checked)}
          className="mt-0.5"
        />
        <span>
          Repetible: cuando el cliente llega a la meta, empieza de nuevo.
          <span className="block text-xs text-neutral-400">
            Si lo desmarcás, cada cliente gana el beneficio una sola vez.
          </span>
        </span>
      </label>

      {previewOk && (
        <div className="rounded-xl bg-neutral-50 px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Así lo ve tu cliente</p>
          <p className="mt-1 text-sm font-semibold text-navy-900">{preview.name || "(sin nombre)"}</p>
          <p className="flex items-start gap-2 text-sm text-neutral-700">
            {preview.rewardType === "FIXED" && <BlendCoin size={18} className="mt-0.5" />}
            <span>{programRuleText(preview, true)}</span>
          </p>
          <p className="text-xs text-neutral-400">{programConditionsText(preview, true)}</p>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-navy-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-navy-900 disabled:opacity-60"
        >
          {saving ? "Guardando..." : id ? "Guardar cambios" : "Crear programa"}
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
          Los cambios rigen para lo que venga: los beneficios que tus clientes ya ganaron mantienen las
          condiciones con las que se emitieron.
        </p>
      )}
    </form>
  );
}
