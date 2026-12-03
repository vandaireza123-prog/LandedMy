"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { FILE_ACCEPT, fileSize, fileUrl, listThread, markRead, postMessage, type Message, type Side } from "@/lib/messages";

function FileChip({ m }: { m: Message }) {
  const [busy, setBusy] = useState(false);
  const ext = (m.attachment_name?.split(".").pop() ?? "file").slice(0, 4).toUpperCase();
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          window.open(await fileUrl(m.attachment_path!), "_blank", "noopener");
        } catch {
          /* the link could not be made; nothing to open */
        }
        setBusy(false);
      }}
      className="flex max-w-full items-center gap-2 rounded-[12px] border border-line bg-surface px-3 py-2 text-start hover:border-teal"
    >
      <span className="text-[11px] font-bold text-[#B3402E]">{ext}</span>
      <span className="min-w-0 truncate text-[13px] text-ink">{m.attachment_name}</span>
      <span className="shrink-0 text-[12px] text-muted">{busy ? "Opening…" : fileSize(m.attachment_size)}</span>
    </button>
  );
}

const clock = (iso: string) => {
  const d = new Date(iso);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString("en-GB", today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/**
 * One conversation between the customer and one partner about one quote request.
 * `as` is the side the viewer is writing from; `booked` lifts the contact-details filter note.
 */
export function Thread({ requestId, as, title, subtitle, otherName, booked, closed, onClose, onRevise, onActivity }: { requestId: string; as: Side; title: string; subtitle?: string; otherName: string; booked: boolean; closed?: boolean; onClose?: () => void; onRevise?: () => void; onActivity?: () => void }) {
  const [msgs, setMsgs] = useState<Message[] | null>(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [maskedNote, setMaskedNote] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const count = useRef(0);

  const load = useCallback(async () => {
    try {
      const m = await listThread(requestId);
      setMsgs(m);
      if (m.length !== count.current) {
        count.current = m.length;
        markRead(requestId, as).then(() => onActivity?.());
        setTimeout(() => end.current?.scrollIntoView({ block: "nearest" }), 50);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load the conversation.");
    }
  }, [requestId, as, onActivity]);

  useEffect(() => {
    count.current = -1;
    setMsgs(null);
    setMaskedNote(false);
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  const send = async () => {
    if (busy || (!text.trim() && !file)) return;
    setBusy(true);
    setErr("");
    try {
      const r = await postMessage(requestId, as, text, file);
      setMaskedNote(r.masked);
      setText("");
      setFile(null);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not send. Please try again.");
    }
    setBusy(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-surface lg:rounded-[18px] lg:border lg:border-line">
      <div className={`flex items-center justify-between gap-3 border-b border-line-2 px-5 pb-3.5 ${onClose ? "pt-12 lg:pt-4" : "pt-4"}`}>
        <div className="min-w-0">
          {onClose && (
            <button type="button" onClick={onClose} className="mb-1 text-[13px] font-semibold text-teal lg:hidden">
              ← Back
            </button>
          )}
          <div className="truncate text-[15px] font-semibold">{title}</div>
          {subtitle && <div className="truncate text-[12px] text-muted">{subtitle}</div>}
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close conversation" className="hidden text-muted hover:text-ink lg:block">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        )}
      </div>

      <div className="flex min-h-[220px] flex-1 flex-col gap-3.5 overflow-y-auto px-5 py-4" aria-live="polite">
        {msgs === null && !err && <p className="text-sm text-muted">Loading…</p>}
        {msgs?.length === 0 && (
          <p className="text-sm leading-snug text-muted">
            No messages yet. {as === "customer" ? `Ask ${otherName} anything about their quote: what is included, timing, documents.` : "Ask the customer anything you need to price or plan this shipment."}
          </p>
        )}
        {msgs?.map((m) => {
          const mine = m.sender_role === as;
          const who = mine ? "You" : m.sender_role === "hq" ? "Costavora" : otherName;
          if (m.kind === "quote")
            return (
              <div key={m.id} className={`flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>
                <div className="flex max-w-full items-center gap-4 rounded-[12px] bg-teal-tint px-3.5 py-2.5">
                  <span className="text-[13px] font-semibold text-teal-dark">{m.body}</span>
                  {as === "customer" && <span className="shrink-0 text-[12px] text-teal">Shown on the quote card</span>}
                </div>
                <span className="text-[11px] text-muted">{who} · {clock(m.created_at)}</span>
              </div>
            );
          return (
            <div key={m.id} className={`flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>
              {m.body && (
                <div className={`max-w-[85%] whitespace-pre-wrap break-words px-3.5 py-2.5 text-[14px] leading-[1.45] lg:max-w-[440px] ${mine ? "rounded-[16px_16px_4px_16px] bg-teal-dark text-surface" : "rounded-[16px_16px_16px_4px] bg-ground text-ink"}`}>{m.body}</div>
              )}
              {m.attachment_path && <FileChip m={m} />}
              <span className="text-[11px] text-muted">{who} · {clock(m.created_at)}</span>
              {m.masked && mine && <span className="max-w-[85%] text-end text-[11px] leading-snug text-[#B4690E]">A contact detail was removed. Contact details are exchanged when the customer books.</span>}
            </div>
          );
        })}
        {!booked && !closed && msgs !== null && (
          <p className="rounded-[10px] bg-amber-tint px-3 py-2 text-[12px] leading-snug text-amber">
            Phone numbers, email addresses and chat links are hidden in messages until {as === "customer" ? "you book" : "the customer books"}. After that, both sides see each other’s contact details. Costavora can read this conversation.
          </p>
        )}
        <div ref={end} />
      </div>

      {closed ? (
        <p className="border-t border-line-2 px-5 py-4 text-[13px] text-muted">This conversation is closed.</p>
      ) : (
        <div className="border-t border-line-2 px-5 pb-6 pt-3 lg:pb-3.5">
          {(file || onRevise) && (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {onRevise && (
                <button type="button" onClick={onRevise} className="h-9 rounded-full bg-teal-tint px-3 text-[12px] font-semibold text-teal-dark">
                  Send a revised quote
                </button>
              )}
              {file && (
                <span className="flex max-w-full items-center gap-2 rounded-full border border-line bg-ground px-3 py-1.5 text-[12px]">
                  <span className="min-w-0 truncate">{file.name}</span>
                  <span className="shrink-0 text-muted">{fileSize(file.size)}</span>
                  <button type="button" aria-label="Remove file" onClick={() => setFile(null)} className="shrink-0 text-muted hover:text-ink">×</button>
                </span>
              )}
            </div>
          )}
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <input ref={pick} type="file" accept={FILE_ACCEPT} className="hidden" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
            <button type="button" onClick={() => pick.current?.click()} aria-label="Attach a file" title="Attach a file" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-line text-ink-2 hover:border-teal">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12.5l-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8L13.5 4.4a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9" /></svg>
            </button>
            <textarea
              rows={1}
              value={text}
              maxLength={4000}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="Write a message…"
              aria-label="Message"
              className="max-h-32 min-h-11 flex-1 resize-none rounded-[12px] border border-line bg-white px-3.5 py-2.5 text-[14px] text-ink outline-none focus:border-teal focus:ring-2 focus:ring-teal/20"
            />
            <button type="submit" disabled={busy || (!text.trim() && !file)} className="h-11 shrink-0 rounded-[12px] bg-teal px-4 text-[14px] font-semibold text-surface disabled:opacity-40">
              {busy ? "…" : "Send"}
            </button>
          </form>
          {maskedNote && <p className="mt-2 text-[11px] leading-snug text-[#B4690E]">A contact detail in your message was hidden. It will be shared automatically once the booking is made.</p>}
          {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
        </div>
      )}
    </div>
  );
}
