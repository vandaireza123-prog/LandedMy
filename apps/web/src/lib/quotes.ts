"use client";
import { supabase } from "./supabase";
import type { AppState } from "./state";
import { MODES } from "./lanes";
import { DEST_PORTS } from "./ports";
import { freightFor } from "./freight";
import { modeCount, shipmentKg } from "./shipment";
import { drinkPallets } from "./modes";
import { engineQuantity } from "./quantity";

/** What a partner is shown about a shipment. Deliberately no unit costs, selling price or margin. */
export interface Brief {
  from: string;
  from_iso: string;
  to: string;
  to_country: string;
  incoterm: string;
  mode: string;
  count: number;
  measure: string;
  pallets: number | null;
  weight_kg: number | null;
  cbm: number | null;
  goods: { name: string; hs: string; qty: string }[];
  goods_value: number;
  currency: string;
  /** Costavora's own freight estimate for this route and mode, in `currency`. */
  estimate: { low: number; high: number; mid: number; tier: string } | null;
  /** What the customer wants the partner to handle. Older requests have none. */
  service?: Service;
  deliver_to?: string;
  collect_from?: string;
}

export type Service = "door_to_door" | "port_to_door" | "port_only" | "advise";
export const SERVICES: { v: Service; title: string; hint: string }[] = [
  { v: "door_to_door", title: "Everything, door to door", hint: "Pickup from the supplier, shipping, customs clearance and delivery to your address. You never go to the port." },
  { v: "port_to_door", title: "From the port to my door", hint: "Your supplier ships it. The partner clears customs and delivers it to you." },
  { v: "port_only", title: "Shipping only, I collect at the port", hint: "The partner ships it. You, or your own agent, clear customs and collect." },
  { v: "advise", title: "Not sure, advise me", hint: "The partner looks at your shipment and proposes what makes sense." },
];
/** One line a partner, the customer and HQ all read the same way. */
export function serviceLine(b: Brief): string | null {
  if (!b.service) return null;
  const what = { door_to_door: "Everything, door to door", port_to_door: "From the port to the door", port_only: "Shipping only, customer collects at the port", advise: "Not sure, wants your advice" }[b.service];
  const parts = [what];
  if (b.collect_from && b.service !== "port_to_door") parts.push(`collect in ${b.collect_from}`);
  if (b.deliver_to && b.service !== "port_only") parts.push(`deliver to ${b.deliver_to}`);
  if (b.service === "door_to_door" || b.service === "port_to_door") parts.push("customs clearance by the partner");
  return parts.join(" · ");
}

export function buildBrief(state: AppState, want?: { service: Service; deliver_to: string; collect_from: string }): Brief {
  const mode = MODES[state.equipment];
  const est = freightFor(state);
  let value = 0;
  const goods = state.products.map((p) => {
    if (p.category === "general") {
      const q = engineQuantity(p);
      const units = q.units_per_case * q.cases;
      value += q.unit_cost * units;
      return { name: p.name, hs: p.hs6 || p.hs_code, qty: `${units.toLocaleString("en")} ${q.unit_label}${units === 1 || q.unit_label === "kg" ? "" : "s"}` };
    }
    const units = p.units_per_case * p.cases;
    value += p.unit_cost * units;
    const litres = Math.round((p.volume_ml / 1000) * units);
    return { name: p.name, hs: p.hs_code, qty: `${p.cases.toLocaleString("en")} cases · ${units.toLocaleString("en")} × ${p.volume_ml} ml · ${litres.toLocaleString("en")} L` };
  });
  return {
    from: state.origin_label,
    from_iso: state.origin_iso,
    to: DEST_PORTS.find((p) => p.code === state.dest_port)?.label ?? state.dest_port,
    to_country: state.dest_country,
    incoterm: state.incoterm,
    mode: mode.label,
    count: modeCount(state),
    measure: mode.measure,
    pallets: drinkPallets(state.products) ?? (mode.measure === "pallets" ? state.pallets : null),
    weight_kg: state.chargeable_kg ?? shipmentKg(state.products),
    cbm: state.cbm ?? null,
    goods,
    goods_value: Math.round(value),
    currency: state.currency,
    estimate: est.ok ? { low: est.low, high: est.high, mid: est.mid, tier: est.tier } : null,
    ...(want ? { service: want.service, deliver_to: want.deliver_to.trim().slice(0, 80) || undefined, collect_from: want.collect_from.trim().slice(0, 80) || undefined } : {}),
  };
}

