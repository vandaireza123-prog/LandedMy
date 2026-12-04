"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Shell, Card, smallInputCls } from "@/components/ui";
import { SignInBox } from "@/components/SignInBox";
import { signOut, useUser } from "@/lib/supabase";
import { Thread } from "@/components/Thread";
import { JobPanel } from "@/components/JobPanel";
import { unreadCounts } from "@/lib/messages";
import { partnerInvoices, type PartnerInvoice } from "@/lib/jobs";
import { sumByCurrency } from "@/lib/backoffice";
import { claimInvites, day, declineRequest, money, partnerInbox, sendQuote, serviceLine, type InboxItem, type QuoteLine, type Roles } from "@/lib/quotes";

const TABS = [
  { key: "todo", label: "To quote", match: (i: InboxItem) => i.status === "open" },
  { key: "sent", label: "Quoted", match: (i: InboxItem) => i.status === "quoted" },
  { key: "won", label: "Won", match: (i: InboxItem) => i.status === "accepted" },
  { key: "closed", label: "Closed", match: (i: InboxItem) => i.status === "lost" || i.status === "declined" },
] as const;

const plus = (days: number) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

/** A first draft of the quote from Costavora's own freight estimate, so the partner corrects numbers instead of typing them. */
function draftLines(i: InboxItem): { label: string; amount: string }[] {
  if (i.quote) return i.quote.lines.map((l) => ({ label: l.label, amount: String(l.amount) }));
  const b = i.brief;
  const mid = b?.estimate?.mid ? String(b.estimate.mid) : "";
  const exw = b?.incoterm === "EXW";
  const delivery = { label: b?.deliver_to ? `Delivery to ${b.deliver_to}` : "Delivery to door", amount: "" };
  const arrival = [{ label: "Destination port and handling charges", amount: "" }, { label: "Customs clearance", amount: "" }, delivery];
  // The lines follow what the customer asked the partner to handle; the freight line always comes first so the estimate lands on it.
  if (b?.service === "port_to_door") return arrival;
  if (b?.service === "port_only") return [{ label: "Freight", amount: mid }, ...(exw ? [{ label: "Pickup and export clearance", amount: "" }] : [])];
  if (b?.service) return [{ label: "Freight", amount: mid }, ...(exw ? [{ label: "Pickup and export clearance", amount: "" }] : []), ...arrival];
  return [{ label: exw ? "Pickup, export clearance and freight" : "Freight", amount: mid }, ...arrival];
}

