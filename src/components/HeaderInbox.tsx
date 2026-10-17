"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api-client";
import { isSoundEnabled, playNotice, unlockDoorbell } from "@/lib/doorbell";
import {
  FILE_ACCEPT,
  MessageFileView,
  checkFile,
  formatSize,
  messageRequestInit,
  type MessageFileInfo,
} from "@/components/MessageFile";

// Dos accesos del header del local (comanda y panel):
//  - Campanita: avisos que Blend le manda al local (solo lectura).
//  - Asistente: chat de ida y vuelta con Blend.
// Cada uno muestra un contador de sin leer que se actualiza solo, y cuando
// llega algo nuevo suena un aviso y el título de la pestaña lleva "(n)".

interface Summary {
  announcements: number;
  chat: number;
}

interface AnnouncementDTO {
  id: string;
  body: string;
  createdAt: string;
  read: boolean;
}

interface ChatMessageDTO {
  id: string;
  fromBlend: boolean;
  body: string;
  createdAt: string;
  file: MessageFileInfo | null;
}

const SUMMARY_POLL_MS = 20_000;
const OPEN_POLL_MS = 5_000;
const MAX_LENGTH = 1000;
const AR_TZ = "America/Argentina/Buenos_Aires";

function fmtWhen(iso: string): string {
  const d = new Date(iso);
  const today = new Date().toLocaleDateString("es-AR", { timeZone: AR_TZ });
  const day = d.toLocaleDateString("es-AR", { timeZone: AR_TZ });
  const time = d.toLocaleTimeString("es-AR", {
    timeZone: AR_TZ,
    hour: "2-digit",
    minute: "2-digit",
  });
  return day === today
    ? time
    : `${d.toLocaleDateString("es-AR", { timeZone: AR_TZ, day: "2-digit", month: "2-digit" })} ${time}`;
}

function BellIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
      aria-hidden="true"
    >
      <path d="M6 17v-6a6 6 0 1 1 12 0v6" />
      <path d="M4 17h16" />
      <path d="M10 20.5h4" />
    </svg>
  );
}

function AssistantIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="5.5" />
      <path d="M6.5 12a5.5 5.5 0 0 1 11 0" />
      <path d="M5 11.5v2.5M19 11.5v2.5" />
      <path d="M19 14v1a2.5 2.5 0 0 1-2.5 2.5H14" />
      <circle cx="10" cy="12.6" r="0.5" fill="currentColor" />
      <circle cx="14" cy="12.6" r="0.5" fill="currentColor" />
    </svg>
  );
}

