"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccountGate } from "@/components/AccountGate";
import { Card, smallInputCls } from "@/components/ui";
import { calculateWith, sumByCurrency, type MyProduct } from "@/lib/backoffice";
import { loadStock, parseSalesFile, recordOut, removeMove, type StockMove, type StockRow } from "@/lib/stock";
import { day, money } from "@/lib/quotes";

const today = () => new Date().toISOString().slice(0, 10);

function Inner() {
  const [data, setData] = useState<{ rows: StockRow[]; moves: StockMove[] } | null>(null);
  const [err, setErr] = useState("");
  const [mode, setMode] = useState<"none" | "out" | "file" | "log">("none");
  const [f, setF] = useState({ product: "", qty: "", date: today(), note: "" });
  const [preview, setPreview] = useState<ReturnType<typeof parseSalesFile> | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const load = useCallback(() => {
    loadStock().then(setData).catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      setMode("none");
      setPreview(null);
      setF({ product: "", qty: "", date: today(), note: "" });
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    }
    setBusy(false);
  };
  if (!data) return <p className="px-5 pt-6 text-sm text-muted">{err || "Loading…"}</p>;

  const tracked = data.rows.filter((r) => r.on_hand !== 0 || r.incoming > 0 || data.moves.some((m) => m.product_id === r.product.id));
  const out = tracked.filter((r) => r.on_hand <= 0);
  const worth = sumByCurrency(tracked.filter((r) => r.value > 0 && r.currency).map((r) => ({ amount: r.value, currency: r.currency as string })));
  const nameOf = (id: string) => data.rows.find((r) => r.product.id === id)?.product.name ?? "Product";

  return (
    <div className="px-5 pb-10 pt-3 lg:pt-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[30px] font-bold leading-[1.12] lg:text-[38px]">
            {tracked.length === 0 ? "Your stock will be counted here." : `${worth ? `Stock worth ${worth}.` : "No stock on hand."}${out.length > 0 ? ` ${out.length} product${out.length === 1 ? " has" : "s have"} run out.` : ""}`}
          </h1>
          <p className="mt-1 text-sm text-muted">Valued at what each unit really cost you to land, averaged across the shipments you received.</p>
        </div>
        {data.rows.length > 0 && (
          <div className="flex gap-2">
            <button type="button" onClick={() => setMode(mode === "file" ? "none" : "file")} className="h-[42px] rounded-[12px] border border-line bg-surface px-4 text-[13px] font-semibold">Upload sales file</button>
            <button type="button" onClick={() => setMode(mode === "out" ? "none" : "out")} className="h-[42px] rounded-[12px] bg-teal px-4 text-[13px] font-semibold text-surface">Record stock out</button>
          </div>
        )}
      </div>

      {mode === "out" && (
        <Card className="mt-4">
          <div className="text-sm font-semibold">Record stock out</div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[2fr_1fr_1fr_2fr_auto]">
            <select className={smallInputCls} value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} aria-label="Product">
              <option value="">Choose a product</option>
              {data.rows.map((r) => <option key={r.product.id} value={r.product.id}>{r.product.name} ({money(r.on_hand)} in stock)</option>)}
            </select>
            <input className={smallInputCls} inputMode="numeric" placeholder="Units out" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value.replace(/[^0-9.]/g, "") })} />
            <input className={smallInputCls} type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} aria-label="Date" />
            <input className={smallInputCls} placeholder="Note, e.g. sold in November (optional)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            <button type="button" disabled={busy || !f.product || !(Number(f.qty) > 0)} onClick={() => run(() => recordOut([{ product_id: f.product, qty: Number(f.qty), moved_on: f.date, note: f.note }]))} className="h-10 rounded-[10px] bg-teal px-5 text-[13px] font-semibold text-surface disabled:opacity-40">Save</button>
          </div>
        </Card>
      )}
      {mode === "file" && (
        <Card className="mt-4">
          <div className="text-sm font-semibold">Upload a sales file</div>
          <p className="mt-1 text-[13px] leading-snug text-muted">A CSV or text file with one line per product: product name, units sold, and optionally the date as 2026-12-31. Names must match your product names here.</p>
          <input ref={pick} type="file" accept=".csv,.txt,.tsv" className="hidden" onChange={async (e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) setPreview(parseSalesFile(await file.text(), data.rows.map((r) => r.product))); }} />
          <button type="button" onClick={() => pick.current?.click()} className="mt-3 h-10 rounded-[10px] border border-teal px-4 text-[13px] font-semibold text-teal">Choose file</button>
          {preview && (
            <div className="mt-3 rounded-[12px] bg-ground p-3 text-[13px]">
              <div className="font-semibold">{preview.matched.length} line{preview.matched.length === 1 ? "" : "s"} ready · {money(preview.matched.reduce((a, m) => a + m.qty, 0))} units out</div>
              {preview.matched.slice(0, 6).map((m, i) => <div key={i} className="text-muted">{m.name}: {money(m.qty)} on {day(m.moved_on)}</div>)}
              {preview.matched.length > 6 && <div className="text-muted">and {preview.matched.length - 6} more</div>}
              {preview.unmatched.length > 0 && <div className="mt-2 text-[#B3402E]">Not found in your products, skipped: {preview.unmatched.slice(0, 8).join(", ")}{preview.unmatched.length > 8 ? ` and ${preview.unmatched.length - 8} more` : ""}</div>}
              <button type="button" disabled={busy || preview.matched.length === 0} onClick={() => run(() => recordOut(preview.matched.map((m) => ({ product_id: m.product_id, qty: m.qty, moved_on: m.moved_on, note: "Sales file" }))))} className="mt-3 h-10 rounded-[10px] bg-teal px-5 text-[13px] font-semibold text-surface disabled:opacity-40">Record these</button>
            </div>
          )}
        </Card>
      )}
      {err && <p className="mt-3 text-sm text-red-700">{err}</p>}

      {tracked.length === 0 ? (
        <Card className="mt-5">
          <p className="text-sm leading-snug text-muted">Nothing in stock yet. When a shipment arrives, open it under My shipments and choose “Add to stock”. The quantities and the real cost per unit are counted from there.</p>
          <a href="/shipments/" className="mt-3 inline-flex h-11 items-center rounded-[12px] bg-teal px-5 text-[14px] font-semibold text-surface no-underline">Open my shipments</a>
        </Card>
      ) : (
        <div className="mt-5 rounded-[18px] border border-line bg-surface px-4 py-1 lg:px-5">
          <div className="hidden border-b border-line-2 py-3 text-[12px] text-muted lg:grid lg:grid-cols-[2.2fr_1fr_1fr_1fr_1fr_1.1fr_170px] lg:gap-3">
            <span>Product</span><span className="text-end">In stock</span><span className="text-end">On the way</span><span className="text-end">Real cost a unit</span><span className="text-end">Against estimate</span><span className="text-end">Stock value</span><span />
          </div>
          {tracked.map((r) => {
            const weeks = r.weekly_out && r.on_hand > 0 ? r.on_hand / r.weekly_out : null;
            const pct = r.product.real_vs_estimate_pct;
            return (
              <div key={r.product.id} className="grid grid-cols-2 items-center gap-x-3 gap-y-1 border-b border-line-2 py-3 text-[14px] last:border-0 lg:grid-cols-[2.2fr_1fr_1fr_1fr_1fr_1.1fr_170px]">
                <div className="col-span-2 min-w-0 lg:col-span-1"><div className="truncate font-semibold">{r.product.name}</div>{r.product.unit_label && <div className="text-[12px] text-muted">{r.product.unit_label}</div>}</div>
                <div className={`lg:text-end ${r.on_hand <= 0 ? "font-semibold text-[#B3402E]" : ""}`}><span className="text-[12px] text-muted lg:hidden">In stock </span>{money(r.on_hand)}</div>
                <div className="text-end text-muted lg:text-end"><span className="text-[12px] lg:hidden">On the way </span>{r.incoming > 0 ? money(r.incoming) : "none"}</div>
                <div className="font-semibold text-teal-dark lg:text-end">{r.avg_cost != null ? `${r.currency ?? ""} ${money(r.avg_cost, 2)}` : <span className="font-normal text-muted">–</span>}</div>
                <div className={`text-end lg:text-end ${pct != null && Math.abs(pct) >= 2 ? "text-amber" : "text-muted"}`}>{pct != null ? `${pct > 0 ? "+" : ""}${pct}%` : "–"}</div>
                <div className="lg:text-end">{r.value > 0 ? `${r.currency ?? ""} ${money(r.value)}` : <span className="text-muted">–</span>}</div>
                <div className="text-end text-[13px] lg:text-end">
                  {r.on_hand <= 0 ? (
                    r.incoming > 0 ? <span className="font-semibold text-[#B3402E]">Out{r.out_since ? ` since ${day(r.out_since)}` : ""}</span> : <button type="button" onClick={() => calculateWith([r.product as unknown as MyProduct])} className="font-semibold text-teal">Reorder · get quotes</button>
                  ) : weeks != null ? (
                    <span className={weeks < 4 ? "font-semibold text-amber" : "text-muted"}>{weeks < 1 ? "under a week left" : `${Math.round(weeks)} week${Math.round(weeks) === 1 ? "" : "s"} left`}</span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {data.moves.length > 0 && (
        <>
          <button type="button" onClick={() => setMode(mode === "log" ? "none" : "log")} className="mt-4 px-1 text-[13px] font-semibold text-teal">{mode === "log" ? "Hide" : "Show"} stock history ({data.moves.length})</button>
          {mode === "log" && (
            <div className="mt-2 rounded-[18px] border border-line bg-surface px-4 py-1 lg:px-5">
              {data.moves.slice(0, 200).map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-3 border-b border-line-2 py-2.5 text-[13px] last:border-0">
                  <div className="min-w-0"><span className="font-medium">{nameOf(m.product_id)}</span> <span className="text-muted">· {day(m.moved_on)}{m.note ? ` · ${m.note}` : ""}</span></div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className={m.qty > 0 ? "font-semibold text-teal-dark" : "font-semibold"}>{m.qty > 0 ? "+" : "−"}{money(Math.abs(m.qty))}</span>
                    {m.kind !== "received" && <button type="button" disabled={busy} onClick={() => run(() => removeMove(m.id))} className="text-[12px] font-semibold text-muted">Undo</button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <div className="mt-5 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card><div className="text-sm font-semibold">How stock goes in</div><p className="mt-1 text-[13px] leading-snug text-muted">When a shipment arrives, you confirm the quantities and the final total landed cost on its page. It is added here at that real cost.</p></Card>
        <Card><div className="text-sm font-semibold">How stock goes out</div><p className="mt-1 text-[13px] leading-snug text-muted">Costavora cannot see your sales. Record what left by hand, or upload a sales file from your shop or marketplace. “Weeks left” uses the last four weeks you recorded.</p></Card>
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <AccountGate active="stock" title="Sign in to see your stock" blurb="What you have in stock and what it cost you is kept in your account.">
      <Inner />
    </AccountGate>
  );
}
