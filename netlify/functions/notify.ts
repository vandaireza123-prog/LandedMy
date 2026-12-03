/**
 * Runs every ten minutes. Emails people about things waiting for them in Costavora:
 *  - customers: new quotes, messages and shipment updates (rows in `notifications` not yet emailed)
 *  - partners: new quote requests, and new messages from customers
 * One short email per person per run, with a link back to the right page. Nothing is sent, and nothing is marked
 * as sent, until RESEND_API_KEY is configured, so switching email on later starts cleanly from that moment
 * (items older than a day are skipped).
 *
 * Needs: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (server-side only), RESEND_API_KEY, optional ALERT_FROM.
 */
import type { Config } from "@netlify/functions";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SITE = "https://costavora.com";

async function send(to: string, subject: string, lines: string[], link: string): Promise<boolean> {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: process.env.ALERT_FROM ?? "Costavora <alerts@costavora.com>",
      to,
      subject,
      text: `${lines.join("\n")}\n\nOpen Costavora: ${link}\n\nYou get this email because you have a shipment or a partner account on Costavora.`,
    }),
  });
  if (!r.ok) console.error("email failed", r.status, await r.text().catch(() => ""));
  return r.ok;
}

const emailCache = new Map<string, string | null>();
async function emailOf(sb: SupabaseClient, userId: string): Promise<string | null> {
  if (!emailCache.has(userId)) {
    const { data } = await sb.auth.admin.getUserById(userId);
    emailCache.set(userId, data.user?.email ?? null);
  }
  return emailCache.get(userId) ?? null;
}

export default async () => {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return new Response(JSON.stringify({ error: "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set" }), { status: 503 });
  if (!process.env.RESEND_API_KEY) return new Response(JSON.stringify({ skipped: "RESEND_API_KEY not set" }), { headers: { "content-type": "application/json" } });

  const sb = createClient(url, key, { auth: { persistSession: false } });
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const now = new Date().toISOString();
  let customers = 0,
    partners = 0;

  // ---- customers ----
  const { data: notes } = await sb.from("notifications").select("id,user_id,shipment_id,kind,title,body").is("emailed_at", null).in("kind", ["quote", "message", "status"]).gte("created_at", since).order("created_at").limit(500);
  const byUser = new Map<string, { id: string; shipment_id: string | null; title: string; body: string }[]>();
  for (const n of (notes ?? []) as { id: string; user_id: string; shipment_id: string | null; title: string; body: string }[]) byUser.set(n.user_id, [...(byUser.get(n.user_id) ?? []), n]);
  for (const [userId, list] of byUser) {
    const to = await emailOf(sb, userId);
    if (!to) continue;
    const oneShipment = list.every((n) => n.shipment_id && n.shipment_id === list[0].shipment_id);
    const link = oneShipment ? `${SITE}/shipments/?id=${list[0].shipment_id}` : `${SITE}/shipments/`;
    const subject = list.length === 1 ? list[0].title : `${list.length} updates on your shipments`;
    if (await send(to, subject, list.map((n) => (list.length === 1 ? n.body : `- ${n.title}`)), link)) {
      await sb.from("notifications").update({ emailed_at: now }).in("id", list.map((n) => n.id));
      customers++;
    }
  }

  // ---- partners ----
  const { data: reqs } = await sb.from("quote_requests").select("id,partner_id,shipments(ref,brief_json)").is("partner_emailed_at", null).eq("status", "open").gte("created_at", since).limit(500);
  const { data: msgs } = await sb.from("messages").select("id,partner_id,shipments(ref)").is("emailed_at", null).eq("sender_role", "customer").gte("created_at", since).limit(500);
  type Req = { id: string; partner_id: string; shipments: { ref: string | null; brief_json: { from?: string; to?: string; mode?: string } | null } | null };
  type Msg = { id: string; partner_id: string; shipments: { ref: string | null } | null };
  const perPartner = new Map<string, { reqs: Req[]; msgs: Msg[] }>();
  for (const r of (reqs ?? []) as unknown as Req[]) perPartner.set(r.partner_id, { reqs: [...(perPartner.get(r.partner_id)?.reqs ?? []), r], msgs: perPartner.get(r.partner_id)?.msgs ?? [] });
  for (const m of (msgs ?? []) as unknown as Msg[]) perPartner.set(m.partner_id, { reqs: perPartner.get(m.partner_id)?.reqs ?? [], msgs: [...(perPartner.get(m.partner_id)?.msgs ?? []), m] });
  for (const [partnerId, items] of perPartner) {
    const { data: members } = await sb.from("partner_members").select("user_id").eq("partner_id", partnerId);
    const lines: string[] = [];
    for (const r of items.reqs) lines.push(`- New quote request ${r.shipments?.ref ?? ""}: ${(r.shipments?.brief_json?.from ?? "").split(",")[0]} to ${(r.shipments?.brief_json?.to ?? "").split(" (")[0]}, ${r.shipments?.brief_json?.mode ?? ""}`.trim());
    const refs = [...new Set(items.msgs.map((m) => m.shipments?.ref).filter(Boolean))];
    if (items.msgs.length) lines.push(`- ${items.msgs.length} new message${items.msgs.length === 1 ? "" : "s"} from customers${refs.length ? ` (${refs.join(", ")})` : ""}`);
    const subject = items.reqs.length ? `${items.reqs.length} new quote request${items.reqs.length === 1 ? "" : "s"} on Costavora` : "New customer message on Costavora";
    let sent = false;
    for (const m of (members ?? []) as { user_id: string }[]) {
      const to = await emailOf(sb, m.user_id);
      if (to && (await send(to, subject, lines, `${SITE}/partner/`))) sent = true;
    }
    // A partner with nobody signed in yet keeps its items unsent, so the first person to join still hears about fresh ones.
    if (sent) {
      if (items.reqs.length) await sb.from("quote_requests").update({ partner_emailed_at: now }).in("id", items.reqs.map((r) => r.id));
      if (items.msgs.length) await sb.from("messages").update({ emailed_at: now }).in("id", items.msgs.map((m) => m.id));
      partners++;
    }
  }

  return new Response(JSON.stringify({ customers, partners }), { headers: { "content-type": "application/json" } });
};

export const config: Config = { schedule: "*/10 * * * *" };
