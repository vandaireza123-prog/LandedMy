"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccountGate } from "@/components/AccountGate";
import { Card, smallInputCls } from "@/components/ui";
import { KIND_LABEL, addPayment, listPayments, listSuppliers, markPaid, markUnpaid, proofUrl, removePayment, sumByCurrency, type Payment, type Supplier } from "@/lib/backoffice";
import { day, listMyShipments, money, type ShipmentRow } from "@/lib/quotes";

const iso = (d: Date) => d.toISOString().slice(0, 10);

function Row({ p, shipment, reload }: { p: Payment; shipment: ShipmentRow | undefined; reload: () => void }) {
  const [mode, setMode] = useState<"idle" | "pay" | "remove">("idle");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const pick = useRef<HTMLInputElement>(null);
  const today = iso(new Date());
  const late = p.status === "pending" && p.due_on && p.due_on < today ? Math.round((Date.parse(today) - Date.parse(p.due_on)) / 864e5) : 0;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      setMode("idle");
      setFile(null);
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    }
    setBusy(false);
  };
  const paid = p.status === "paid";
  return (
    <div className={`border-b border-line-2 py-3 last:border-0 ${paid ? "text-muted" : ""}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-[14px] lg:grid-cols-[1.2fr_0.9fr_1.4fr_1.4fr_1fr_200px]">
        <div className={late ? "font-semibold text-[#B3402E]" : paid ? "" : "font-semibold"}>
          {paid ? `Paid${p.paid_on ? ` ${day(p.paid_on)}` : ""}` : p.due_on ? `${day(p.due_on)}${late ? ` · ${late} day${late === 1 ? "" : "s"} late` : ""}` : "No due date"}
        </div>
        <div className="hidden text-[13px] lg:block">{shipment ? <a className="font-semibold text-teal no-underline" href={`/shipments/?id=${shipment.id}`}>{shipment.ref ?? shipment.name ?? "Shipment"}</a> : <span className="text-muted">–</span>}</div>
        <div className="col-span-2 min-w-0 lg:col-span-1">
          <div className="truncate">{p.label}</div>
          <div className="text-[12px] text-muted">{KIND_LABEL[p.kind]}{shipment ? <span className="lg:hidden"> · {shipment.ref ?? shipment.name}</span> : null}</div>
        </div>
        <div className="hidden truncate text-[13px] lg:block">{p.payee ?? "–"}</div>
        <div className="row-start-1 col-start-2 whitespace-nowrap text-end font-semibold lg:row-auto lg:col-auto">{p.currency} {money(p.amount, p.amount % 1 ? 2 : 0)}</div>
        <div className="col-span-2 flex flex-wrap gap-3 text-[13px] font-semibold text-teal lg:col-span-1 lg:justify-end">
          {p.source === "invoice" ? (
            <span className="font-normal text-muted">{paid ? "Confirmed by your partner" : "From your partner’s invoice"}</span>
          ) : paid ? (
            <>
              {p.proof_path && <button type="button" onClick={async () => { try { window.open(await proofUrl(p.proof_path!), "_blank", "noopener"); } catch { /* ignore */ } }}>{p.proof_name ?? "Proof"}</button>}
              <button type="button" disabled={busy} onClick={() => run(() => markUnpaid(p.id))} className="text-muted">Undo</button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => setMode(mode === "pay" ? "idle" : "pay")}>Mark paid</button>
              <button type="button" onClick={() => setMode(mode === "remove" ? "idle" : "remove")} className="text-muted">Remove</button>
            </>
          )}
        </div>
      </div>
      {mode === "pay" && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-[12px] bg-ground p-3">
          <input ref={pick} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" className="hidden" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
          <button type="button" onClick={() => pick.current?.click()} className="h-9 max-w-full truncate rounded-[10px] border border-line bg-surface px-3 text-[13px] font-semibold text-ink">{file ? file.name : "Attach proof (optional)"}</button>
          <button type="button" disabled={busy} onClick={() => run(() => markPaid(p.id, file))} className="h-9 rounded-[10px] bg-teal px-4 text-[13px] font-semibold text-surface disabled:opacity-40">{busy ? "Saving…" : "Paid today"}</button>
        </div>
      )}
      {mode === "remove" && (
        <div className="mt-2 flex items-center gap-3 rounded-[12px] bg-amber-tint p-3 text-[13px]">
          <span className="flex-1">Remove this payment from your records? This cannot be undone.</span>
          <button type="button" onClick={() => setMode("idle")} className="font-semibold">Keep</button>
          <button type="button" disabled={busy} onClick={() => run(() => removePayment(p.id))} className="font-semibold text-[#B3402E]">Remove</button>
        </div>
      )}
      {err && <p className="mt-1 text-xs text-red-700">{err}</p>}
    </div>
  );
}

function Inner() {
  const [rows, setRows] = useState<Payment[] | null>(null);
  const [ships, setShips] = useState<ShipmentRow[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [adding, setAdding] = useState(false);
  const [showPaid, setShowPaid] = useState(false);
  const [f, setF] = useState({ kind: "factory" as Payment["kind"], label: "", payee: "", supplier: "", shipment: "", amount: "", currency: "USD", due: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    Promise.all([listPayments(), listMyShipments(), listSuppliers()])
      .then(([p, s, sup]) => {
        setRows(p);
        setShips(s);
        setSuppliers(sup);
      })
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  if (!rows) return <p className="px-5 pt-6 text-sm text-muted">{err || "Loading…"}</p>;

  const today = iso(new Date());
  const week = iso(new Date(Date.now() + 7 * 864e5));
  const year = today.slice(0, 4);
  const pending = rows.filter((p) => p.status === "pending");
  const overdue = pending.filter((p) => p.due_on && p.due_on < today);
  const thisWeek = pending.filter((p) => p.due_on && p.due_on >= today && p.due_on <= week);
  const later = pending.filter((p) => !p.due_on || p.due_on > week);
  const paid = rows.filter((p) => p.status === "paid");
  const paidYear = paid.filter((p) => (p.paid_on ?? "").startsWith(year));
  const tiles: [string, Payment[], string][] = [
    ["Overdue", overdue, "border-[#B3402E]"],
    ["Due this week", thisWeek, "border-[#B4690E]"],
    ["Due later", later, "border-teal"],
    [`Paid in ${year}`, paidYear, "border-teal-soft"],
  ];
  const supplier = suppliers.find((s) => s.id === f.supplier);
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      await addPayment({ shipment_id: f.shipment || null, supplier_id: f.supplier || null, kind: f.kind, label: f.label.trim(), payee: (supplier?.name ?? f.payee.trim()) || null, amount: Number(f.amount), currency: f.currency, due_on: f.due || null });
      setF({ ...f, label: "", amount: "", due: "" });
      setAdding(false);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    }
    setBusy(false);
  };
  const list = showPaid ? [...paid].sort((a, b) => (b.paid_on ?? "").localeCompare(a.paid_on ?? "")) : [...overdue, ...thisWeek, ...later];

  return (
    <div className="px-5 pb-10 pt-3 lg:pt-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[30px] font-bold leading-[1.12] lg:text-[38px]">
            {pending.length === 0 ? (rows.length === 0 ? "Track every payment on every shipment." : "Nothing left to pay.") : `You owe ${sumByCurrency(pending)}.`}
            {overdue.length > 0 ? ` ${sumByCurrency(overdue)} is overdue.` : thisWeek.length > 0 ? ` ${sumByCurrency(thisWeek)} is due this week.` : ""}
          </h1>
          <p className="mt-1 text-sm text-muted">Factory, shipping and customs payments in one list. A record only: you pay each party directly, and each currency is added up on its own.</p>
        </div>
        <button type="button" onClick={() => setAdding(!adding)} className="h-[42px] rounded-[12px] bg-teal px-4 text-[13px] font-semibold text-surface">Add a payment</button>
      </div>

      {adding && (
        <Card className="mt-4">
          <div className="text-sm font-semibold">Add a payment</div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <select className={smallInputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Payment["kind"] })} aria-label="What it is for">
              {(Object.keys(KIND_LABEL) as Payment["kind"][]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
            <input className={smallInputCls} placeholder="What it is, e.g. 30% deposit" value={f.label} maxLength={120} onChange={(e) => setF({ ...f, label: e.target.value })} />
            {suppliers.length > 0 && f.kind === "factory" ? (
              <select className={smallInputCls} value={f.supplier} onChange={(e) => { const s = suppliers.find((x) => x.id === e.target.value); setF({ ...f, supplier: e.target.value, currency: s?.currency ?? f.currency }); }} aria-label="Supplier">
                <option value="">Pay to: choose supplier</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            ) : (
              <input className={smallInputCls} placeholder="Pay to" value={f.payee} onChange={(e) => setF({ ...f, payee: e.target.value })} />
            )}
            <select className={smallInputCls} value={f.shipment} onChange={(e) => setF({ ...f, shipment: e.target.value })} aria-label="Shipment">
              <option value="">No shipment</option>
              {ships.map((s) => <option key={s.id} value={s.id}>{s.ref ? `${s.ref} · ` : ""}{s.name ?? "Shipment"}</option>)}
            </select>
            <input className={smallInputCls} inputMode="decimal" placeholder="Amount" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^0-9.]/g, "") })} />
            <input className={smallInputCls} maxLength={3} placeholder="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase().replace(/[^A-Z]/g, "") })} />
            <label className="flex items-center gap-2 text-[13px] text-muted">Due <input type="date" className={smallInputCls} value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></label>
            <button type="button" disabled={busy || f.label.trim().length < 1 || !(Number(f.amount) > 0) || f.currency.length !== 3} onClick={save} className="h-10 rounded-[10px] bg-teal text-[13px] font-semibold text-surface disabled:opacity-40">{busy ? "Saving…" : "Save payment"}</button>
          </div>
          {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
        </Card>
      )}

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(([label, list, border]) => (
          <div key={label} className={`border-t-[3px] pt-2 ${border}`}>
            <div className="text-[12px] text-muted">{label}</div>
            <div className={`font-display text-[20px] font-bold leading-tight lg:text-[22px] ${label === "Overdue" && list.length ? "text-[#B3402E]" : ""}`}>{list.length ? sumByCurrency(list) : "–"}</div>
            <div className="text-[11px] text-muted">{list.length} payment{list.length === 1 ? "" : "s"}</div>
          </div>
        ))}
      </div>

      <div className="mt-5 flex gap-2">
        {([[false, `To pay ${pending.length}`], [true, `Paid ${paid.length}`]] as const).map(([v, label]) => (
          <button key={label} type="button" onClick={() => setShowPaid(v)} className={`h-[34px] rounded-full px-3.5 text-[13px] font-semibold ${showPaid === v ? "bg-teal-dark text-ground" : "border border-line bg-surface text-ink"}`}>{label}</button>
        ))}
      </div>
      <div className="mt-3 rounded-[18px] border border-line bg-surface px-4 py-1 lg:px-5">
        <div className="hidden border-b border-line-2 py-3 text-[12px] text-muted lg:grid lg:grid-cols-[1.2fr_0.9fr_1.4fr_1.4fr_1fr_200px] lg:gap-3">
          <span>{showPaid ? "Paid" : "Due"}</span><span>Shipment</span><span>For</span><span>Pay to</span><span className="text-end">Amount</span><span />
        </div>
        {list.length === 0 && <p className="py-4 text-sm text-muted">{showPaid ? "No payments recorded as paid yet." : rows.length === 0 ? "Add your first payment, for example a factory deposit. Your logistics partner’s invoices appear here by themselves." : "Nothing waiting to be paid."}</p>}
        {list.map((p) => <Row key={p.id} p={p} shipment={ships.find((s) => s.id === p.shipment_id)} reload={load} />)}
      </div>
      <p className="mt-3 px-1 text-[12px] leading-snug text-muted">Invoices from your logistics partner are added automatically and are marked paid by the partner. Factory, customs and other payments you add yourself.</p>
    </div>
  );
}

export default function Page() {
  return (
    <AccountGate active="payments" title="Sign in to see your payments" blurb="What you owe and what you have paid on every shipment is kept in your account.">
      <Inner />
    </AccountGate>
  );
}