function Badge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-bold leading-none text-white">
      {count > 9 ? "9+" : count}
    </span>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label={title}
        className="flex max-h-[85vh] w-full flex-col rounded-t-2xl bg-white shadow-xl sm:max-w-md sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
          <h2 className="text-base font-semibold text-neutral-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-md px-2 py-1 text-neutral-500 hover:bg-neutral-100"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export default function HeaderInbox() {
  const [summary, setSummary] = useState<Summary>({ announcements: 0, chat: 0 });
  const [open, setOpen] = useState<"announcements" | "chat" | null>(null);

  // Sin leer en la última consulta (null = todavía no hubo ninguna): suena
  // solo cuando el total SUBE, no al cargar la página ni al leer los avisos.
  const lastUnread = useRef<number | null>(null);

  const refreshSummary = useCallback(async () => {
    try {
      const next = await apiFetch<Summary>("/api/admin/inbox");
      const total = next.announcements + next.chat;
      if (lastUnread.current !== null && total > lastUnread.current && isSoundEnabled()) {
        playNotice();
      }
      lastUnread.current = total;
      setSummary(next);
    } catch {
      /* sin conexión: se reintenta en el próximo ciclo */
    }
  }, []);

  // Los navegadores no dejan sonar audio hasta el primer toque en la página.
  useEffect(() => {
    const unlock = () => unlockDoorbell();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  // Al leer los avisos el contador baja sin consultar el servidor: se baja
  // también la referencia, o el próximo aviso no se notaría como "más".
  const unreadNow = summary.announcements + summary.chat;
  useEffect(() => {
    if (lastUnread.current !== null) {
      lastUnread.current = Math.min(lastUnread.current, unreadNow);
    }
  }, [unreadNow]);

  // Contador en el título de la pestaña: "(2) Panel", visible aunque estén en otra.
  const unreadTotal = summary.announcements + summary.chat;
  useEffect(() => {
    const strip = (t: string) => t.replace(/^\(\d+\)\s/, "");
    const base = strip(document.title);
    document.title = unreadTotal > 0 ? `(${unreadTotal}) ${base}` : base;
    return () => {
      document.title = strip(document.title);
    };
  }, [unreadTotal]);

  useEffect(() => {
    refreshSummary();
    // Con la pestaña oculta se consulta 1 de cada 3 veces (cada ~60 s): alcanza
    // para sonar y mostrar el contador en el título sin cargar la base.
    let tick = 0;
    const id = setInterval(() => {
      tick += 1;
      if (document.visibilityState === "visible" || tick % 3 === 0) refreshSummary();
    }, SUMMARY_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshSummary();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshSummary]);

  const close = useCallback(() => {
    setOpen(null);
    refreshSummary();
  }, [refreshSummary]);

  // Estables (los paneles los usan como dependencia de sus efectos) y sin
  // cambiar el estado si el contador ya estaba en cero.
  const clearAnnouncements = useCallback(
    () => setSummary((s) => (s.announcements === 0 ? s : { ...s, announcements: 0 })),
    []
  );
  const clearChat = useCallback(
    () => setSummary((s) => (s.chat === 0 ? s : { ...s, chat: 0 })),
    []
  );

  const btn =
    "relative rounded-lg border border-neutral-300 p-1.5 text-neutral-600 hover:bg-neutral-100";

  return (
    <>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen("announcements")}
          aria-label="Avisos de Blend"
          title="Avisos de Blend"
          className={btn}
        >
          <BellIcon />
          <Badge count={summary.announcements} />
        </button>
        <button
          type="button"
          onClick={() => setOpen("chat")}
          aria-label="Asistente de Blend"
          title="Asistente de Blend"
          className={btn}
        >
          <AssistantIcon />
          <Badge count={summary.chat} />
        </button>
      </div>

      {open === "announcements" && (
        <Modal title="Avisos de Blend" onClose={close}>
          <AnnouncementsPanel onRead={clearAnnouncements} />
        </Modal>
      )}
      {open === "chat" && (
        <Modal title="Asistente de Blend" onClose={close}>
          <ChatPanel onRead={clearChat} />
        </Modal>
      )}
    </>
  );
}

function AnnouncementsPanel({ onRead }: { onRead: () => void }) {
  const [items, setItems] = useState<AnnouncementDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Los que ya estaban leídos al abrir; los que llegan después se ven como nuevos.
  const knownRead = useRef<Set<string> | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await apiFetch<AnnouncementDTO[]>("/api/admin/announcements");
        if (cancelled) return;
        if (knownRead.current === null) {
          knownRead.current = new Set(data.filter((a) => a.read).map((a) => a.id));
        }
        setItems(data);
        setError(null);
        if (data.some((a) => !a.read)) {
          // Abrir la campanita equivale a leerlos.
          apiFetch("/api/admin/announcements/read", { method: "POST" })
            .then(() => onRead())
            .catch(() => {});
        } else {
          onRead();
        }
      } catch (err) {
        if (!cancelled) setError((err as ApiError).message);
      }
    }
    load();
    const id = setInterval(load, OPEN_POLL_MS * 2);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [onRead]);

  return (
    <div className="overflow-y-auto px-4 py-3">
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      {items === null ? (
        <p className="py-6 text-center text-sm text-neutral-500">Cargando...</p>
      ) : items.length === 0 ? (
        <p className="py-6 text-center text-sm text-neutral-500">
          Todavía no hay avisos de Blend.
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((a) => {
            const isNew = !knownRead.current?.has(a.id);
            return (
              <li
                key={a.id}
                className={
                  "rounded-xl border px-3 py-2.5 " +
                  (isNew
                    ? "border-brand-300 bg-brand-50"
                    : "border-neutral-200 bg-white")
                }
              >
                <p className="whitespace-pre-wrap text-sm text-neutral-800">{a.body}</p>
                <p className="mt-1 text-xs text-neutral-400">
                  {isNew && (
                    <span className="mr-1 font-semibold text-brand-700">Nuevo ·</span>
                  )}
                  {fmtWhen(a.createdAt)}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ChatPanel({ onRead }: { onRead: () => void }) {
  const [messages, setMessages] = useState<ChatMessageDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastId = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await apiFetch<ChatMessageDTO[]>("/api/admin/support");
        if (cancelled) return;
        const newest = data[data.length - 1];
        // Si llegó algo nuevo de Blend con el chat abierto, queda como leído.
        if (newest?.fromBlend && newest.id !== lastId.current) {
          apiFetch("/api/admin/support/read", { method: "POST" })
            .then(() => onRead())
            .catch(() => {});
        } else if (lastId.current === null) {
          onRead();
        }
        lastId.current = newest?.id ?? "";
        setMessages(data);
        setError(null);
      } catch (err) {
        if (!cancelled) setError((err as ApiError).message);
      }
    }
    load();
    const id = setInterval(load, OPEN_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [onRead]);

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
        "/api/admin/support",
        messageRequestInit(body, file)
      );
      lastId.current = msg.id;
      setMessages((prev) => [...(prev ?? []), msg]);
      setText("");
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <div className="min-h-[200px] flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {messages === null ? (
          <p className="py-6 text-center text-sm text-neutral-500">Cargando...</p>
        ) : messages.length === 0 ? (
          <p className="py-6 text-center text-sm text-neutral-500">
            Escribinos acá si necesitás ayuda con Blend. Te respondemos en esta misma
            conversación.
          </p>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={"flex " + (m.fromBlend ? "justify-start" : "justify-end")}
            >
              <div
                className={
                  "max-w-[85%] rounded-2xl px-3 py-2 text-sm " +
                  (m.fromBlend
                    ? "rounded-bl-sm bg-neutral-100 text-neutral-800"
                    : "rounded-br-sm bg-brand-600 text-white")
                }
              >
                {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                {m.file && (
                  <MessageFileView
                    messageId={m.id}
                    file={m.file}
                    filesBase="/api/admin/support/files"
                    onDark={!m.fromBlend}
                  />
                )}
                <p
                  className={
                    "mt-0.5 text-[10px] " +
                    (m.fromBlend ? "text-neutral-400" : "text-white/70")
                  }
                >
                  {m.fromBlend ? "Blend · " : ""}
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
            placeholder="Escribí tu mensaje..."
            className="flex-1 resize-none rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={send}
            disabled={sending || (!text.trim() && !file)}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {sending ? "..." : "Enviar"}
          </button>
        </div>
      </div>
    </>
  );
}