export const STAGE_LABEL: Record<string, string> = {
  draft: "Saved",
  quoting: "Waiting for quotes",
  quoted: "Quotes ready",
  booked: "Booked",
  in_transit: "On the way",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export interface Roles {
  is_hq: boolean;
  partners: { id: string; name: string; is_test: boolean }[];
}
/** Links this account to any partner or HQ invitation sent to its email, and says what it belongs to. */
export async function claimInvites(): Promise<Roles> {
  const { data, error } = await supabase().rpc("claim_invites");
  if (error) throw new Error(error.message);
  return data as Roles;
}

export async function requestQuotes(shipmentId: string, contact: { name: string; company: string; phone: string }, brief: Brief): Promise<{ ref: string; partners: number }> {
  const { data, error } = await supabase().rpc("request_quotes", { p_shipment: shipmentId, p_name: contact.name, p_company: contact.company, p_phone: contact.phone, p_brief: brief });
  if (error) throw new Error(error.message);
  return data as { ref: string; partners: number };
}

export interface QuoteLine {
  label: string;
  amount: number;
}
export interface Quote {
  id: string;
  request_id: string;
  partner_id: string;
  currency: string;
  lines_json: QuoteLine[];
  total: number;
  transit_days: number | null;
  valid_until: string;
  notes: string | null;
  status: "sent" | "accepted" | "rejected" | "withdrawn" | "expired";
  created_at: string;
}
export interface ShipmentRow {
  id: string;
  name: string | null;
  ref: string | null;
  stage: string;
  landed_total: number | null;
  brief_json: Brief | null;
  snapshot_json: { dest_country?: string; origin_label?: string } | null;
  requested_at: string | null;
  updated_at: string;
  supplier_id: string | null;
  own_status: "ordered" | "in_transit" | "received" | null;
}
export interface ShipmentDetail {
  shipment: ShipmentRow;
  requests: { id: string; partner_id: string; status: string; decline_reason: string | null }[];
  quotes: Quote[];
  partners: Record<string, string>;
  events: { id: number; kind: string; body: string; actor_role: string; created_at: string }[];
}

const SHIP_COLS = "id,name,ref,stage,landed_total,brief_json,snapshot_json,requested_at,updated_at,supplier_id,own_status";

export async function listMyShipments(): Promise<ShipmentRow[]> {
  const { data: u } = await supabase().auth.getUser();
  if (!u.user) return [];
  const { data, error } = await supabase().from("shipments").select(SHIP_COLS).eq("user_id", u.user.id).order("updated_at", { ascending: false }).limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as ShipmentRow[];
}

export async function getShipment(id: string): Promise<ShipmentDetail | null> {
  const sb = supabase();
  const { data: shipment, error } = await sb.from("shipments").select(SHIP_COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!shipment) return null;
  const [req, quo, ev, par] = await Promise.all([
    sb.from("quote_requests").select("id,partner_id,status,decline_reason").eq("shipment_id", id),
    sb.from("quotes").select("id,request_id,partner_id,currency,lines_json,total,transit_days,valid_until,notes,status,created_at").eq("shipment_id", id).order("total"),
    sb.from("shipment_events").select("id,kind,body,actor_role,created_at").eq("shipment_id", id).order("created_at", { ascending: false }),
    sb.from("partners").select("id,name"),
  ]);
  const partners: Record<string, string> = {};
  for (const p of (par.data ?? []) as { id: string; name: string }[]) partners[p.id] = p.name;
  return {
    shipment: shipment as ShipmentRow,
    requests: (req.data ?? []) as ShipmentDetail["requests"],
    quotes: ((quo.data ?? []) as Quote[]).map((q) => ({ ...q, total: Number(q.total) })),
    partners,
    events: (ev.data ?? []) as ShipmentDetail["events"],
  };
}

export async function acceptQuote(quoteId: string): Promise<void> {
  const { error } = await supabase().rpc("accept_quote", { p_quote: quoteId });
  if (error) throw new Error(error.message);
}

// ---- partner side ----
export interface InboxItem {
  request_id: string;
  partner_id: string;
  partner_name: string;
  status: "open" | "quoted" | "declined" | "accepted" | "lost";
  decline_reason: string | null;
  requested_at: string;
  ref: string | null;
  stage: string;
  company: string | null;
  contact: { name: string; phone: string; email: string } | null;
  brief: Brief | null;
  quote: { id: string; currency: string; lines: QuoteLine[]; total: number; transit_days: number | null; valid_until: string; notes: string | null; status: string; created_at: string } | null;
}
export async function partnerInbox(): Promise<InboxItem[]> {
  const { data, error } = await supabase().rpc("partner_inbox");
  if (error) throw new Error(error.message);
  return (data ?? []) as InboxItem[];
}

export async function sendQuote(requestId: string, q: { currency: string; lines: QuoteLine[]; transit_days: number | null; valid_until: string; notes: string }): Promise<void> {
  const { error } = await supabase().rpc("send_quote", {
    p_request: requestId,
    p_currency: q.currency,
    p_lines: q.lines.map((l) => ({ label: l.label, amount: String(l.amount) })),
    p_transit_days: q.transit_days,
    p_valid_until: q.valid_until,
    p_notes: q.notes,
  });
  if (error) throw new Error(error.message);
}

export async function declineRequest(requestId: string, reason: string): Promise<void> {
  const { error } = await supabase().rpc("decline_request", { p_request: requestId, p_reason: reason });
  if (error) throw new Error(error.message);
}

export const money = (n: number, d = 0) => new Intl.NumberFormat("en", { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
