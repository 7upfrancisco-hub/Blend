"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiError } from "@/lib/api-client";
import { ROLE_LABELS, type UserRole } from "@/lib/permissions";
import type { UserListItem } from "@/lib/users";

const EMPTY = { name: "", username: "", password: "", role: "KITCHEN" as UserRole };

export default function UsuariosClient() {
  const [users, setUsers] = useState<UserListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  // Fila con el cambio de contraseña abierto, y lo que se está escribiendo.
  const [pwdFor, setPwdFor] = useState<string | null>(null);
  const [pwd, setPwd] = useState("");

  function load() {
    apiFetch<UserListItem[]>("/api/admin/users")
      .then(setUsers)
      .catch((err: ApiError) => setError(err.message));
  }
  useEffect(load, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await apiFetch("/api/admin/users", { method: "POST", body: JSON.stringify(form) });
      setNotice(`Usuario "${form.username.trim().toLowerCase()}" creado. Pasale su contraseña en persona.`);
      setForm(EMPTY);
      load();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  async function patch(u: UserListItem, body: Record<string, unknown>, okMessage: string) {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify(body) });
      setNotice(okMessage);
      load();
    } catch (err) {
      setError((err as ApiError).message);
      load();
    }
  }

  function changeRole(u: UserListItem, role: UserRole) {
    if (role === u.role) return;
    if (!confirm(`¿Cambiar a ${u.name ?? u.username} a ${ROLE_LABELS[role]}?`)) return;
    patch(u, { role }, `Ahora ${u.name ?? u.username} es ${ROLE_LABELS[role]}. Rige en menos de un minuto.`);
  }

  function toggleActive(u: UserListItem) {
    const msg = u.active
      ? `¿Desactivar a ${u.name ?? u.username}? Va a dejar de poder entrar y se le cierra la sesión.`
      : `¿Reactivar a ${u.name ?? u.username}?`;
    if (!confirm(msg)) return;
    patch(
      u,
      { active: !u.active },
      u.active
        ? `${u.name ?? u.username} fue desactivado. Su sesión se cierra en menos de un minuto.`
        : `${u.name ?? u.username} fue reactivado.`
    );
  }

  async function savePassword(u: UserListItem) {
    await patch(u, { password: pwd }, `Contraseña de ${u.name ?? u.username} actualizada. Pasásela en persona.`);
    setPwdFor(null);
    setPwd("");
  }

  const formOk =
    form.name.trim() !== "" && form.username.trim().length >= 3 && form.password.length >= 8;

  return (
    <div>
      <Link href="/admin/configuracion" className="text-sm font-medium text-brand-700 hover:underline">
        ← Configuración
      </Link>
      <h2 className="mb-2 mt-3 text-2xl font-bold text-navy-900">Usuarios y roles</h2>
      <p className="mb-6 max-w-2xl text-sm text-neutral-500">
        Cada persona entra con su propio usuario, así queda claro quién hizo cada cosa. No compartas tu
        contraseña: creale un usuario.
      </p>

      <div className="mb-8 grid max-w-3xl gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="font-semibold text-neutral-900">Gerente</p>
          <p className="mt-1 text-sm text-neutral-500">
            Ve y administra todo el panel: métricas, facturación, clientes, carta, stock, promociones,
            configuración y usuarios.
          </p>
        </div>
        <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
          <p className="font-semibold text-neutral-900">Cocina</p>
          <p className="mt-1 text-sm text-neutral-500">
            Trabaja en la comanda con los pedidos del local. No ve números del negocio (facturación,
            ventas, métricas) ni clientes, y no entra al panel.
          </p>
        </div>
      </div>

      <form
        onSubmit={handleCreate}
        className="mb-8 flex max-w-3xl flex-col gap-4 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm"
      >
        <h3 className="font-semibold text-neutral-900">Nuevo usuario</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Nombre *">
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Ej: Juan Pérez"
              maxLength={60}
              className={inputCls}
            />
          </Field>
          <Field
            label="Usuario para entrar *"
            hint="De 3 a 32: letras, números, punto o guion. Tiene que ser único en todo Blend (ej: juan.rowlys)."
          >
            <input
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              autoCapitalize="none"
              autoComplete="off"
              maxLength={32}
              className={inputCls}
            />
          </Field>
          <Field label="Contraseña inicial *" hint="Mínimo 8 caracteres.">
            <input
              type="password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              autoComplete="new-password"
              maxLength={72}
              className={inputCls}
            />
          </Field>
          <Field label="Rol *">
            <select
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
              className={inputCls}
            >
              <option value="KITCHEN">{ROLE_LABELS.KITCHEN}</option>
              <option value="MANAGER">{ROLE_LABELS.MANAGER}</option>
            </select>
          </Field>
        </div>
        <button
          type="submit"
          disabled={saving || !formOk}
          className="w-fit rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
        >
          {saving ? "Creando..." : "Crear usuario"}
        </button>
      </form>

      {error && <p className="mb-4 max-w-3xl rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="mb-4 max-w-3xl rounded-lg bg-green-50 px-4 py-3 text-sm text-green-700">{notice}</p>}

      {users === null ? (
        <p className="text-neutral-500">Cargando...</p>
      ) : (
        <ul className="max-w-3xl divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white shadow-sm">
          {users.map((u) => (
            <li key={u.id} className={"px-6 py-4 " + (u.active ? "" : "bg-neutral-50")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-neutral-900">
                    <span className={u.active ? "" : "text-neutral-400"}>{u.name ?? u.username}</span>
                    {u.isSelf && (
                      <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
                        Vos
                      </span>
                    )}
                    {!u.active && (
                      <span className="rounded-full bg-neutral-200 px-2 py-0.5 text-xs font-medium text-neutral-600">
                        Desactivado
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-neutral-500">Usuario: {u.username}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={u.role}
                    disabled={u.isSelf}
                    title={u.isSelf ? "No podés cambiar tu propio rol" : undefined}
                    onChange={(e) => changeRole(u, e.target.value as UserRole)}
                    aria-label={`Rol de ${u.name ?? u.username}`}
                    className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm disabled:bg-neutral-100 disabled:text-neutral-500"
                  >
                    <option value="MANAGER">{ROLE_LABELS.MANAGER}</option>
                    <option value="KITCHEN">{ROLE_LABELS.KITCHEN}</option>
                  </select>
                  <button
                    onClick={() => {
                      setPwdFor(pwdFor === u.id ? null : u.id);
                      setPwd("");
                    }}
                    className="text-sm font-medium text-brand-600 hover:underline"
                  >
                    Cambiar contraseña
                  </button>
                  {!u.isSelf && (
                    <button
                      onClick={() => toggleActive(u)}
                      className={
                        "text-sm font-medium hover:underline " + (u.active ? "text-red-600" : "text-neutral-600")
                      }
                    >
                      {u.active ? "Desactivar" : "Reactivar"}
                    </button>
                  )}
                </div>
              </div>

              {pwdFor === u.id && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <input
                    type="password"
                    value={pwd}
                    onChange={(e) => setPwd(e.target.value)}
                    placeholder="Nueva contraseña (mín. 8)"
                    autoComplete="new-password"
                    maxLength={72}
                    className={inputCls + " w-64"}
                  />
                  <button
                    onClick={() => savePassword(u)}
                    disabled={pwd.length < 8}
                    className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                  >
                    Guardar
                  </button>
                  <button onClick={() => setPwdFor(null)} className="text-sm text-neutral-500 hover:underline">
                    Cancelar
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const inputCls = "rounded-lg border border-neutral-300 px-4 py-2 focus:border-brand-500 focus:outline-none";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-sm font-medium text-neutral-700">{label}</label>
      {children}
      {hint && <span className="text-xs text-neutral-400">{hint}</span>}
    </div>
  );
}
