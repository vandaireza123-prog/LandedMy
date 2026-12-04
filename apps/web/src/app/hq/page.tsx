"use client";
import { useCallback, useEffect, useState } from "react";
import { Shell, Card, smallInputCls } from "@/components/ui";
import { SignInBox } from "@/components/SignInBox";
import { signOut, useUser } from "@/lib/supabase";
import { STAGE_LABEL, claimInvites, day, money, serviceLine, type Roles } from "@/lib/quotes";
import { hqAddPartner, hqInvite, hqOverview, hqSetPartner, hqShipment, type HqDetail, type HqOverview, type HqPartner, type HqShipment } from "@/lib/jobs";

const hoursSince = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 36e5 : 0);
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

interface Flag {
  id: string;
  tone: "red" | "amber";
  title: string;
  sub: string;
}
/** What HQ should look at first, worked out from the live list. */
function flags(ships: HqShipment[]): Flag[] {
  const out: Flag[] = [];
  for (const s of ships) {
    const label = `${s.ref ?? "Request"} · ${s.company ?? s.contact ?? "customer"} · ${(s.from ?? "").split(",")[0]} to ${(s.to ?? "").split(" (")[0]}`;
    if (s.stage === "quoting" && s.requests === 0) out.push({ id: s.id, tone: "red", title: "No partner covers this request", sub: label });
    else if (s.stage === "quoting" && s.open > 0 && hoursSince(s.requested_at) > 24) out.push({ id: s.id, tone: "red", title: `Quote request unanswered for ${Math.floor(hoursSince(s.requested_at) / 24)} day${hoursSince(s.requested_at) >= 48 ? "s" : ""}`, sub: label });
    else if (s.stage === "quoting" && s.open > 0 && hoursSince(s.requested_at) > 4) out.push({ id: s.id, tone: "amber", title: `Quote request waiting ${Math.floor(hoursSince(s.requested_at))} hours`, sub: label });
    else if (s.stage === "quoted" && hoursSince(s.updated_at) > 72) out.push({ id: s.id, tone: "amber", title: "Customer has not chosen a quote in 3 days", sub: label });
    else if (s.stage === "delivered" && s.invoice === null) out.push({ id: s.id, tone: "amber", title: "Delivered, but no final invoice yet", sub: label });
  }
  return out;
}

