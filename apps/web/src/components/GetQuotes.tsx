"use client";
import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import type { ShipmentResult } from "@landedmy/engine";
import { snapshotOf, type AppState } from "@/lib/state";
import { getProfile, saveShipment } from "@/lib/supabase";
import { buildBrief, requestQuotes, SERVICES, type Service } from "@/lib/quotes";
import { syncProducts } from "@/lib/backoffice";
import { Card, smallInputCls } from "./ui";
import { SignInBox } from "./SignInBox";

/**
 * Turns the calculation into a real quote request: sign in (only here, never before), confirm who you are,
 * and the shipment goes to Costavora's logistics partners. Their prices come back on the shipment page.
 */
export function GetQuotes({ state, result, user, update }: { state: AppState; result: ShipmentResult; user: User | null; update: (p: Partial<AppState>) => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", company: "", phone: "" });
  const [want, setWant] = useState<{ service: Service; deliver_to: string; collect_from: string }>({ service: "door_to_door", deliver_to: "", collect_from: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<{ id: string; ref: string; partners: number } | null>(null);

  // Coming back from the sign-in email: carry on where the person left off.
  useEffect(() => {
    try {
      if (user && localStorage.getItem("cv:quote-intent") === "1") {
        localStorage.removeItem("cv:quote-intent");
        setOpen(true);
      }
    } catch {
      /* storage unavailable */
    }
  }, [user]);

  useEffect(() => {
    if (!user || !open) return;
    getProfile()
      .then((p) => p && setF((x) => ({ name: x.name || p.full_name || "", company: x.company || p.company_name || "", phone: x.phone || p.phone || "" })))
      .catch(() => {});
  }, [user, open]);

  const start = () => {
    setOpen(true);
    if (!user) {
      try {
        localStorage.setItem("cv:quote-intent", "1");
      } catch {
        /* ignore */
      }
    }
  };

  const send = async () => {
    setErr("");
    setBusy(true);
    try {
      const name = state.saved_name || `${state.origin_label.split(",")[0]} ${result.date}`;
      const id = await saveShipment({ id: state.saved_id, name, snapshot: snapshotOf(state) as unknown as Record<string, unknown>, result, landed_total: result.totals.landed, alert: true, rate_version: "2025-11-01-budget2026" });
      update({ saved_id: id, saved_name: name });
      syncProducts(state, result, id);
      const r = await requestQuotes(id, f, buildBrief(state, want));
      setDone({ id, ...r });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    }
    setBusy(false);
  };

  const phoneOk = f.phone.replace(/\D/g, "").length >= 7;
  const placeOk = want.service === "port_only" || want.deliver_to.trim().length >= 2;

  return (
    <Card className="border-teal/50">
      <div className="text-xs font-semibold uppercase tracking-wider text-teal">Next step</div>
      <div className="mt-1 font-display text-[22px] font-bold leading-tight">Get real quotes for this shipment</div>
      {done ? (
        <div className="mt-2">
          <p className="rounded-[10px] bg-teal-tint px-3 py-2.5 text-[13px] leading-snug text-teal-dark">
            <strong>{done.ref}</strong> {done.partners > 0 ? `was sent to ${done.partners} logistics partner${done.partners === 1 ? "" : "s"}. Their prices will appear on your shipment page.` : "is with the Costavora team. We do not have a partner on this route yet, so we will find one and email you."}
          </p>
          <a href={`/shipments/?id=${done.id}`} className="mt-2.5 flex h-11 items-center justify-center rounded-[12px] bg-teal text-[14px] font-semibold text-surface no-underline">
            Open {done.ref}
          </a>
        </div>
      ) : !open ? (
        <>
          <p className="mt-1 text-[13px] leading-snug text-muted">Everything above is an estimate. Send this shipment to our logistics partners and they reply with a firm price for freight, clearance and delivery. Free, and you choose whether to book.</p>
          <button type="button" onClick={start} className="mt-3 h-12 w-full rounded-[12px] bg-teal text-[15px] font-semibold text-surface hover:bg-teal-dark">
            Get real quotes
          </button>
        </>
      ) : !user ? (
        <div className="mt-2">
          <p className="mb-2.5 text-[13px] leading-snug text-muted">First, where should the quotes go? Your shipment stays as it is while you sign in.</p>
          <SignInBox path="/calc/" cta="Continue with email" />
        </div>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          <p className="text-[13px] leading-snug text-muted">
            Signed in as {user.email}. Partners see the route, how it ships, the goods, weight and goods value. They do not see your unit costs, selling price or margin, and they get your name and phone only if you accept their quote.
          </p>
          <div className="mt-1 text-[13px] font-semibold">What should the logistics partner handle?</div>
          <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="What should the logistics partner handle?">
            {SERVICES.map((o) => {
              const on = want.service === o.v;
              return (
                <button key={o.v} type="button" role="radio" aria-checked={on} onClick={() => setWant({ ...want, service: o.v })} className={`flex items-start gap-2.5 rounded-[12px] border px-3 py-2.5 text-start ${on ? "border-teal bg-teal-tint" : "border-line bg-surface"}`}>
                  <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${on ? "border-teal" : "border-line"}`}>{on && <span className="h-2 w-2 rounded-full bg-teal" />}</span>
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-semibold leading-tight">
                      {o.title}
                    </span>
                    {o.v === "door_to_door" && <span className="mt-1 inline-block whitespace-nowrap rounded-full bg-teal px-2 py-0.5 text-[10px] font-semibold text-surface">Most people choose this</span>}
                    <span className="mt-0.5 block text-[12px] leading-snug text-muted">{o.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {want.service !== "port_only" && <input className={smallInputCls} placeholder="Deliver to: town or postcode" autoComplete="address-level2" value={want.deliver_to} onChange={(e) => setWant({ ...want, deliver_to: e.target.value })} />}
          {want.service !== "port_to_door" && <input className={smallInputCls} placeholder="Collect from: your supplier's town (optional)" value={want.collect_from} onChange={(e) => setWant({ ...want, collect_from: e.target.value })} />}
          <p className="text-[11.5px] leading-snug text-muted">Import licences and permits for restricted goods (alcohol, for example) stay in your name, whichever option you choose.</p>
          <div className="mt-1 text-[13px] font-semibold">Who should they reply to?</div>
          <input className={smallInputCls} placeholder="Your name" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <input className={smallInputCls} placeholder="Company (optional)" autoComplete="organization" value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} />
          <input className={smallInputCls} type="tel" placeholder="Phone or WhatsApp, with country code" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          <button type="button" disabled={busy || f.name.trim().length < 2 || !phoneOk || !placeOk} onClick={send} className="h-12 rounded-[12px] bg-teal text-[15px] font-semibold text-surface disabled:opacity-40">
            {busy ? "Sending…" : "Send to partners"}
          </button>
          {err && <p className="text-xs text-red-700">{err}</p>}
        </div>
      )}
    </Card>
  );
}
