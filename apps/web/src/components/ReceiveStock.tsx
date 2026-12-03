"use client";
import { useEffect, useState } from "react";
import { Card, smallInputCls } from "./ui";
import { getReceivable, receiveShipment, type Receivable } from "@/lib/stock";
import { money } from "@/lib/quotes";

/**
 * Confirms what a shipment delivered and adds it to stock at the real cost. The importer checks the quantities
 * and the final total landed cost; each unit's cost moves by the same share as the total did.
 */
export function ReceiveStock({ shipmentId, onDone }: { shipmentId: string; onDone: () => void }) {
  const [r, setR] = useState<Receivable | null | "none">(null);
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<string[]>([]);
  const [total, setTotal] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    getReceivable(shipmentId)
      .then((x) => {
        setR(x ?? "none");
        if (x) {
          setQty(x.lines.map((l) => String(l.units)));
          setTotal(String(Math.round(x.estimate_total)));
        }
      })
      .catch(() => setR("none"));
  }, [shipmentId]);
  if (r === null || r === "none") return null;
  if (r.received_at)
    return (
      <Card>
        <div className="text-sm font-semibold">In your stock</div>
        <p className="mt-1 text-[13px] leading-snug text-muted">This shipment was added to stock on {new Date(r.received_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}.</p>
        <a href="/stock/" className="mt-2 inline-block text-sm font-semibold text-teal no-underline">Open stock</a>
      </Card>
    );
  const factor = r.estimate_total > 0 && Number(total) > 0 ? Number(total) / r.estimate_total : 1;
  const diffPct = (factor - 1) * 100;
  const send = async () => {
    setBusy(true);
    setErr("");
    try {
      await receiveShipment(shipmentId, r.lines.map((l, i) => ({ name: l.name, qty: Number(qty[i]) || 0, unit_cost: l.estimate * factor, estimate: l.estimate })), r.currency, Number(total));
      setR({ ...r, received_at: new Date().toISOString() });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    }
    setBusy(false);
  };
  if (!open)
    return (
      <Card>
        <div className="text-sm font-semibold">Has it arrived?</div>
        <p className="mt-1 text-[13px] leading-snug text-muted">Confirm what you received and it goes into your stock at its real landed cost.</p>
        <button type="button" onClick={() => setOpen(true)} className="mt-3 h-11 w-full rounded-[12px] border border-teal text-[14px] font-semibold text-teal">Add to stock</button>
      </Card>
    );
  return (
    <Card className="border-teal">
      <div className="text-sm font-semibold">Add to stock</div>
      <div className="mt-3 flex flex-col gap-2">
        {r.lines.map((l, i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-medium">{l.name}</div>
              <div className="text-[12px] text-muted">{r.currency} {money(l.estimate * factor, 2)} a unit{Math.abs(diffPct) >= 0.05 ? ` (estimate ${money(l.estimate, 2)})` : ""}</div>
            </div>
            <input className={`${smallInputCls} w-[110px] text-end`} inputMode="numeric" aria-label={`Units of ${l.name} received`} value={qty[i] ?? ""} onChange={(e) => setQty(qty.map((q, j) => (j === i ? e.target.value.replace(/[^0-9.]/g, "") : q)))} />
          </div>
        ))}
      </div>
      <label className="mt-3 flex flex-col gap-1 border-t border-line-2 pt-3 text-[12px] font-semibold text-ink-2">
        Final total landed cost, {r.currency}
        <input className={smallInputCls} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value.replace(/[^0-9.]/g, ""))} />
      </label>
      <p className="mt-1.5 text-[12px] leading-snug text-muted">
        We estimated {r.currency} {money(r.estimate_total)}. Add up what you actually paid (goods, freight, duty, tax, local charges) and change the figure if it differs.
        {Math.abs(diffPct) >= 0.05 ? ` That is ${diffPct > 0 ? "+" : ""}${diffPct.toFixed(1)}% against the estimate, applied to every unit.` : ""}
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => setOpen(false)} className="h-11 flex-1 rounded-[12px] border border-line text-[14px] font-semibold">Cancel</button>
        <button type="button" disabled={busy || !(Number(total) > 0) || !qty.some((q) => Number(q) > 0)} onClick={send} className="h-11 flex-1 rounded-[12px] bg-teal text-[14px] font-semibold text-surface disabled:opacity-40">{busy ? "Saving…" : "Confirm received"}</button>
      </div>
      <p className="mt-2 text-[11px] leading-snug text-muted">This can be done once per shipment. Correct a quantity afterwards with a stock adjustment.</p>
      {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
    </Card>
  );
}