function Partners({ partners, reload }: { partners: HqPartner[]; reload: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [inviteFor, setInviteFor] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [liveFor, setLiveFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      setName("");
      setEmail("");
      setInviteFor(null);
      setInviteEmail("");
      setLiveFor(null);
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    }
    setBusy(false);
  };
  return (
    <Card>
      <div className="text-sm font-semibold">Logistics partners</div>
      <div className="mt-2 flex flex-col">
        {partners.map((p) => (
          <div key={p.id} className="border-b border-line-2 py-3 last:border-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[14px] font-semibold">{p.name}</span>
                <span className={`ms-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${!p.active ? "bg-line-2 text-muted" : p.is_test ? "bg-amber-tint text-amber" : "bg-teal-tint text-teal-dark"}`}>{!p.active ? "Off" : p.is_test ? "Test mode" : "Live"}</span>
              </div>
              <div className="flex gap-3 text-[12px] font-semibold text-teal">
                <button type="button" onClick={() => { setInviteFor(inviteFor === p.id ? null : p.id); setLiveFor(null); }}>Add a person</button>
                {p.active && p.is_test && <button type="button" onClick={() => { setLiveFor(p.id); setInviteFor(null); }}>Go live</button>}
                {p.active && !p.is_test && <button type="button" disabled={busy} onClick={() => run(() => hqSetPartner(p.id, true, true))}>Back to test</button>}
                <button type="button" disabled={busy} onClick={() => run(() => hqSetPartner(p.id, !p.active, p.is_test))}>{p.active ? "Switch off" : "Switch on"}</button>
              </div>
            </div>
            <div className="mt-1 text-[12px] text-muted">
              {p.members} {p.members === 1 ? "person" : "people"}
              {p.invited.length > 0 ? ` · invited, not signed in yet: ${p.invited.join(", ")}` : ""} · {p.requests} request{p.requests === 1 ? "" : "s"} · {p.quoted} quoted · {p.won} won{p.waiting > 0 ? ` · ${p.waiting} waiting` : ""}
              {p.reply_hours != null ? ` · replies in ${p.reply_hours} h on average` : ""}
            </div>
            {inviteFor === p.id && (
              <div className="mt-2 flex gap-2">
                <input className={smallInputCls} type="email" placeholder="their work email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
                <button type="button" disabled={busy || !inviteEmail.includes("@")} onClick={() => run(() => hqInvite(p.id, inviteEmail))} className="h-10 shrink-0 rounded-[10px] bg-teal px-3.5 text-[13px] font-semibold text-surface disabled:opacity-40">Give access</button>
              </div>
            )}
            {liveFor === p.id && (
              <div className="mt-2 rounded-[12px] bg-amber-tint p-3">
                <p className="text-[13px] leading-snug">Take {p.name} live? Every new quote request from real customers will go to them from now on.{p.members === 0 ? " Nobody at this partner has signed in yet, so requests would sit unanswered." : ""}</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setLiveFor(null)} className="h-10 rounded-[10px] border border-line bg-surface text-[13px] font-semibold">Not yet</button>
                  <button type="button" disabled={busy} onClick={() => run(() => hqSetPartner(p.id, true, false))} className="h-10 rounded-[10px] bg-teal text-[13px] font-semibold text-surface disabled:opacity-40">Go live</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-3 border-t border-line-2 pt-3">
        <div className="text-[13px] font-semibold">Add a partner</div>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input className={smallInputCls} placeholder="Company name" value={name} onChange={(e) => setName(e.target.value)} />
          <input className={smallInputCls} type="email" placeholder="First person's email (optional)" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button type="button" disabled={busy || name.trim().length < 2} onClick={() => run(() => hqAddPartner(name, email))} className="h-10 shrink-0 rounded-[10px] bg-teal px-4 text-[13px] font-semibold text-surface disabled:opacity-40">Add</button>
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-muted">New partners start in test mode: they only receive requests made from HQ accounts. The person gets access when they sign in at costavora.com/partner with that email; no invitation email is sent yet, so tell them yourself.</p>
        {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
      </div>
    </Card>
  );
}

function Detail({ id, back }: { id: string; back: () => void }) {
  const [d, setD] = useState<HqDetail | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    hqShipment(id).then(setD).catch((e) => setErr(e.message));
  }, [id]);
  if (err) return <p className="px-5 pt-6 text-sm text-red-700">{err}</p>;
  if (!d) return <p className="px-5 pt-6 text-sm text-muted">Loading…</p>;
  const s = d.shipment;
  const b = s.brief;
  return (
    <div className="px-5 pb-10 pt-3 lg:pt-6">
      <button type="button" onClick={back} className="text-[13px] font-semibold text-teal">← Overview</button>
      <div className="mt-3 text-xs font-semibold uppercase tracking-wider text-teal">{s.ref} · {STAGE_LABEL[s.stage] ?? s.stage}</div>
      <h1 className="mt-1.5 font-display text-[30px] font-bold leading-[1.12] lg:text-[36px]">{b ? `${b.from.split(",")[0]} to ${b.to.split(" (")[0]}` : "Shipment"}</h1>
      <p className="mt-1 text-sm text-muted">
        {s.company ? `${s.company} · ` : ""}{s.contact} · {s.phone} · {s.email}
      </p>
      {b && serviceLine(b) && <p className="mt-1 text-[13px] font-semibold text-amber">Wants: {serviceLine(b)}</p>}
      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          {d.requests.length === 0 && <Card><p className="text-sm text-muted">This request reached no partner. Add or switch on a partner, then ask the customer to send it again.</p></Card>}
          {d.requests.map((r) => (
            <Card key={r.id}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[15px] font-semibold">{r.partner}</div>
                  <div className="text-[12px] text-muted">{r.status === "open" ? `Asked ${when(r.created_at)}, no reply yet` : r.status === "declined" ? `Declined${r.decline_reason ? `: ${r.decline_reason}` : ""}` : r.status === "accepted" ? "Won" : r.status === "lost" ? "Lost" : "Quoted"}</div>
                </div>
                {r.quote && <div className="whitespace-nowrap font-display text-[22px] font-bold text-teal-dark"><span className="text-[12px] font-semibold text-muted">{r.quote.currency} </span>{money(Number(r.quote.total))}</div>}
              </div>
              {r.quote && (
                <div className="mt-2 flex flex-col gap-1 border-t border-line-2 pt-2 text-[13px]">
                  {r.quote.lines.map((l, i) => (
                    <div key={i} className="flex justify-between gap-3"><span className="text-muted">{l.label}</span><span>{money(Number(l.amount), 2)}</span></div>
                  ))}
                  <div className="text-[12px] text-muted">{r.quote.transit_days ? `${r.quote.transit_days} days · ` : ""}valid until {day(r.quote.valid_until)} · sent {when(r.quote.created_at)}</div>
                </div>
              )}
              {r.messages.length > 0 && (
                <div className="mt-3 flex flex-col gap-2 rounded-[12px] bg-ground p-3">
                  <div className="text-[12px] font-semibold text-ink-2">Conversation · {r.messages.length} message{r.messages.length === 1 ? "" : "s"}</div>
                  {r.messages.map((m, i) => (
                    <div key={i} className="text-[13px] leading-snug">
                      <span className="font-semibold">{m.role === "customer" ? "Customer" : m.role === "partner" ? r.partner : "Costavora"}:</span> {m.body}
                      {m.file ? ` [file: ${m.file}]` : ""}
                      {m.masked ? <span className="text-[#B4690E]"> (contact detail hidden)</span> : null}
                      <span className="text-[11px] text-muted"> · {when(m.at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>
        <div className="flex flex-col gap-3">
          {b && (
            <Card>
              <div className="text-sm font-semibold">Shipment</div>
              <div className="mt-2 flex flex-col gap-1.5 text-[13px]">
                <div>{b.from} → {b.to}</div>
                <div className="text-muted">{b.count > 1 ? `${b.count} × ` : ""}{b.mode} · {b.incoterm}{b.weight_kg ? ` · ${money(b.weight_kg)} kg` : ""}</div>
                {b.goods.map((g, i) => (
                  <div key={i}><span className="font-medium">{g.name}</span> <span className="text-[12px] text-muted">HS {g.hs} · {g.qty}</span></div>
                ))}
                <div className="text-muted">Goods value {b.currency} {money(b.goods_value)}</div>
              </div>
            </Card>
          )}
          <Card>
            <div className="text-sm font-semibold">History</div>
            <div className="mt-2 flex flex-col gap-2 text-[13px]">
              {d.events.map((e, i) => (
                <div key={i}><div className="leading-snug">{e.body}</div><div className="text-[11px] text-muted">{when(e.at)}</div></div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Overview() {
  const [o, setO] = useState<HqOverview | null>(null);
  const [err, setErr] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const load = useCallback(() => {
    hqOverview().then(setO).catch((e) => setErr(e.message));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);
  if (openId) return <Detail id={openId} back={() => setOpenId(null)} />;
  if (err) return <p className="px-5 pt-6 text-sm text-red-700">{err}</p>;
  if (!o) return <p className="px-5 pt-6 text-sm text-muted">Loading…</p>;
  const f = flags(o.shipments);
  const moving = o.shipments.filter((s) => !["delivered", "cancelled"].includes(s.stage)).length;
  const count = (st: string) => o.shipments.filter((s) => s.stage === st).length;
  const tiles: [string, number, string][] = [
    ["Waiting for quotes", count("quoting"), `${o.shipments.filter((s) => s.stage === "quoting" && s.open > 0 && hoursSince(s.requested_at) > 4).length} over 4 h`],
    ["Quotes ready", count("quoted"), "customer to choose"],
    ["Booked", count("booked"), `${o.shipments.filter((s) => s.stage === "booked" && s.docs_waiting > 0).length} with documents open`],
    ["On the way", count("in_transit"), ""],
    ["Delivered", count("delivered"), `${o.shipments.filter((s) => s.stage === "delivered" && s.invoice === "issued").length} unpaid`],
  ];
  return (
    <div className="px-5 pb-10 pt-3 lg:pt-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-display text-[30px] font-bold leading-[1.12] lg:text-[38px]">
          {moving === 0 ? "No shipments are moving yet." : `${moving} shipment${moving === 1 ? " is" : "s are"} moving.`}
          <br />
          {f.length === 0 ? "Nothing needs your attention." : `${f.length} need${f.length === 1 ? "s" : ""} your attention.`}
        </h1>
        <div className="flex gap-6 text-[12px] text-muted">
          <div>Sign-ups<div className="font-display text-[24px] font-bold text-ink">{o.signups}</div></div>
          <div>Customers with requests<div className="font-display text-[24px] font-bold text-ink">{o.customers}</div></div>
          <div>Partners live<div className="font-display text-[24px] font-bold text-teal-dark">{o.partners.filter((p) => p.active && !p.is_test).length}</div></div>
        </div>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {tiles.map(([label, n, sub]) => (
          <div key={label} className="border-t-[3px] border-teal pt-2">
            <div className="text-[12px] text-muted">{label}</div>
            <div className="font-display text-[26px] font-bold leading-tight">{n}</div>
            <div className="text-[11px] text-muted">{sub}</div>
          </div>
        ))}
      </div>
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-2.5">
          <div className="px-1 text-sm font-semibold">Needs attention</div>
          {f.length === 0 && <p className="px-1 text-sm text-muted">Nothing is late or stuck.</p>}
          {f.map((x) => (
            <button key={x.id + x.title} type="button" onClick={() => setOpenId(x.id)} className="flex items-center justify-between gap-3 rounded-[18px] border border-line bg-surface p-4 text-start hover:border-teal">
              <div className="flex min-w-0 gap-3">
                <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${x.tone === "red" ? "bg-[#B3402E]" : "bg-[#B4690E]"}`} aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-[14px] font-semibold leading-snug">{x.title}</div>
                  <div className="truncate text-[12px] text-muted">{x.sub}</div>
                </div>
              </div>
              <span className="shrink-0 rounded-[10px] border border-teal px-3 py-1.5 text-[12px] font-semibold text-teal">Open</span>
            </button>
          ))}
          <div className="mt-3 px-1 text-sm font-semibold">All shipments</div>
          {o.shipments.length === 0 && <p className="px-1 text-sm text-muted">No quote requests yet.</p>}
          {o.shipments.map((s) => (
            <button key={s.id} type="button" onClick={() => setOpenId(s.id)} className="rounded-[14px] border border-line bg-surface px-4 py-3 text-start hover:border-teal">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold">{s.ref} · {(s.from ?? "").split(",")[0]} → {(s.to ?? "").split(" (")[0]}</div>
                  <div className="truncate text-[12px] text-muted">
                    {s.company ?? s.contact ?? "Customer"} · {s.partner ? `${s.partner}${s.booked_total ? ` · ${s.booked_total}` : ""}` : `${s.quotes} of ${s.requests} quoted`}
                    {s.messages > 0 ? ` · ${s.messages} message${s.messages === 1 ? "" : "s"}` : ""}
                  </div>
                </div>
                <span className="shrink-0 text-[12px] font-semibold text-teal-dark">{STAGE_LABEL[s.stage] ?? s.stage}</span>
              </div>
            </button>
          ))}
        </div>
        <Partners partners={o.partners} reload={load} />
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
    <Shell active="hq" wide partner={(roles?.partners.length ?? 0) > 0} right={user ? <button type="button" onClick={() => signOut()} className="font-semibold text-teal">Sign out</button> : "HQ console"}>
      {!ready ? (
        <p className="px-5 pt-6 text-sm text-muted">Loading…</p>
      ) : !user ? (
        <div className="px-5 pt-3 lg:max-w-[440px] lg:pt-6">
          <h1 className="font-display text-[30px] font-bold leading-[1.12]">Costavora HQ</h1>
          <p className="mb-4 mt-1 text-sm text-muted">Sign in with a Costavora team address.</p>
          <SignInBox path="/hq/" />
        </div>
      ) : err ? (
        <p className="px-5 pt-6 text-sm text-red-700">{err}</p>
      ) : !roles ? (
        <p className="px-5 pt-6 text-sm text-muted">Loading…</p>
      ) : !roles.is_hq ? (
        <div className="px-5 pt-3 lg:pt-6">
          <h1 className="font-display text-[30px] font-bold leading-[1.12]">This page is for the Costavora team</h1>
          <a href="/shipments/" className="mt-3 inline-block text-sm font-semibold text-teal">Go to my shipments</a>
        </div>
      ) : (
        <Overview />
      )}
    </Shell>
  );
}
