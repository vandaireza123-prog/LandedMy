"use client";
import { useCallback, useEffect, useState } from "react";
import { AccountGate } from "@/components/AccountGate";
import { Card, smallInputCls } from "@/components/ui";
import { addProduct, addSupplier, calculateWith, listProducts, listSuppliers, removeProduct, removeSupplier, setProductSupplier, type MyProduct, type Supplier } from "@/lib/backoffice";
import { money } from "@/lib/quotes";

function Inner() {
  const [products, setProducts] = useState<MyProduct[] | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [filter, setFilter] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<"product" | "supplier" | null>(null);
  const [pf, setPf] = useState({ name: "", hs: "", supplier: "", price: "", currency: "USD" });
  const [sf, setSf] = useState({ name: "", country: "", currency: "", contact_name: "", contact_email: "", contact_phone: "" });
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(() => {
    Promise.all([listProducts(), listSuppliers()])
      .then(([p, s]) => {
        setProducts(p);
        setSuppliers(s);
      })
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      after?.();
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    }
    setBusy(false);
  };

  if (!products) return <p className="px-5 pt-6 text-sm text-muted">{err || "Loading…"}</p>;
  const supplierName = (id: string | null) => suppliers.find((s) => s.id === id)?.name ?? null;
  const shown = products.filter((p) => filter === null || (filter === "none" ? !p.supplier_id : p.supplier_id === filter));
  const usedSuppliers = suppliers.filter((s) => products.some((p) => p.supplier_id === s.id));
  const unassigned = products.filter((p) => !p.supplier_id).length;
  const pickedRows = products.filter((p) => picked.has(p.id) && p.spec_json);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="px-5 pb-10 pt-3 lg:pt-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[30px] font-bold leading-[1.12] lg:text-[38px]">
            {products.length === 0 ? "Your products will be listed here." : `You import ${products.length} product${products.length === 1 ? "" : "s"}${usedSuppliers.length > 0 ? ` from ${usedSuppliers.length} supplier${usedSuppliers.length === 1 ? "" : "s"}` : ""}.`}
          </h1>
          <p className="mt-1 text-sm text-muted">Saved once, reused in every calculation and quote request. Products are added by themselves when you save a calculation.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setAdding(adding === "supplier" ? null : "supplier")} className="h-[42px] rounded-[12px] border border-line bg-surface px-4 text-[13px] font-semibold">Add a supplier</button>
          <button type="button" onClick={() => setAdding(adding === "product" ? null : "product")} className="h-[42px] rounded-[12px] bg-teal px-4 text-[13px] font-semibold text-surface">Add a product</button>
        </div>
      </div>

      {adding === "product" && (
        <Card className="mt-4">
          <div className="text-sm font-semibold">Add a product</div>
          <p className="mt-1 text-[12px] leading-snug text-muted">A quick entry for your records. To get duty and landed cost for it, press Calculate on its row afterwards.</p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[2fr_1fr_1.4fr_1fr_90px]">
            <input className={smallInputCls} placeholder="Product name" value={pf.name} onChange={(e) => setPf({ ...pf, name: e.target.value })} />
            <input className={smallInputCls} placeholder="HS code (optional)" value={pf.hs} onChange={(e) => setPf({ ...pf, hs: e.target.value })} />
            <select className={smallInputCls} value={pf.supplier} onChange={(e) => setPf({ ...pf, supplier: e.target.value })} aria-label="Supplier">
              <option value="">No supplier yet</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <input className={smallInputCls} inputMode="decimal" placeholder="Buy price a unit" value={pf.price} onChange={(e) => setPf({ ...pf, price: e.target.value.replace(/[^0-9.]/g, "") })} />
            <input className={smallInputCls} maxLength={3} placeholder="USD" value={pf.currency} onChange={(e) => setPf({ ...pf, currency: e.target.value.toUpperCase().replace(/[^A-Z]/g, "") })} aria-label="Currency" />
          </div>
          <button type="button" disabled={busy || pf.name.trim().length < 2} onClick={() => run(() => addProduct({ name: pf.name, hs_code: pf.hs, supplier_id: pf.supplier || null, buy_price: pf.price ? Number(pf.price) : null, buy_currency: pf.price && pf.currency.length === 3 ? pf.currency : null }), () => { setPf({ name: "", hs: "", supplier: "", price: "", currency: pf.currency }); setAdding(null); })} className="mt-3 h-10 rounded-[10px] bg-teal px-5 text-[13px] font-semibold text-surface disabled:opacity-40">Save product</button>
        </Card>
      )}
      {adding === "supplier" && (
        <Card className="mt-4">
          <div className="text-sm font-semibold">Add a supplier</div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input className={smallInputCls} placeholder="Supplier or factory name" value={sf.name} onChange={(e) => setSf({ ...sf, name: e.target.value })} />
            <input className={smallInputCls} placeholder="Country" value={sf.country} onChange={(e) => setSf({ ...sf, country: e.target.value })} />
            <input className={smallInputCls} maxLength={3} placeholder="Currency they invoice in, e.g. EUR" value={sf.currency} onChange={(e) => setSf({ ...sf, currency: e.target.value.toUpperCase().replace(/[^A-Z]/g, "") })} />
            <input className={smallInputCls} placeholder="Contact person" value={sf.contact_name} onChange={(e) => setSf({ ...sf, contact_name: e.target.value })} />
            <input className={smallInputCls} type="email" placeholder="Email" value={sf.contact_email} onChange={(e) => setSf({ ...sf, contact_email: e.target.value })} />
            <input className={smallInputCls} type="tel" placeholder="Phone" value={sf.contact_phone} onChange={(e) => setSf({ ...sf, contact_phone: e.target.value })} />
          </div>
          <button type="button" disabled={busy || sf.name.trim().length < 2 || (sf.currency.length > 0 && sf.currency.length !== 3)} onClick={() => run(() => addSupplier(sf), () => { setSf({ name: "", country: "", currency: "", contact_name: "", contact_email: "", contact_phone: "" }); setAdding(null); })} className="mt-3 h-10 rounded-[10px] bg-teal px-5 text-[13px] font-semibold text-surface disabled:opacity-40">Save supplier</button>
        </Card>
      )}
      {err && <p className="mt-3 text-sm text-red-700">{err}</p>}

      {products.length > 0 && (
        <div className="mt-5 flex gap-2 overflow-x-auto">
          {([[null, `All ${products.length}`] as const, ...usedSuppliers.map((s) => [s.id, `${s.name} ${products.filter((p) => p.supplier_id === s.id).length}`] as const), ...(unassigned > 0 && usedSuppliers.length > 0 ? [["none", `No supplier ${unassigned}`] as const] : [])]).map(([id, label]) => (
            <button key={id ?? "all"} type="button" onClick={() => setFilter(id)} className={`h-[34px] shrink-0 rounded-full px-3.5 text-[13px] font-semibold ${filter === id ? "bg-teal-dark text-ground" : "border border-line bg-surface text-ink"}`}>{label}</button>
          ))}
        </div>
      )}

      {products.length === 0 ? (
        <Card className="mt-5">
          <p className="text-sm leading-snug text-muted">Nothing saved yet. Work out a shipment in the calculator and save it: every product in it lands here with its HS code, buy price and landed cost.</p>
          <a href="/calc/" className="mt-3 inline-flex h-11 items-center rounded-[12px] bg-teal px-5 text-[14px] font-semibold text-surface no-underline">Open the calculator</a>
        </Card>
      ) : (
        <div className="mt-3 rounded-[18px] border border-line bg-surface px-4 py-1 lg:px-5">
          <div className="hidden border-b border-line-2 py-3 text-[12px] text-muted lg:grid lg:grid-cols-[28px_2.2fr_1.5fr_1fr_1fr_1fr_170px] lg:gap-3">
            <span /><span>Product</span><span>Supplier</span><span>HS code</span><span className="text-end">Buy price</span><span className="text-end">Landed cost a unit</span><span />
          </div>
          {shown.map((p) => (
            <div key={p.id} className="grid grid-cols-[28px_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 border-b border-line-2 py-3 text-[14px] last:border-0 lg:grid-cols-[28px_2.2fr_1.5fr_1fr_1fr_1fr_170px]">
              <input type="checkbox" className="h-4 w-4 accent-[#2F6F62]" disabled={!p.spec_json} checked={picked.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Select ${p.name}`} />
              <div className="min-w-0">
                <div className="truncate font-semibold">{p.name}</div>
                {p.unit_label && <div className="text-[12px] text-muted">{p.unit_label}</div>}
              </div>
              <div className="col-start-2 lg:col-start-auto">
                <select className="h-9 w-full max-w-[220px] rounded-lg border border-line bg-white px-2 text-[13px]" value={p.supplier_id ?? ""} onChange={(e) => run(() => setProductSupplier(p.id, e.target.value || null))} aria-label={`Supplier for ${p.name}`}>
                  <option value="">{suppliers.length === 0 ? "Add a supplier first" : "No supplier"}</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div className={`col-start-2 text-[13px] lg:col-start-auto ${p.hs_check ? "text-amber" : ""}`}>{p.hs_code ? `${p.hs_code}${p.hs_check ? " · confirm" : ""}` : <span className="text-muted">no code yet</span>}</div>
              <div className="col-start-2 text-[13px] lg:col-start-auto lg:text-end">{p.buy_price != null ? `${p.buy_currency ?? ""} ${money(p.buy_price, 2)}` : <span className="text-muted">–</span>}</div>
              <div className="col-start-2 text-[13px] lg:col-start-auto lg:text-end">
                {p.landed_cost != null ? <span className="font-semibold text-teal-dark">{p.landed_currency} {money(p.landed_cost, 2)}</span> : <span className="text-muted">not calculated yet</span>}
              </div>
              <div className="col-start-2 flex gap-3 text-[13px] font-semibold text-teal lg:col-start-auto lg:justify-end">
                {confirmDel === p.id ? (
                  <>
                    <button type="button" onClick={() => setConfirmDel(null)} className="text-muted">Keep</button>
                    <button type="button" disabled={busy} onClick={() => run(() => removeProduct(p.id), () => setConfirmDel(null))} className="text-[#B3402E]">Remove for good</button>
                  </>
                ) : (
                  <>
                    <button type="button" onClick={() => calculateWith([p])}>{p.landed_cost != null ? "Calculate again" : "Calculate"}</button>
                    <button type="button" onClick={() => setConfirmDel(p.id)} className="text-muted">Remove</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {pickedRows.length > 0 && (
        <div className="sticky bottom-4 mt-4 flex items-center justify-between gap-3 rounded-[14px] bg-teal-dark px-4 py-3 text-ground">
          <span className="text-[14px]">{pickedRows.length} selected</span>
          <button type="button" onClick={() => calculateWith(pickedRows)} className="h-10 rounded-[10px] bg-surface px-4 text-[13px] font-semibold text-teal-dark">Start a shipment with these</button>
        </div>
      )}

      {suppliers.length > 0 && (
        <>
          <div className="mt-8 px-1 text-sm font-semibold">Suppliers</div>
          <div className="mt-2 grid grid-cols-1 gap-2.5 lg:grid-cols-3">
            {suppliers.map((s) => {
              const n = products.filter((p) => p.supplier_id === s.id).length;
              return (
                <Card key={s.id}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-semibold">{s.name}</div>
                      <div className="text-[12px] text-muted">{[s.country, s.currency && `invoices in ${s.currency}`, `${n} product${n === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</div>
                    </div>
                    {confirmDel === s.id ? (
                      <button type="button" disabled={busy} onClick={() => run(() => removeSupplier(s.id), () => setConfirmDel(null))} className="shrink-0 text-[12px] font-semibold text-[#B3402E]">Remove for good</button>
                    ) : (
                      <button type="button" onClick={() => setConfirmDel(s.id)} className="shrink-0 text-[12px] font-semibold text-muted">Remove</button>
                    )}
                  </div>
                  {(s.contact_name || s.contact_email || s.contact_phone) && <div className="mt-2 text-[13px] leading-snug text-ink-2">{[s.contact_name, s.contact_email, s.contact_phone].filter(Boolean).join(" · ")}</div>}
                </Card>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <AccountGate active="products" title="Sign in to see your products" blurb="Your product list, suppliers and costs are kept in your account.">
      <Inner />
    </AccountGate>
  );
}
