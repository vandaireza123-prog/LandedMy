"use client";
import { DocGuide, hasGuide } from "./DocGuide";
import { useCallback, useEffect, useRef, useState } from "react";
import { Card, smallInputCls } from "./ui";
import { FILE_ACCEPT, fileSize, fileUrl, type Side } from "@/lib/messages";
import { MILESTONE_LABEL, addDocument, attachDocument, getJob, issueInvoice, markInvoicePaid, reviewDocument, saveBooking, setMilestone, type Invoice, type Job, type JobDocument, type Milestone } from "@/lib/jobs";
import { day, money, type QuoteLine } from "@/lib/quotes";

const today = () => new Date().toISOString().slice(0, 10);
const shortDay = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

async function openFile(path: string) {
  try {
    window.open(await fileUrl(path), "_blank", "noopener");
  } catch {
    /* the link could not be made */
  }
}

function useBusy(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    }
    setBusy(false);
  };
  return { busy, err, run };
}

const Label = ({ children }: { children: React.ReactNode }) => <span className="text-[12px] font-semibold text-ink-2">{children}</span>;

// ---------- booking ----------
function BookingCard({ job, as, requestId, partnerName, reload }: { job: Job; as: Side; requestId: string; partnerName: string; reload: () => void }) {
  const b = job.booking;
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState<Record<string, string>>({});
  const { busy, err, run } = useBusy(() => {
    setEdit(false);
    reload();
  });
  useEffect(() => {
    if (b) setF({ job_ref: b.job_ref ?? "", carrier: b.carrier ?? "", vessel: b.vessel ?? "", container_no: b.container_no ?? "", transport_doc_no: b.transport_doc_no ?? "", etd: b.etd ?? "", eta: b.eta ?? "", notes: b.notes ?? "" });
  }, [b]);
  if (!b) return null;
  const rows: [string, string | null][] = [
    ["Job number", b.job_ref],
    ["Carrier", b.carrier],
    ["Vessel or flight", b.vessel],
    ["Departs", b.etd && day(b.etd)],
    ["Arrives", b.eta && day(b.eta)],
    ["Container", b.container_no],
    ["Bill of lading / air waybill", b.transport_doc_no],
  ];
  const field = (k: string, label: string, type = "text", ph = "") => (
    <label className="flex flex-col gap-1">
      <Label>{label}</Label>
      <input className={smallInputCls} type={type} placeholder={ph} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  const editing = as === "partner" && (edit || !b.confirmed_at);
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm font-semibold">Booking</div>
        {as === "partner" && b.confirmed_at && !edit && (
          <button type="button" onClick={() => setEdit(true)} className="text-[13px] font-semibold text-teal">
            Change
          </button>
        )}
      </div>
      {editing ? (
        <div className="mt-3 flex flex-col gap-2.5">
          {!b.confirmed_at && <p className="rounded-[10px] bg-amber-tint px-3 py-2 text-[12px] leading-snug text-amber">Confirm the booking so the customer sees the dates. Fill in what you know now; the rest can follow.</p>}
          <div className="grid grid-cols-2 gap-2.5">
            {field("etd", "Departs", "date")}
            {field("eta", "Arrives", "date")}
            {field("carrier", "Carrier", "text", "e.g. MSC")}
            {field("vessel", "Vessel or flight", "text", "e.g. MSC Anna 12W")}
            {field("job_ref", "Your job number")}
            {field("container_no", "Container number")}
          </div>
          {field("transport_doc_no", "Bill of lading / air waybill number")}
          <label className="flex flex-col gap-1">
            <Label>Note for the customer (optional)</Label>
            <textarea className="min-h-[60px] rounded-lg border border-line bg-white px-2.5 py-2 text-sm outline-none focus:border-teal focus:ring-2 focus:ring-teal/20" maxLength={600} value={f.notes ?? ""} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </label>
          <div className="flex gap-2">
            {b.confirmed_at && (
              <button type="button" onClick={() => setEdit(false)} className="h-11 flex-1 rounded-[12px] border border-line text-[14px] font-semibold">
                Cancel
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => run(() => saveBooking(requestId, f))} className="h-11 flex-1 rounded-[12px] bg-teal text-[14px] font-semibold text-surface disabled:opacity-40">
              {busy ? "Saving…" : b.confirmed_at ? "Save changes" : "Confirm booking"}
            </button>
          </div>
          {err && <p className="text-xs text-red-700">{err}</p>}
        </div>
      ) : !b.confirmed_at ? (
        <p className="mt-2 text-[13px] leading-snug text-muted">{partnerName} is arranging space with the carrier. The sailing dates and booking details will appear here once they confirm.</p>
      ) : (
        <>
          <dl className="mt-2 flex flex-col gap-1.5 text-[13px]">
            {rows
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="shrink-0 text-muted">{k}</dt>
                  <dd className="text-end">{v}</dd>
                </div>
              ))}
          </dl>
          {b.notes && <p className="mt-2.5 rounded-[10px] bg-ground px-3 py-2 text-[13px] leading-snug text-ink-2">{b.notes}</p>}
        </>
      )}
    </Card>
  );
}

