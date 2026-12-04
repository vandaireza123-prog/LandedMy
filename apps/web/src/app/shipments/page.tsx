"use client";
import { useCallback, useEffect, useState } from "react";
import { Shell, Card } from "@/components/ui";
import { SignInBox } from "@/components/SignInBox";
import { signOut, useUser } from "@/lib/supabase";
import { Thread } from "@/components/Thread";
import { JobPanel } from "@/components/JobPanel";
import { ReceiveStock } from "@/components/ReceiveStock";
import { threadsWithMessages, unreadCounts } from "@/lib/messages";
import { listSuppliers, setShipmentOwn, type Supplier } from "@/lib/backoffice";
import { STAGE_LABEL, acceptQuote, claimInvites, day, getShipment, listMyShipments, money, serviceLine, type Quote, type ShipmentDetail, type ShipmentRow } from "@/lib/quotes";

const STEPS = ["quoting", "quoted", "booked", "in_transit", "delivered"];

function StagePill({ stage }: { stage: string }) {
  const tone = stage === "quoted" ? "bg-amber-tint text-amber" : stage === "draft" ? "bg-line-2 text-muted" : "bg-teal-tint text-teal-dark";
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[12px] font-semibold ${tone}`}>{STAGE_LABEL[stage] ?? stage}</span>;
}

function QuoteCard({ q, partner, cheapest, canAccept, onAccept, unread, hasThread, active, onMessages }: { q: Quote; partner: string; cheapest: boolean; canAccept: boolean; onAccept: () => Promise<void>; unread: number; hasThread: boolean; active: boolean; onMessages: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const expired = q.status === "sent" && q.valid_until < new Date().toISOString().slice(0, 10);
  const msgBtn = (
    <button type="button" onClick={onMessages} className={`flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-[12px] px-3.5 text-[13px] font-semibold ${hasThread || unread ? "bg-teal-tint text-teal-dark" : "border border-line text-ink"}`}>
      {hasThread || unread ? "Messages" : "Ask a question"}
      {unread > 0 && <span className="rounded-full bg-[#B4690E] px-1.5 py-px text-[11px] font-bold text-surface">{unread}</span>}
    </button>
  );
  return (
    <Card className={q.status === "accepted" || active ? "border-teal" : ""}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-semibold">{partner}</div>
          <div className="mt-0.5 text-[12px] text-muted">
            {q.transit_days ? `About ${q.transit_days} days door to door · ` : ""}
            {q.status === "accepted" ? "Accepted" : expired ? `Expired ${day(q.valid_until)}` : `Valid until ${day(q.valid_until)}`}
          </div>
        </div>
        <div className="shrink-0 text-end">
          <div className="whitespace-nowrap font-display text-[26px] font-bold leading-none text-teal-dark">
            <span className="text-[13px] font-semibold text-muted">{q.currency} </span>
            {money(q.total)}
          </div>
          {cheapest && q.status === "sent" && <div className="mt-1 text-[11px] font-semibold text-teal">Lowest price</div>}
        </div>
      </div>
      <div className="mt-3 flex flex-col gap-1 border-t border-line-2 pt-3 text-[13px]">
        {q.lines_json.map((l, i) => (
          <div key={i} className="flex justify-between gap-3">
            <span className="text-muted">{l.label}</span>
            <span className="whitespace-nowrap">{money(Number(l.amount), 2)}</span>
          </div>
        ))}
      </div>
      {q.notes && <p className="mt-2.5 rounded-[10px] bg-ground px-3 py-2 text-[13px] leading-snug text-ink-2">{q.notes}</p>}
      {!(canAccept && q.status === "sent" && !expired) && <div className="mt-3">{msgBtn}</div>}
      {canAccept && q.status === "sent" && !expired && (
        <div className="mt-3">
          {!confirm ? (
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirm(true)} className="h-11 min-w-0 flex-1 rounded-[12px] bg-teal text-[14px] font-semibold text-surface hover:bg-teal-dark">
                Choose this quote
              </button>
              {msgBtn}
            </div>
          ) : (
            <div className="rounded-[12px] bg-amber-tint p-3">
              <p className="text-[13px] leading-snug text-ink">
                Book with <strong>{partner}</strong> for {q.currency} {money(q.total)}? The other quotes are closed and {partner} gets your name and phone number to arrange the shipment. This cannot be undone here.
              </p>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setConfirm(false)} className="h-10 rounded-[10px] border border-line bg-surface text-[13px] font-semibold">
                  Not yet
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setErr("");
                    try {
                      await onAccept();
                    } catch (e) {
                      setErr(e instanceof Error ? e.message : "Could not accept the quote.");
                    }
                    setBusy(false);
                  }}
                  className="h-10 rounded-[10px] bg-teal text-[13px] font-semibold text-surface disabled:opacity-40"
                >
                  {busy ? "Booking…" : "Yes, book it"}
                </button>
              </div>
              {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

const OWN_LABEL: Record<string, string> = { ordered: "Ordered", in_transit: "On the way", received: "Received" };

/** A saved calculation that was shipped outside Costavora can still be tracked: who it came from and where it is. */
function OwnShipment({ s, reload }: { s: ShipmentRow; reload: () => void }) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    listSuppliers().then(setSuppliers).catch(() => {});
  }, []);
  const set = (patch: { supplier_id?: string | null; own_status?: string | null }) => setShipmentOwn(s.id, patch).then(reload).catch((e) => setErr(e.message));
  return (
    <Card>
      <div className="text-sm font-semibold">Saved calculation</div>
      <p className="mt-1 text-[13px] leading-snug text-muted">Open it in the calculator and choose “Get real quotes” to send it to our logistics partners. If you arranged this shipment yourself, record it here so it counts in your history and payments.</p>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-2">
          Supplier
          <select className="h-10 rounded-lg border border-line bg-white px-2 text-[13px] font-normal" value={s.supplier_id ?? ""} onChange={(e) => set({ supplier_id: e.target.value || null })}>
            <option value="">{suppliers.length === 0 ? "Add suppliers on the Products page" : "Not set"}</option>
            {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-2">
          Where it is
          <select className="h-10 rounded-lg border border-line bg-white px-2 text-[13px] font-normal" value={s.own_status ?? ""} onChange={(e) => set({ own_status: e.target.value || null })}>
            <option value="">Only a calculation</option>
            <option value="ordered">Ordered from the supplier</option>
            <option value="in_transit">On the way</option>
            <option value="received">Received</option>
          </select>
        </label>
      </div>
      {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
      <div className="mt-3 flex gap-4 text-sm font-semibold text-teal">
        <a href="/calc/" className="no-underline">Open the calculator</a>
        <a href="/payments/" className="no-underline">Add a payment for it</a>
      </div>
    </Card>
  );
}

function Detail({ id }: { id: string }) {
  const [d, setD] = useState<ShipmentDetail | null | "missing">(null);
  const [err, setErr] = useState("");
  const [openReq, setOpenReq] = useState<string | null>(null);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [threads, setThreads] = useState<Set<string>>(new Set());
  const load = useCallback(() => {
    getShipment(id)
      .then((x) => {
        setD(x ?? "missing");
        const ids = (x?.requests ?? []).map((r) => r.id);
        unreadCounts(ids, "customer").then(setUnread).catch(() => {});
        threadsWithMessages(ids).then(setThreads).catch(() => {});
      })
      .catch((e) => setErr(e.message));
  }, [id]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000); // new quotes show up without a reload
    return () => clearInterval(t);
  }, [load]);

  if (err) return <p className="px-5 pt-6 text-sm text-red-700">{err}</p>;
  if (d === null) return <p className="px-5 pt-6 text-sm text-muted">Loading…</p>;
  if (d === "missing")
    return (
      <div className="px-5 pt-6">
        <p className="text-sm text-muted">This shipment is not in your account.</p>
        <a href="/shipments/" className="mt-2 inline-block text-sm font-semibold text-teal">All shipments</a>
      </div>
    );

  const s = d.shipment;
  const b = s.brief_json;
  const live = d.quotes.filter((q) => q.status === "sent" || q.status === "accepted");
  const accepted = live.find((q) => q.status === "accepted");
  const shown = accepted ? [accepted] : live;
  const cheapest = shown.length > 1 ? Math.min(...shown.filter((q) => q.currency === shown[0].currency).map((q) => q.total)) : -1;
  const sameCurrency = shown.every((q) => q.currency === shown[0]?.currency);
  const waiting = d.requests.filter((r) => r.status === "open").length;
  const declined = d.requests.filter((r) => r.status === "declined");
  const stepIx = STEPS.indexOf(s.stage);
  const quotedReqs = new Set(shown.map((q) => q.request_id));
  // A partner may ask something before pricing: those conversations need a way in too.
  const questions = d.requests.filter((r) => !quotedReqs.has(r.id) && threads.has(r.id) && r.status !== "lost");
  const openRequest = d.requests.find((r) => r.id === openReq);
  const openQuote = shown.find((q) => q.request_id === openReq);

  const quoteCards = shown.map((q) => (
            <QuoteCard
              key={q.id}
              q={q}
              partner={d.partners[q.partner_id] ?? "Partner"}
              cheapest={sameCurrency && q.total === cheapest}
              canAccept={!accepted}
              onAccept={async () => {
                await acceptQuote(q.id);
                load();
              }}
              unread={unread[q.request_id] ?? 0}
              hasThread={threads.has(q.request_id)}
              active={openReq === q.request_id}
              onMessages={() => setOpenReq(q.request_id)}
            />
          ));

  return (
    <div className="px-5 pb-10 pt-3 lg:pt-6">
      <a href="/shipments/" className="text-[13px] font-semibold text-teal no-underline">← All shipments</a>
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        <span className="text-xs font-semibold uppercase tracking-wider text-teal">{s.ref ?? "Saved calculation"}</span>
        <StagePill stage={s.stage} />
      </div>
      <h1 className="mt-1.5 font-display text-[30px] font-bold leading-[1.12] lg:text-[38px]">
        {accepted ? `${s.stage === "delivered" ? "Delivered by" : s.stage === "in_transit" ? "On the way with" : "Booked with"} ${d.partners[accepted.partner_id] ?? "your partner"}.` : shown.length > 0 ? `${shown.length} quote${shown.length === 1 ? "" : "s"} for ${b?.from.split(",")[0] ?? "your shipment"} to ${b?.to.split(" (")[0] ?? ""}.` : s.stage === "draft" ? (s.name ?? "Saved calculation") : "Waiting for your quotes."}
      </h1>
      {b && (
        <p className="mt-1.5 text-sm leading-snug text-muted">
          {b.from} → {b.to} · {b.count > 1 ? `${b.count} × ` : ""}{b.mode} · {b.incoterm}
          {b.weight_kg ? ` · ${money(b.weight_kg)} kg` : ""}
        </p>
      )}

      {stepIx >= 0 && (
        <div className="mt-4 grid grid-cols-5 gap-1.5" aria-label="Progress">
          {STEPS.map((k, i) => (
            <div key={k}>
              <div className={`h-1.5 rounded-full ${i <= stepIx ? "bg-teal" : "bg-line"}`} />
              <div className={`mt-1 text-[10px] leading-tight lg:text-[12px] ${i === stepIx ? "font-semibold text-ink" : "text-muted"}`}>{["Asked", "Quotes", "Booked", "On the way", "Delivered"][i]}</div>
            </div>
          ))}
        </div>
      )}

      <div className={`mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 ${openRequest ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" : "lg:grid-cols-[minmax(0,1fr)_340px]"}`}>
        <div className="flex flex-col gap-3">
          {s.stage === "draft" && <OwnShipment s={s} reload={load} />}
          {accepted && <JobPanel requestId={accepted.request_id} as="customer" partnerName={d.partners[accepted.partner_id] ?? "Your partner"} quote={{ currency: accepted.currency, total: accepted.total, lines: accepted.lines_json }} onChange={load} />}
          {shown.length === 0 && s.stage !== "draft" && (
            <Card>
              <div className="text-sm font-semibold">{d.requests.length === 0 ? "We are finding a partner for this route" : `Asked ${d.requests.length} partner${d.requests.length === 1 ? "" : "s"}`}</div>
              <p className="mt-1 text-[13px] leading-snug text-muted">
                {d.requests.length === 0
                  ? "Your request is with the Costavora team. We do not have a logistics partner on this route yet; we will email you as soon as a quote is in."
                  : "Quotes usually arrive within one working day. This page updates by itself, and each new quote also shows as an alert in your account."}
              </p>
            </Card>
          )}
          {!sameCurrency && shown.length > 1 && <p className="rounded-[10px] bg-amber-tint px-3 py-2 text-[12px] leading-snug text-amber">These quotes are in different currencies, so compare them at today’s exchange rate before choosing.</p>}
          {!accepted && quoteCards}
          {questions.map((r) => (
            <Card key={r.id} className={openReq === r.id ? "border-teal" : ""}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold">{d.partners[r.partner_id] ?? "A partner"}</div>
                  <div className="text-[12px] text-muted">Has a question before quoting</div>
                </div>
                <button type="button" onClick={() => setOpenReq(r.id)} className="flex h-10 shrink-0 items-center gap-1.5 rounded-[12px] bg-teal-tint px-3.5 text-[13px] font-semibold text-teal-dark">
                  Messages
                  {(unread[r.id] ?? 0) > 0 && <span className="rounded-full bg-[#B4690E] px-1.5 py-px text-[11px] font-bold text-surface">{unread[r.id]}</span>}
                </button>
              </div>
            </Card>
          ))}
          {!accepted && shown.length > 0 && waiting > 0 && <p className="px-1 text-[12px] text-muted">{waiting} more partner{waiting === 1 ? " has" : "s have"} not replied yet.</p>}
          {declined.map((r) => (
            <p key={r.id} className="px-1 text-[12px] text-muted">
              {d.partners[r.partner_id] ?? "A partner"} cannot quote this one{r.decline_reason ? `: ${r.decline_reason}` : "."}
            </p>
          ))}
        </div>

        <div className="flex flex-col gap-3">
          {((accepted && s.stage === "delivered") || (s.stage === "draft" && !!s.own_status)) && <ReceiveStock shipmentId={s.id} onDone={load} />}
          {accepted && quoteCards}
          {openRequest && (
            <div className="fixed inset-0 z-40 lg:static lg:z-auto lg:h-[600px]">
              <Thread
                requestId={openRequest.id}
                as="customer"
                title={d.partners[openRequest.partner_id] ?? "Partner"}
                subtitle={openQuote ? `About their quote of ${openQuote.currency} ${money(openQuote.total)}` : "Question before quoting"}
                otherName={d.partners[openRequest.partner_id] ?? "the partner"}
                booked={openRequest.status === "accepted"}
                closed={openRequest.status === "lost"}
                onClose={() => setOpenReq(null)}
                onActivity={load}
              />
            </div>
          )}
          {b && (
            <Card>
              <div className="text-sm font-semibold">What partners were sent</div>
              <div className="mt-2 flex flex-col gap-1.5 text-[13px]">
                {serviceLine(b) && <div className="mb-1 rounded-[10px] bg-teal-tint px-3 py-2 text-[12.5px] leading-snug text-teal-dark">You asked for: {serviceLine(b)}</div>}
                {b.goods.map((g, i) => (
                  <div key={i}>
                    <div className="font-medium">{g.name}</div>
                    <div className="text-[12px] text-muted">HS {g.hs} · {g.qty}</div>
                  </div>
                ))}
                <div className="mt-1 flex justify-between border-t border-line-2 pt-2">
                  <span className="text-muted">Goods value</span>
                  <span>{b.currency} {money(b.goods_value)}</span>
                </div>
                {b.estimate && (
                  <div className="flex justify-between">
                    <span className="text-muted">Our freight estimate</span>
                    <span>{b.currency} {money(b.estimate.low)}–{money(b.estimate.high)}</span>
                  </div>
                )}
              </div>
              <p className="mt-2 text-[11px] leading-snug text-muted">Partners never see your unit costs, selling price or margin.</p>
            </Card>
          )}
          {d.events.length > 0 && (
            <Card>
              <div className="text-sm font-semibold">History</div>
              <div className="mt-2 flex flex-col gap-2.5 text-[13px]">
                {d.events.map((e) => (
                  <div key={e.id} className="flex gap-2.5">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-teal" aria-hidden="true" />
                    <div>
                      <div className="leading-snug">{e.body}</div>
                      <div className="text-[11px] text-muted">{new Date(e.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function List() {
  const [rows, setRows] = useState<ShipmentRow[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    listMyShipments().then(setRows).catch((e) => setErr(e.message));
  }, []);
  return (
    <div className="px-5 pb-10 pt-3 lg:pt-6">
      <h1 className="font-display text-[30px] font-bold leading-[1.12] lg:text-[38px]">My shipments</h1>
      <p className="mt-1 text-sm text-muted">Quote requests, bookings and saved calculations.</p>
      {err && <p className="mt-4 text-sm text-red-700">{err}</p>}
      {rows === null && !err && <p className="mt-5 text-sm text-muted">Loading…</p>}
      {rows?.length === 0 && (
        <Card className="mt-5">
          <p className="text-sm leading-snug text-muted">Nothing here yet. Work out a shipment in the calculator, then choose “Get real quotes”.</p>
          <a href="/calc/" className="mt-3 flex h-11 items-center justify-center rounded-[12px] bg-teal text-[14px] font-semibold text-surface no-underline">Open the calculator</a>
        </Card>
      )}
      <div className="mt-5 flex flex-col gap-2.5">
        {rows?.map((s) => (
          <a key={s.id} href={`/shipments/?id=${s.id}`} className="block rounded-[18px] border border-line bg-surface p-4 text-ink no-underline hover:border-teal">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold uppercase tracking-wider text-teal">{s.ref ?? "Saved"}</div>
                <div className="mt-0.5 truncate text-[15px] font-semibold">{s.brief_json ? `${s.brief_json.from.split(",")[0]} → ${s.brief_json.to.split(" (")[0]}` : (s.name ?? "Untitled")}</div>
                <div className="mt-0.5 truncate text-[12px] text-muted">
                  {s.brief_json ? `${s.brief_json.count > 1 ? `${s.brief_json.count} × ` : ""}${s.brief_json.mode} · ` : ""}
                  {day(s.updated_at)}
                </div>
              </div>
              {s.stage === "draft" && s.own_status ? <span className="inline-flex shrink-0 items-center rounded-full bg-teal-tint px-2.5 py-1 text-[12px] font-semibold text-teal-dark">{OWN_LABEL[s.own_status]}</span> : <StagePill stage={s.stage} />}
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}

export default function Page() {
  const { user, ready } = useUser();
  const [id, setId] = useState<string | null>(null);
  const [partner, setPartner] = useState(false);
  const [hq, setHq] = useState(false);
  useEffect(() => {
    setId(new URLSearchParams(window.location.search).get("id"));
  }, []);
  useEffect(() => {
    if (user) claimInvites().then((r) => { setPartner(r.partners.length > 0); setHq(r.is_hq); }).catch(() => {});
  }, [user]);
  return (
    <Shell active="shipments" wide partner={partner} hq={hq} right={user ? <button type="button" onClick={() => signOut()} className="font-semibold text-teal">Sign out</button> : undefined}>
      {!ready ? (
        <p className="px-5 pt-6 text-sm text-muted">Loading…</p>
      ) : !user ? (
        <div className="px-5 pt-3 lg:max-w-[440px] lg:pt-6">
          <h1 className="font-display text-[30px] font-bold leading-[1.12]">Sign in to see your shipments</h1>
          <p className="mb-4 mt-1 text-sm text-muted">Your quotes, bookings and saved calculations are kept in your account.</p>
          <SignInBox path={typeof window !== "undefined" ? window.location.pathname + window.location.search : "/shipments/"} />
        </div>
      ) : id ? (
        <Detail id={id} />
      ) : (
        <List />
      )}
    </Shell>
  );
}
