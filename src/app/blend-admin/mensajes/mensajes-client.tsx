"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import BlendAdminHeader from "@/components/BlendAdminHeader";
import {
  FILE_ACCEPT,
  MessageFileView,
  checkFile,
  formatSize,
  messageRequestInit,
  type MessageFileInfo,
} from "@/components/MessageFile";

interface ThreadRow {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  lastBody: string;
  lastFromBlend: boolean;
  lastAt: string;
  unread: number;
}

interface ChatMessageDTO {
  id: string;
  fromBlend: boolean;
  body: string;
  createdAt: string;
  file: MessageFileInfo | null;
}

interface AnnouncementRow {
  id: string;
  body: string;
  createdAt: string;
  tenantId: string | null;
  tenantName: string | null;
  readBy: number;
  total: number;
}

interface TenantOption {
  id: string;
  name: string;
  slug?: string;
}

const AR_TZ = "America/Argentina/Buenos_Aires";
const POLL_MS = 5_000;
const MAX_LENGTH = 1000;

function fmtWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("es-AR", {
    timeZone: AR_TZ,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function MensajesClient() {
  const [tab, setTab] = useState<"chat" | "avisos">("chat");

  return (
    <div>
      <BlendAdminHeader />
      <main className="mx-auto max-w-5xl px-6 py-10">
        <h2 className="mb-1 text-2xl font-bold text-navy-900">Mensajes</h2>
        <p className="mb-6 text-sm text-neutral-500">
          El chat con los locales (les escribís vos o te escriben desde el asistente) y
          los avisos que les mandás a la campanita de la comanda y del panel.
        </p>

        <div className="mb-6 flex gap-1 border-b border-neutral-200">
          {(
            [
              ["chat", "Chat con locales"],
              ["avisos", "Avisos (campanita)"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={
                "-mb-px border-b-2 px-4 py-2 text-sm font-medium " +
                (tab === key
                  ? "border-navy-900 text-navy-900"
                  : "border-transparent text-neutral-500 hover:text-neutral-800")
              }
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "chat" ? <ChatTab /> : <AvisosTab />}
      </main>
    </div>
  );
}

// --- Chat con locales -------------------------------------------------------

function ChatTab() {
  const [threads, setThreads] = useState<ThreadRow[] | null>(null);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadThreads = useCallback(async () => {
    try {
      setThreads(await apiFetch<ThreadRow[]>("/api/blend-admin/support"));
      setError(null);
    } catch (err) {
      setError((err as ApiError).message);
    }
  }, []);

  useEffect(() => {
    loadThreads();
    apiFetch<(TenantOption & { slug: string })[]>("/api/blend-admin/tenants")
      .then((all) => setTenants(all.map((t) => ({ id: t.id, name: t.name, slug: t.slug }))))
      .catch(() => {});
    const id = setInterval(() => {
      if (document.visibilityState === "visible") loadThreads();
    }, POLL_MS * 2);
    return () => clearInterval(id);
  }, [loadThreads]);

  // La conversación abierta: una que ya existe, o una nueva con un local que
  // todavía no tiene mensajes (queda en la lista cuando se manda el primero).
  const existing = threads?.find((t) => t.tenantId === selected) ?? null;
  const fresh = !existing ? tenants.find((t) => t.id === selected) : undefined;
  const current: ThreadRow | null =
    existing ??
    (fresh
      ? {
          tenantId: fresh.id,
          tenantName: fresh.name,
          tenantSlug: fresh.slug ?? "",
          lastBody: "",
          lastFromBlend: true,
          lastAt: new Date().toISOString(),
          unread: 0,
        }
      : null);

  return (
    <div>
      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

      <div className={"mb-4 " + (selected ? "hidden md:block" : "")}>
        <label className="mb-1 block text-xs font-medium text-neutral-600">
          Escribirle a un local
        </label>
        <select
          value=""
          onChange={(e) => e.target.value && setSelected(e.target.value)}
          className="w-full max-w-xs rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        >
          <option value="">Elegir un local...</option>
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>

      {threads === null ? (
        <p className="text-neutral-500">Cargando...</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-[280px_1fr]">
          <div className={selected ? "hidden md:block" : ""}>
            {threads.length === 0 ? (
              <p className="rounded-2xl border border-neutral-200 px-4 py-6 text-center text-sm text-neutral-500">
                Todavía no hay conversaciones. Elegí un local arriba para escribirle, o
                esperá a que alguno te escriba desde el asistente.
              </p>
            ) : (
              <ul className="divide-y divide-neutral-100 overflow-hidden rounded-2xl border border-neutral-200">
                {threads.map((t) => (
                  <li key={t.tenantId}>
                    <button
                      type="button"
                      onClick={() => setSelected(t.tenantId)}
                      className={
                        "block w-full px-4 py-3 text-left hover:bg-neutral-50 " +
                        (selected === t.tenantId ? "bg-neutral-50" : "")
                      }
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-neutral-900">
                          {t.tenantName}
                        </span>
                        {t.unread > 0 && (
                          <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 px-1.5 text-xs font-bold text-white">
                            {t.unread}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-neutral-500">
                        {t.lastFromBlend ? "Vos: " : ""}
                        {t.lastBody}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-neutral-400">
                        {fmtWhen(t.lastAt)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={selected ? "" : "hidden md:block"}>
            {current ? (
              <Conversation
                key={current.tenantId}
                thread={current}
                onBack={() => setSelected(null)}
                onChanged={loadThreads}
              />
            ) : (
              <p className="rounded-2xl border border-neutral-200 px-4 py-10 text-center text-sm text-neutral-500">
                Elegí una conversación.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Conversation({
  thread,
  onBack,
  onChanged,
}: {
  thread: ThreadRow;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessageDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastId = useRef<string | null>(null);
  const { tenantId } = thread;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await apiFetch<ChatMessageDTO[]>(
          `/api/blend-admin/support/${tenantId}`
        );
        if (cancelled) return;
        const newest = data[data.length - 1];
        // Abrir la conversación (o que llegue algo con ella abierta) = leído.
        if (lastId.current === null || (newest && newest.id !== lastId.current)) {
          if (data.some((m) => !m.fromBlend)) {
            apiFetch(`/api/blend-admin/support/${tenantId}/read`, { method: "POST" })
              .then(() => onChanged())
              .catch(() => {});
          }
        }
        lastId.current = newest?.id ?? "";
        setMessages(data);
        setError(null);
      } catch (err) {
        if (!cancelled) setError((err as ApiError).message);
      }
    }
    load();
    const id = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [tenantId, onChanged]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages?.length]);

  function pickFile(f: File | undefined) {
    if (!f) return;
    const problem = checkFile(f);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setFile(f);
  }

  async function send() {
    const body = text.trim();
    if ((!body && !file) || sending) return;
    setSending(true);
    setError(null);
    try {
      const msg = await apiFetch<ChatMessageDTO>(
        `/api/blend-admin/support/${tenantId}`,
        messageRequestInit(body, file)
      );
      lastId.current = msg.id;
      setMessages((prev) => [...(prev ?? []), msg]);
      setText("");
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      onChanged();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-[70vh] flex-col overflow-hidden rounded-2xl border border-neutral-200">
      <div className="flex items-center gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-3">
        <button
          type="button"
          onClick={onBack}
          className="text-sm text-neutral-500 hover:text-neutral-900 md:hidden"
        >
          ← Volver
        </button>
        <p className="font-semibold text-neutral-900">{thread.tenantName}</p>
        <span className="text-xs text-neutral-400">/{thread.tenantSlug}</span>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {messages === null ? (
          <p className="py-6 text-center text-sm text-neutral-500">Cargando...</p>
        ) : messages.length === 0 ? (
          <p className="py-6 text-center text-sm text-neutral-500">
            Todavía no hay mensajes con {thread.tenantName}. Escribí el primero: le
            aparece en el ícono del asistente de su comanda y su panel.
          </p>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={"flex " + (m.fromBlend ? "justify-end" : "justify-start")}
            >
              <div
                className={
                  "max-w-[80%] rounded-2xl px-3 py-2 text-sm " +
                  (m.fromBlend
                    ? "rounded-br-sm bg-navy-900 text-white"
                    : "rounded-bl-sm bg-neutral-100 text-neutral-800")
                }
              >
                {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                {m.file && (
                  <MessageFileView
                    messageId={m.id}
                    file={m.file}
                    filesBase="/api/blend-admin/support/files"
                    onDark={m.fromBlend}
                  />
                )}
                <p
                  className={
                    "mt-0.5 text-[10px] " +
                    (m.fromBlend ? "text-white/70" : "text-neutral-400")
                  }
                >
                  {fmtWhen(m.createdAt)}
                </p>
              </div>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <div className="border-t border-neutral-200 px-4 py-3">
        {error && <p className="mb-2 text-xs text-red-600">{error}</p>}
        {file && (
          <div className="mb-2 flex items-center gap-2 rounded-lg bg-neutral-100 px-3 py-1.5 text-xs text-neutral-700">
            <span aria-hidden="true">📎</span>
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
            <span className="shrink-0 text-neutral-400">{formatSize(file.size)}</span>
            <button
              type="button"
              onClick={() => {
                setFile(null);
                if (fileInput.current) fileInput.current.value = "";
              }}
              aria-label="Quitar archivo"
              className="shrink-0 text-neutral-500 hover:text-neutral-900"
            >
              ✕
            </button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            ref={fileInput}
            type="file"
            accept={FILE_ACCEPT}
            className="hidden"
            onChange={(e) => pickFile(e.target.files?.[0])}
          />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            aria-label="Adjuntar archivo"
            title="Adjuntar PDF o imagen"
            className="rounded-lg border border-neutral-300 px-2.5 py-2 text-base leading-none text-neutral-600 hover:bg-neutral-100"
          >
            📎
          </button>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, MAX_LENGTH))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={2}
            placeholder={`Escribirle a ${thread.tenantName}...`}
            className="flex-1 resize-none rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-navy-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={send}
            disabled={sending || (!text.trim() && !file)}
            className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 disabled:opacity-50"
          >
            {sending ? "..." : "Enviar"}
          </button>
        </div>
      </div>
    </div>
  );
}

// --- Avisos (campanita) -----------------------------------------------------

function AvisosTab() {
  const [rows, setRows] = useState<AnnouncementRow[] | null>(null);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [target, setTarget] = useState<string>("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await apiFetch<AnnouncementRow[]>("/api/blend-admin/announcements"));
    } catch (err) {
      setError((err as ApiError).message);
    }
  }, []);

  useEffect(() => {
    load();
    apiFetch<TenantOption[]>("/api/blend-admin/tenants")
      .then((all) => setTenants(all.map((t) => ({ id: t.id, name: t.name }))))
      .catch(() => {});
  }, [load]);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    setOk(null);
    try {
      await apiFetch("/api/blend-admin/announcements", {
        method: "POST",
        body: JSON.stringify({ tenantId: target || null, body }),
      });
      setText("");
      setOk(
        target
          ? "Aviso enviado."
          : "Aviso enviado a todos los locales."
      );
      load();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-neutral-200 p-4">
        <h3 className="mb-3 font-semibold text-neutral-900">Nuevo aviso</h3>
        <label className="mb-1 block text-xs font-medium text-neutral-600">Para</label>
        <select
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          className="mb-3 w-full max-w-xs rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        >
          <option value="">Todos los locales</option>
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, MAX_LENGTH))}
          rows={3}
          placeholder="Escribí el aviso que van a ver en la campanita..."
          className="w-full resize-y rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-navy-500 focus:outline-none"
        />
        <div className="mt-2 flex items-center gap-3">
          <button
            type="button"
            onClick={send}
            disabled={sending || !text.trim()}
            className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 disabled:opacity-50"
          >
            {sending ? "Enviando..." : "Enviar aviso"}
          </button>
          <span className="text-xs text-neutral-400">
            {text.length}/{MAX_LENGTH}
          </span>
          {error && <span className="text-sm text-red-600">{error}</span>}
          {ok && <span className="text-sm text-green-700">{ok}</span>}
        </div>
      </section>

      <section>
        <h3 className="mb-3 font-semibold text-neutral-900">Avisos enviados</h3>
        {rows === null ? (
          <p className="text-neutral-500">Cargando...</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-neutral-500">Todavía no mandaste ningún aviso.</p>
        ) : (
          <ul className="space-y-3">
            {rows.map((a) => (
              <li key={a.id} className="rounded-xl border border-neutral-200 px-4 py-3">
                <p className="whitespace-pre-wrap text-sm text-neutral-800">{a.body}</p>
                <p className="mt-1 text-xs text-neutral-400">
                  {fmtWhen(a.createdAt)} · Para{" "}
                  {a.tenantId ? (a.tenantName ?? "un local") : "todos los locales"} ·
                  Leído por {a.readBy} de {a.total}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