// ---------- documents ----------
function DocRow({ d, as, requestId, reload }: { d: JobDocument; as: Side; requestId: string; reload: () => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [guide, setGuide] = useState(false);
  const { busy, err, run } = useBusy(() => {
    setRejecting(false);
    reload();
  });
  const mine = d.needed_from === as;
  const done = d.status === "accepted";
  const canUpload = mine && !(as === "customer" && done);
  const state = done
    ? { text: "Done", cls: "text-teal" }
    : d.status === "uploaded"
      ? { text: as === "partner" ? "Check it" : "Being checked", cls: "text-amber" }
      : d.status === "rejected"
        ? { text: mine ? "Replace it" : "Sent back", cls: mine ? "text-[#B3402E]" : "text-muted" }
        : mine
          ? { text: "Needed from you", cls: "text-amber" }
          : { text: "Waiting", cls: "text-muted" };
  const needsMe = (mine && (d.status === "needed" || d.status === "rejected")) || (as === "partner" && d.status === "uploaded");
  return (
    <div className={`rounded-[14px] border bg-surface p-3.5 ${needsMe ? "border-[#B4690E]" : "border-line"}`}>
      <div className="flex items-start gap-3">
        <span className={`mt-1 h-3.5 w-3.5 shrink-0 rounded-full border-2 ${done ? "border-teal bg-teal" : needsMe ? "border-[#B4690E]" : "border-line"}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="text-[14px] font-semibold leading-snug">{d.title}</div>
            <span className={`shrink-0 text-[12px] font-semibold ${state.cls}`}>{state.text}</span>
          </div>
          <div className="mt-0.5 text-[12px] leading-snug text-muted">{d.status === "rejected" && d.review_note ? `Sent back: ${d.review_note}` : (d.hint ?? (d.needed_from === "customer" ? "Provided by the importer." : "Provided by the logistics partner."))}</div>
          {(d.file_path || canUpload || (as === "partner" && d.status === "uploaded")) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {d.file_path && (
                <button type="button" onClick={() => openFile(d.file_path!)} className="flex max-w-full items-center gap-2 rounded-[10px] border border-line px-2.5 py-1.5 text-[12px] hover:border-teal">
                  <span className="min-w-0 truncate">{d.file_name}</span>
                  <span className="shrink-0 text-muted">{fileSize(d.file_size)}</span>
                </button>
              )}
              {canUpload && (
                <>
                  <input ref={pick} type="file" accept={FILE_ACCEPT} className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) run(() => attachDocument(requestId, d.id, as, file)); }} />
                  <button type="button" disabled={busy} onClick={() => pick.current?.click()} className={`h-9 rounded-[10px] px-3.5 text-[13px] font-semibold disabled:opacity-40 ${d.file_path ? "border border-line text-ink" : "bg-teal text-surface"}`}>
                    {busy ? "Uploading…" : d.file_path ? "Replace" : "Upload"}
                  </button>
                </>
              )}
              {as === "partner" && d.needed_from === "customer" && d.status === "uploaded" && !rejecting && (
                <>
                  <button type="button" disabled={busy} onClick={() => run(() => reviewDocument(d.id, true, ""))} className="h-9 rounded-[10px] bg-teal px-3.5 text-[13px] font-semibold text-surface disabled:opacity-40">
                    Accept
                  </button>
                  <button type="button" onClick={() => setRejecting(true)} className="h-9 rounded-[10px] border border-line px-3.5 text-[13px] font-semibold">
                    Send back
                  </button>
                </>
              )}
            </div>
          )}
          {hasGuide(d.title) && (
            <button type="button" aria-expanded={guide} onClick={() => setGuide(!guide)} className="mt-2 block text-[13px] font-semibold text-teal">
              {guide ? "Hide the guide" : "What is this? See an example"}
            </button>
          )}
          {rejecting && (
            <div className="mt-2 flex flex-col gap-2">
              <input className={smallInputCls} placeholder="What needs fixing? The customer will see this." value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
              <div className="flex gap-2">
                <button type="button" onClick={() => setRejecting(false)} className="h-9 flex-1 rounded-[10px] border border-line text-[13px] font-semibold">Cancel</button>
                <button type="button" disabled={busy || note.trim().length < 3} onClick={() => run(() => reviewDocument(d.id, false, note))} className="h-9 flex-1 rounded-[10px] bg-ink text-[13px] font-semibold text-surface disabled:opacity-40">Send back</button>
              </div>
            </div>
          )}
          {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
        </div>
      </div>
      {guide && <DocGuide title={d.title} as={as} />}
    </div>
  );
}

function Documents({ job, as, requestId, reload }: { job: Job; as: Side; requestId: string; reload: () => void }) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [from, setFrom] = useState<Side>("customer");
  const { busy, err, run } = useBusy(() => {
    setAdding(false);
    setTitle("");
    reload();
  });
  const left = job.documents.filter((d) => d.status !== "accepted").length;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between px-1">
        <div className="text-sm font-semibold">Documents</div>
        <div className="text-[12px] text-muted">{left === 0 ? "All done" : `${left} to go`}</div>
      </div>
      <div className="flex flex-col gap-2">
        {job.documents.map((d) => (
          <DocRow key={d.id} d={d} as={as} requestId={requestId} reload={reload} />
        ))}
      </div>
      {as === "partner" &&
        (adding ? (
          <div className="mt-2 flex flex-col gap-2 rounded-[14px] border border-line bg-surface p-3.5">
            <input className={smallInputCls} placeholder="Document name, e.g. Import licence" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
            <div className="flex gap-2 text-[13px]">
              {(["customer", "partner"] as const).map((s) => (
                <button key={s} type="button" onClick={() => setFrom(s)} className={`h-9 flex-1 rounded-[10px] font-semibold ${from === s ? "bg-teal-dark text-ground" : "border border-line"}`}>
                  {s === "customer" ? "Customer provides it" : "We provide it"}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setAdding(false)} className="h-9 flex-1 rounded-[10px] border border-line text-[13px] font-semibold">Cancel</button>
              <button type="button" disabled={busy || title.trim().length < 3} onClick={() => run(() => addDocument(requestId, title, from))} className="h-9 flex-1 rounded-[10px] bg-teal text-[13px] font-semibold text-surface disabled:opacity-40">Add to checklist</button>
            </div>
            {err && <p className="text-xs text-red-700">{err}</p>}
          </div>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="mt-2 px-1 text-[13px] font-semibold text-teal">
            + Ask for another document
          </button>
        ))}
    </div>
  );
}

// ---------- tracking ----------
function MilestoneRow({ m, as, requestId, reload, isNext }: { m: Milestone; as: Side; requestId: string; reload: () => void; isNext: boolean }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(m.done_on ?? today());
  const [eta, setEta] = useState(m.expected_on ?? "");
  const [note, setNote] = useState(m.note ?? "");
  const { busy, err, run } = useBusy(() => {
    setOpen(false);
    reload();
  });
  const done = !!m.done_on;
  return (
    <div className="flex gap-3 border-b border-line-2 py-2.5 last:border-0">
      <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${done ? "bg-teal" : isNext ? "border-2 border-teal" : "border-2 border-line"}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <div className={`text-[14px] leading-snug ${done ? "font-semibold" : isNext ? "font-semibold text-teal" : "text-muted"}`}>{MILESTONE_LABEL[m.key]}</div>
          <div className="shrink-0 text-[12px] text-muted">{done ? shortDay(m.done_on!) : m.expected_on ? `about ${shortDay(m.expected_on)}` : ""}</div>
        </div>
        {m.note && <div className="text-[12px] leading-snug text-muted">{m.note}</div>}
        {as === "partner" && !open && (
          <button type="button" onClick={() => setOpen(true)} className="mt-1 text-[12px] font-semibold text-teal">
            {done ? "Change" : "Mark done or set expected date"}
          </button>
        )}
        {open && (
          <div className="mt-2 flex flex-col gap-2 rounded-[12px] bg-ground p-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <Label>Done on</Label>
                <input type="date" max={today()} className={smallInputCls} value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1">
                <Label>Or expected on</Label>
                <input type="date" className={smallInputCls} value={eta} onChange={(e) => setEta(e.target.value)} />
              </label>
            </div>
            <input className={smallInputCls} placeholder="Note for the customer (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setOpen(false)} className="h-9 flex-1 rounded-[10px] border border-line bg-surface text-[13px] font-semibold">Cancel</button>
              <button type="button" disabled={busy || (!done && !eta)} onClick={() => run(() => setMilestone(requestId, m.key, null, eta || null, note))} className="h-9 flex-1 rounded-[10px] border border-teal bg-surface text-[13px] font-semibold text-teal disabled:opacity-40">{done ? "Not done yet" : "Save expected"}</button>
              <button type="button" disabled={busy || !date} onClick={() => run(() => setMilestone(requestId, m.key, date, eta || null, note))} className="h-9 flex-1 rounded-[10px] bg-teal text-[13px] font-semibold text-surface disabled:opacity-40">Mark done</button>
            </div>
            {err && <p className="text-xs text-red-700">{err}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- invoice ----------
function InvoiceCard({ job, as, requestId, quote, reload }: { job: Job; as: Side; requestId: string; quote: { currency: string; total: number; lines: QuoteLine[] } | null; reload: () => void }) {
  const inv = job.invoice;
  const [edit, setEdit] = useState(false);
  const [lines, setLines] = useState<{ label: string; amount: string }[]>([]);
  const [number, setNumber] = useState("");
  const [currency, setCurrency] = useState("");
  const [due, setDue] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const { busy, err, run } = useBusy(() => {
    setEdit(false);
    reload();
  });
  const start = () => {
    const src = inv?.lines_json ?? quote?.lines ?? [];
    setLines(src.length ? src.map((l) => ({ label: l.label, amount: String(l.amount) })) : [{ label: "", amount: "" }]);
    setNumber(inv?.number ?? "");
    setCurrency(inv?.currency ?? quote?.currency ?? "USD");
    setDue(inv?.due_on ?? "");
    setFile(null);
    setEdit(true);
  };
  const clean = lines.filter((l) => l.label.trim() && Number(l.amount) > 0).map((l) => ({ label: l.label.trim(), amount: Math.round(Number(l.amount) * 100) / 100 }));
  const total = clean.reduce((a, l) => a + l.amount, 0);
  const diff = inv && quote && inv.currency === quote.currency ? inv.total - quote.total : null;

  if (edit)
    return (
      <Card>
        <div className="text-sm font-semibold">{inv ? "Correct the invoice" : "Final invoice"}</div>
        {!inv && quote && <p className="mt-1.5 text-[12px] leading-snug text-muted">Started from your quote. Change any line that came out differently and add extras such as storage, with a clear name.</p>}
        <div className="mt-3 flex flex-col gap-2">
          {lines.map((l, ix) => (
            <div key={ix} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <input className={`${smallInputCls} sm:min-w-0 sm:flex-1`} value={l.label} placeholder="What this covers" onChange={(e) => setLines(lines.map((x, j) => (j === ix ? { ...x, label: e.target.value } : x)))} />
              <input className={`${smallInputCls} min-w-0 flex-1 text-end sm:w-[110px] sm:flex-none`} inputMode="decimal" value={l.amount} placeholder="0" onChange={(e) => setLines(lines.map((x, j) => (j === ix ? { ...x, amount: e.target.value.replace(/[^0-9.]/g, "") } : x)))} />
              <button type="button" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== ix))} className="h-10 w-7 shrink-0 text-lg leading-none text-muted hover:text-ink">×</button>
            </div>
          ))}
          <button type="button" onClick={() => setLines([...lines, { label: "", amount: "" }])} className="self-start text-[13px] font-semibold text-teal">+ Add a line</button>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <label className="flex flex-col gap-1"><Label>Invoice no.</Label><input className={smallInputCls} value={number} maxLength={40} onChange={(e) => setNumber(e.target.value)} /></label>
          <label className="flex flex-col gap-1"><Label>Currency</Label><input className={smallInputCls} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))} /></label>
          <label className="flex flex-col gap-1"><Label>Due</Label><input type="date" className={smallInputCls} value={due} onChange={(e) => setDue(e.target.value)} /></label>
        </div>
        <input ref={pick} type="file" accept={FILE_ACCEPT} className="hidden" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
        <button type="button" onClick={() => pick.current?.click()} className="mt-2.5 text-[13px] font-semibold text-teal">
          {file ? `${file.name} · change` : inv?.file_name ? `${inv.file_name} attached · replace` : "+ Attach the invoice PDF"}
        </button>
        <div className="mt-3 flex items-baseline justify-between border-t border-line-2 pt-3">
          <span className="text-sm text-muted">Invoice total</span>
          <span className="font-display text-[24px] font-bold text-teal-dark"><span className="text-[13px] font-semibold text-muted">{currency} </span>{money(total, 2)}</span>
        </div>
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={() => setEdit(false)} className="h-11 flex-1 rounded-[12px] border border-line text-[14px] font-semibold">Cancel</button>
          <button type="button" disabled={busy || total <= 0 || !number.trim() || currency.length !== 3} onClick={() => run(() => issueInvoice(requestId, { number, currency, lines: clean, due_on: due || null, file }))} className="h-11 flex-1 rounded-[12px] bg-teal text-[14px] font-semibold text-surface disabled:opacity-40">
            {busy ? "Sending…" : inv ? "Send corrected invoice" : "Send invoice"}
          </button>
        </div>
        {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
      </Card>
    );

  if (!inv)
    return as === "partner" ? (
      <Card>
        <div className="text-sm font-semibold">Final invoice</div>
        <p className="mt-1 text-[13px] leading-snug text-muted">When the job is done, send the final invoice here. The customer sees it next to your quote.</p>
        <button type="button" onClick={start} className="mt-3 h-11 w-full rounded-[12px] border border-teal text-[14px] font-semibold text-teal">Prepare invoice</button>
      </Card>
    ) : null;

  return <InvoiceView inv={inv} as={as} quote={quote} diff={diff} onEdit={start} requestId={requestId} reload={reload} />;
}

function InvoiceView({ inv, as, quote, diff, onEdit, requestId, reload }: { inv: Invoice; as: Side; quote: { currency: string; total: number } | null; diff: number | null; onEdit: () => void; requestId: string; reload: () => void }) {
  const { busy, err, run } = useBusy(reload);
  const [confirm, setConfirm] = useState(false);
  return (
    <Card className={inv.status === "paid" ? "" : "border-teal"}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Invoice {inv.number}</div>
          <div className="text-[12px] text-muted">{inv.status === "paid" ? `Paid${inv.paid_on ? ` ${day(inv.paid_on)}` : ""}` : inv.due_on ? `Due ${day(inv.due_on)}` : `Issued ${day(inv.issued_at)}`}</div>
        </div>
        <div className="whitespace-nowrap font-display text-[24px] font-bold leading-none text-teal-dark"><span className="text-[13px] font-semibold text-muted">{inv.currency} </span>{money(inv.total, 2)}</div>
      </div>
      <div className="mt-3 flex flex-col gap-1 border-t border-line-2 pt-3 text-[13px]">
        {inv.lines_json.map((l, i) => (
          <div key={i} className="flex justify-between gap-3"><span className="text-muted">{l.label}</span><span className="whitespace-nowrap">{money(Number(l.amount), 2)}</span></div>
        ))}
      </div>
      {quote && diff !== null && (
        <p className={`mt-3 rounded-[10px] px-3 py-2 text-[12px] leading-snug ${Math.abs(diff) < 0.005 ? "bg-teal-tint text-teal-dark" : diff > 0 ? "bg-amber-tint text-amber" : "bg-teal-tint text-teal-dark"}`}>
          {Math.abs(diff) < 0.005 ? "Exactly as quoted." : `${inv.currency} ${money(Math.abs(diff), 2)} ${diff > 0 ? "above" : "below"} the quote of ${quote.currency} ${money(quote.total, 2)}.${diff > 0 && as === "customer" ? " Ask the partner in Messages if a line is not clear." : ""}`}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] font-semibold text-teal">
        {inv.file_path && <button type="button" onClick={() => openFile(inv.file_path!)}>Invoice PDF</button>}
        {as === "partner" && inv.status === "issued" && <button type="button" onClick={onEdit}>Correct it</button>}
      </div>
      {as === "partner" && inv.status === "issued" && (
        confirm ? (
          <div className="mt-3 rounded-[12px] bg-amber-tint p-3">
            <p className="text-[13px] leading-snug">Record this invoice as paid in full? It can no longer be changed afterwards.</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirm(false)} className="h-10 rounded-[10px] border border-line bg-surface text-[13px] font-semibold">Not yet</button>
              <button type="button" disabled={busy} onClick={() => run(() => markInvoicePaid(requestId))} className="h-10 rounded-[10px] bg-teal text-[13px] font-semibold text-surface disabled:opacity-40">Yes, paid</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirm(true)} className="mt-3 h-11 w-full rounded-[12px] bg-teal text-[14px] font-semibold text-surface">Mark as paid</button>
        )
      )}
      {as === "customer" && inv.status === "issued" && <p className="mt-3 text-[12px] leading-snug text-muted">Pay your logistics partner directly, as on their invoice. They mark it paid here once the money arrives. Costavora does not handle the payment.</p>}
      {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
    </Card>
  );
}

/**
 * Everything after a quote is accepted, for either side: booking, documents, tracking and the final invoice.
 * The customer reads and uploads their own documents; the partner fills in the rest.
 */
export function JobPanel({ requestId, as, partnerName, quote, onChange }: { requestId: string; as: Side; partnerName: string; quote: { currency: string; total: number; lines: QuoteLine[] } | null; onChange?: () => void }) {
  const [job, setJob] = useState<Job | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    getJob(requestId).then(setJob).catch((e) => setErr(e.message));
  }, [requestId]);
  const reload = useCallback(() => {
    load();
    onChange?.();
  }, [load, onChange]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);
  if (err) return <p className="text-sm text-red-700">{err}</p>;
  if (!job) return <p className="text-sm text-muted">Loading…</p>;
  if (!job.booking) return null;
  const nextIx = job.milestones.findIndex((m) => !m.done_on);
  return (
    <div className="flex flex-col gap-4">
      <BookingCard job={job} as={as} requestId={requestId} partnerName={partnerName} reload={reload} />
      <Documents job={job} as={as} requestId={requestId} reload={reload} />
      <Card>
        <div className="text-sm font-semibold">Tracking</div>
        <div className="mt-1">
          {job.milestones.map((m, i) => (
            <MilestoneRow key={m.key} m={m} as={as} requestId={requestId} reload={reload} isNext={i === nextIx} />
          ))}
        </div>
      </Card>
      <InvoiceCard job={job} as={as} requestId={requestId} quote={quote} reload={reload} />
    </div>
  );
}