function QuoteForm({ item, onDone }: { item: InboxItem; onDone: () => void }) {
  const [lines, setLines] = useState(() => draftLines(item));
  const [currency, setCurrency] = useState(item.quote?.currency ?? item.brief?.currency ?? "USD");
  const [transit, setTransit] = useState(item.quote?.transit_days ? String(item.quote.transit_days) : "");
  const [valid, setValid] = useState(item.quote && item.quote.valid_until >= plus(0) ? item.quote.valid_until : plus(14));
  const [notes, setNotes] = useState(item.quote?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");

  const clean: QuoteLine[] = lines.filter((l) => l.label.trim() && Number(l.amount) > 0).map((l) => ({ label: l.label.trim(), amount: Math.round(Number(l.amount) * 100) / 100 }));
  const total = clean.reduce((a, l) => a + l.amount, 0);
  const prefilled = !item.quote && !!item.brief?.estimate && lines[0]?.amount === String(item.brief.estimate.mid);
  const set = (ix: number, patch: Partial<{ label: string; amount: string }>) => setLines(lines.map((l, j) => (j === ix ? { ...l, ...patch } : l)));

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    }
    setBusy(false);
  };

  return (
    <Card>
      <div className="text-sm font-semibold">{item.quote ? "Change your quote" : "Your quote"}</div>
      {prefilled && <p className="mt-1.5 rounded-[10px] bg-amber-tint px-3 py-2 text-[12px] leading-snug text-amber">The first line is Costavora’s estimate for this route, not your price. Replace it with your own figure before sending.</p>}
      <div className="mt-3 flex flex-col gap-2">
        {lines.map((l, ix) => (
          <div key={ix} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
            <input className={`${smallInputCls} sm:min-w-0 sm:flex-1`} value={l.label} placeholder="What this covers" aria-label={`Line ${ix + 1} description`} onChange={(e) => set(ix, { label: e.target.value })} />
            <input className={`${smallInputCls} min-w-0 flex-1 text-end sm:w-[110px] sm:flex-none`} inputMode="decimal" value={l.amount} placeholder="0" aria-label={`Line ${ix + 1} amount`} onChange={(e) => set(ix, { amount: e.target.value.replace(/[^0-9.]/g, "") })} />
            <button type="button" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== ix))} className="h-10 w-7 shrink-0 text-lg leading-none text-muted hover:text-ink">
              ×
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setLines([...lines, { label: "", amount: "" }])} className="self-start text-[13px] font-semibold text-teal">
          + Add a line
        </button>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-2">
          Currency
          <input className={smallInputCls} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-2">
          Transit days
          <input className={smallInputCls} inputMode="numeric" value={transit} placeholder="e.g. 32" onChange={(e) => setTransit(e.target.value.replace(/\D/g, ""))} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-semibold text-ink-2">
          Valid until
          <input className={smallInputCls} type="date" min={plus(0)} max={plus(120)} value={valid} onChange={(e) => setValid(e.target.value)} />
        </label>
      </div>
      <textarea className="mt-2 min-h-[72px] w-full rounded-lg border border-line bg-white px-2.5 py-2 text-sm outline-none focus:border-teal focus:ring-2 focus:ring-teal/20" placeholder="What is included and excluded, routing, free days… (optional)" value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
      <div className="mt-3 flex items-baseline justify-between border-t border-line-2 pt-3">
        <span className="text-sm text-muted">Total the customer sees</span>
        <span className="font-display text-[26px] font-bold text-teal-dark">
          <span className="text-[13px] font-semibold text-muted">{currency} </span>
          {money(total, 2)}
        </span>
      </div>
      <button
        type="button"
        disabled={busy || total <= 0 || currency.length !== 3 || !valid}
        onClick={() => run(() => sendQuote(item.request_id, { currency, lines: clean, transit_days: transit ? Number(transit) : null, valid_until: valid, notes }))}
        className="mt-3 h-12 w-full rounded-[12px] bg-teal text-[15px] font-semibold text-surface hover:bg-teal-dark disabled:opacity-40"
      >
        {busy ? "Sending…" : item.quote ? "Send the new quote" : "Send quote"}
      </button>
      {item.quote && <p className="mt-1.5 text-[11px] text-muted">Sending replaces the quote from {day(item.quote.created_at)}.</p>}
      {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
      {!declining ? (
        <button type="button" onClick={() => setDeclining(true)} className="mt-3 text-[13px] font-semibold text-muted underline">
          We cannot quote this one
        </button>
      ) : (
        <div className="mt-3 flex flex-col gap-2 rounded-[12px] bg-ground p-3">
          <input className={smallInputCls} placeholder="Reason the customer will see (e.g. we do not cover this route)" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setDeclining(false)} className="h-10 rounded-[10px] border border-line bg-surface text-[13px] font-semibold">
              Back
            </button>
            <button type="button" disabled={busy} onClick={() => run(() => declineRequest(item.request_id, reason))} className="h-10 rounded-[10px] bg-ink text-[13px] font-semibold text-surface disabled:opacity-40">
              Decline request
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}

function Brief({ item }: { item: InboxItem }) {
  const b = item.brief;
  if (!b) return null;
  const want = serviceLine(b);
  const rows: [string, string][] = [
    ["Route", `${b.from} → ${b.to}`],
    ["Supplier's price covers", b.incoterm === "EXW" ? "Goods at the factory (EXW)" : b.incoterm === "FOB" ? "Loaded on the ship (FOB)" : b.incoterm === "CIF" ? "Delivered to the port (CIF)" : b.incoterm],
    ["How it ships", `${b.count > 1 ? `${b.count} × ` : ""}${b.mode}`],
    ...(b.weight_kg ? ([["Gross weight", `${money(b.weight_kg)} kg`]] as [string, string][]) : []),
    ...(b.pallets ? ([["Pallets", `about ${b.pallets}`]] as [string, string][]) : []),
    ...(b.cbm ? ([["Volume", `${b.cbm} m³`]] as [string, string][]) : []),
    ["Goods value", `${b.currency} ${money(b.goods_value)}`],
  ];
  return (
    <Card>
      {want && (
        <div className="mb-3 rounded-[10px] border border-amber/40 bg-amber-tint px-3 py-2.5 text-[13px] leading-snug">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-amber">The customer wants</div>
          <div className="mt-0.5 font-semibold">{want}</div>
        </div>
      )}
      <div className="text-sm font-semibold">Shipment</div>
      <dl className="mt-2 flex flex-col gap-1.5 text-[13px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4">
            <dt className="shrink-0 text-muted">{k}</dt>
            <dd className="text-end">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 border-t border-line-2 pt-3 text-sm font-semibold">Goods</div>
      <div className="mt-1.5 flex flex-col gap-1.5 text-[13px]">
        {b.goods.map((g, i) => (
          <div key={i}>
            <div className="font-medium">{g.name}</div>
            <div className="text-[12px] text-muted">HS {g.hs} · {g.qty}</div>
          </div>
        ))}
      </div>
      {b.estimate && (
        <p className="mt-3 rounded-[10px] bg-ground px-3 py-2 text-[12px] leading-snug text-muted">
          The customer has seen Costavora’s freight estimate of {b.currency} {money(b.estimate.low)}–{money(b.estimate.high)}{b.estimate.tier === "rough" ? " (rough)" : ""} for this route.
        </p>
      )}
    </Card>
  );
}

function Detail({ item, back, reload }: { item: InboxItem; back: () => void; reload: () => void }) {
  const open = item.status === "open" || item.status === "quoted" || item.status === "declined";
  const form = useRef<HTMLDivElement>(null);
  return (
    <div className="px-5 pb-10 pt-3 lg:pt-6">
      <button type="button" onClick={back} className="text-[13px] font-semibold text-teal">← All requests</button>
      <div className="mt-3 text-xs font-semibold uppercase tracking-wider text-teal">{item.ref} · asked {day(item.requested_at)}</div>
      <h1 className="mt-1.5 font-display text-[30px] font-bold leading-[1.12] lg:text-[36px]">
        {item.brief ? `${item.brief.from.split(",")[0]} to ${item.brief.to.split(" (")[0]}` : "Quote request"}
      </h1>
      <p className="mt-1 text-sm text-muted">{item.company ?? "Importer"} · for {item.partner_name}</p>
      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          {item.status === "accepted" && item.contact && (
            <Card className="border-teal bg-teal-tint">
              <div className="text-sm font-semibold text-teal-dark">You won this shipment</div>
              <p className="mt-1 text-[13px] leading-snug text-ink-2">Contact the customer to confirm the booking and collect the documents.</p>
              <dl className="mt-2 flex flex-col gap-1 text-[13px]">
                <div className="flex justify-between gap-3"><dt className="text-muted">Name</dt><dd>{item.contact.name}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted">Phone</dt><dd><a className="font-semibold text-teal" href={`tel:${item.contact.phone}`}>{item.contact.phone}</a></dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted">Email</dt><dd><a className="font-semibold text-teal" href={`mailto:${item.contact.email}`}>{item.contact.email}</a></dd></div>
              </dl>
            </Card>
          )}
          {item.status === "lost" && <Card><p className="text-sm text-muted">The customer chose another quote.</p></Card>}
          {item.status === "declined" && <Card><p className="text-sm text-muted">You declined this request{item.decline_reason ? `: ${item.decline_reason}` : "."} You can still send a quote while it is open.</p></Card>}
          <Brief item={item} />
          {!item.contact && <p className="px-1 text-[12px] leading-snug text-muted">The customer’s name and contact details are shared with you when they accept your quote.</p>}
          <div className="h-[520px] overflow-hidden rounded-[18px] border border-line lg:border-0">
            <Thread
              requestId={item.request_id}
              as="partner"
              title={item.contact?.name ?? item.company ?? "The customer"}
              subtitle={`${item.ref ?? "Request"} · messages and shared files`}
              otherName={item.contact?.name ?? "the customer"}
              booked={item.status === "accepted"}
              closed={item.status === "lost"}
              onRevise={open && item.quote ? () => form.current?.scrollIntoView({ behavior: "smooth", block: "start" }) : undefined}
              onActivity={reload}
            />
          </div>
        </div>
        <div ref={form} className="flex flex-col gap-3">
          {open ? (
            <QuoteForm item={item} onDone={() => { reload(); back(); }} />
          ) : item.status === "accepted" ? (
            <JobPanel requestId={item.request_id} as="partner" partnerName={item.partner_name} quote={item.quote ? { currency: item.quote.currency, total: Number(item.quote.total), lines: item.quote.lines } : null} onChange={reload} />
          ) : (
            item.quote && (
              <Card>
                <div className="text-sm font-semibold">Your quote</div>
                <div className="mt-2 flex flex-col gap-1 text-[13px]">
                  {item.quote.lines.map((l, i) => (
                    <div key={i} className="flex justify-between gap-3"><span className="text-muted">{l.label}</span><span>{money(Number(l.amount), 2)}</span></div>
                  ))}
                  <div className="mt-1 flex justify-between border-t border-line-2 pt-2 font-semibold"><span>Total</span><span>{item.quote.currency} {money(Number(item.quote.total), 2)}</span></div>
                </div>
                {item.quote.notes && <p className="mt-2 text-[13px] text-muted">{item.quote.notes}</p>}
              </Card>
            )
          )}
        </div>
      </div>
    </div>
  );
}

function Portal({ roles }: { roles: Roles }) {
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("todo");
  const [openId, setOpenId] = useState<string | null>(null);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [money_, setMoney] = useState(false);
  const [invoices, setInvoices] = useState<PartnerInvoice[]>([]);
  const load = useCallback(() => {
    partnerInbox()
      .then((x) => {
        setItems(x);
        unreadCounts(x.map((i) => i.request_id), "partner").then(setUnread).catch(() => {});
        partnerInvoices().then(setInvoices).catch(() => {});
      })
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, (items ?? []).filter(t.match).length])), [items]);
  const current = items?.find((i) => i.request_id === openId);
  if (current) return <Detail item={current} back={() => setOpenId(null)} reload={load} />;
  const rows = (items ?? []).filter(TABS.find((t) => t.key === tab)!.match);
  const names = roles.partners.map((p) => p.name).join(", ");
  return (
    <div className="px-5 pb-10 pt-3 lg:pt-6">
      <div className="text-xs font-semibold uppercase tracking-wider text-teal">{names}</div>
      <h1 className="mt-1.5 font-display text-[30px] font-bold leading-[1.12] lg:text-[38px]">
        {items === null ? "Quote requests" : counts.todo > 0 ? `${counts.todo} request${counts.todo === 1 ? "" : "s"} waiting for your price.` : "Nothing waiting for you."}
      </h1>
      {roles.partners.some((p) => p.is_test) && <p className="mt-2 rounded-[10px] bg-amber-tint px-3 py-2 text-[12px] leading-snug text-amber">Sandbox partner. It only receives requests made from Costavora HQ accounts, so nothing here reaches a real customer.</p>}
      <div className="mt-4 flex gap-1.5 overflow-x-auto" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={!money_ && tab === t.key} onClick={() => { setTab(t.key); setMoney(false); }} className={`shrink-0 rounded-full px-3.5 py-2 text-[13px] font-semibold ${!money_ && tab === t.key ? "bg-teal-dark text-ground" : "border border-line bg-surface text-ink-2"}`}>
            {t.label} {items ? counts[t.key] : ""}
          </button>
        ))}
        <button type="button" role="tab" aria-selected={money_} onClick={() => setMoney(true)} className={`shrink-0 rounded-full px-3.5 py-2 text-[13px] font-semibold ${money_ ? "bg-teal-dark text-ground" : "border border-line bg-surface text-ink-2"}`}>
          Invoices {invoices.length || ""}
        </button>
      </div>
      {money_ && (
        <div className="mt-4">
          <p className="px-1 text-sm text-muted">
            {invoices.some((i) => i.status === "issued") ? `Customers owe you ${sumByCurrency(invoices.filter((i) => i.status === "issued").map((i) => ({ amount: i.total, currency: i.currency })))}.` : invoices.length ? "Every invoice is paid." : "Invoices you send from a job appear here."}
          </p>
          <div className="mt-2 flex flex-col gap-2.5">
            {invoices.map((inv) => {
              const job = items?.find((i) => i.request_id === inv.request_id);
              const late = inv.status === "issued" && inv.due_on && inv.due_on < new Date().toISOString().slice(0, 10);
              return (
                <button key={inv.request_id} type="button" onClick={() => setOpenId(inv.request_id)} className="rounded-[18px] border border-line bg-surface p-4 text-start hover:border-teal">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold uppercase tracking-wider text-teal">{job?.ref ?? "Job"} · invoice {inv.number}</div>
                      <div className="mt-0.5 truncate text-[15px] font-semibold">{job?.contact?.name ?? job?.company ?? "Customer"}</div>
                      <div className={`mt-0.5 text-[12px] ${late ? "font-semibold text-[#B3402E]" : "text-muted"}`}>{inv.status === "paid" ? `Paid${inv.paid_on ? ` ${day(inv.paid_on)}` : ""}` : inv.due_on ? `${late ? "Overdue since" : "Due"} ${day(inv.due_on)}` : "No due date"}</div>
                    </div>
                    <div className={`shrink-0 whitespace-nowrap text-[15px] font-semibold ${inv.status === "paid" ? "text-muted" : "text-teal-dark"}`}>{inv.currency} {money(inv.total, 2)}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {err && <p className="mt-4 text-sm text-red-700">{err}</p>}
      {items === null && !err && <p className="mt-5 text-sm text-muted">Loading…</p>}
      {!money_ && items && rows.length === 0 && <p className="mt-5 text-sm text-muted">{tab === "todo" ? "New requests appear here as soon as a customer asks for quotes." : "Nothing in this list yet."}</p>}
      <div className="mt-4 flex flex-col gap-2.5">
        {!money_ && rows.map((i) => (
          <button key={i.request_id} type="button" onClick={() => setOpenId(i.request_id)} className="rounded-[18px] border border-line bg-surface p-4 text-start hover:border-teal">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold uppercase tracking-wider text-teal">{i.ref} · {day(i.requested_at)}</div>
                <div className="mt-0.5 truncate text-[15px] font-semibold">{i.brief ? `${i.brief.from.split(",")[0]} → ${i.brief.to.split(" (")[0]}` : "Quote request"}</div>
                <div className="mt-0.5 truncate text-[12px] text-muted">
                  {i.brief ? `${i.brief.count > 1 ? `${i.brief.count} × ` : ""}${i.brief.mode}${i.brief.weight_kg ? ` · ${money(i.brief.weight_kg)} kg` : ""} · ${i.brief.incoterm}` : ""}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 text-end">
                {(unread[i.request_id] ?? 0) > 0 && <span className="rounded-full bg-[#B4690E] px-2 py-0.5 text-[11px] font-bold text-surface">{unread[i.request_id]} new message{unread[i.request_id] === 1 ? "" : "s"}</span>}
                {i.quote ? (
                  <div className="whitespace-nowrap text-[15px] font-semibold text-teal-dark">{i.quote.currency} {money(Number(i.quote.total))}</div>
                ) : (
                  <span className="inline-flex rounded-full bg-amber-tint px-2.5 py-1 text-[12px] font-semibold text-amber">Quote now</span>
                )}
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export default function Page() {
  const { user, ready } = useUser();
  const [roles, setRoles] = useState<Roles | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (user) claimInvites().then(setRoles).catch((e) => setErr(e.message));
    else setRoles(null);
  }, [user]);
  return (
    <Shell active="partner" wide hq={roles?.is_hq} right={user ? <button type="button" onClick={() => signOut()} className="font-semibold text-teal">Sign out</button> : "Partner portal"}>
      {!ready ? (
        <p className="px-5 pt-6 text-sm text-muted">Loading…</p>
      ) : !user ? (
        <div className="px-5 pt-3 lg:max-w-[440px] lg:pt-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-teal">Partner portal</div>
          <h1 className="mt-1.5 font-display text-[30px] font-bold leading-[1.12]">Sign in to quote shipments</h1>
          <p className="mb-4 mt-1 text-sm text-muted">Use the email address Costavora registered for your company.</p>
          <SignInBox path="/partner/" />
        </div>
      ) : err ? (
        <p className="px-5 pt-6 text-sm text-red-700">{err}</p>
      ) : !roles ? (
        <p className="px-5 pt-6 text-sm text-muted">Loading…</p>
      ) : roles.partners.length === 0 ? (
        <div className="px-5 pt-3 lg:max-w-[520px] lg:pt-6">
          <h1 className="font-display text-[30px] font-bold leading-[1.12]">This account is not linked to a partner</h1>
          <p className="mt-2 text-sm leading-snug text-muted">{user.email} is not registered with a logistics partner on Costavora. Ask your company’s Costavora contact to add this address, or sign in with the address that was registered.</p>
          <button type="button" onClick={() => signOut()} className="mt-4 text-sm font-semibold text-teal">Sign out</button>
        </div>
      ) : (
        <Portal roles={roles} />
      )}
    </Shell>
  );
}
