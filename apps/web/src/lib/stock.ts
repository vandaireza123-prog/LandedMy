"use client";
import { supabase } from "./supabase";
import { COUNTRIES } from "./country";
import type { MyProduct } from "./backoffice";

export interface StockRow {
  product: Pick<MyProduct, "id" | "name" | "unit_label" | "spec_json" | "landed_cost" | "landed_currency"> & { real_cost: number | null; real_vs_estimate_pct: number | null };
  on_hand: number;
  incoming: number;
  /** Average landed cost per unit across everything received, in `currency`. */
  avg_cost: number | null;
  currency: string | null;
  value: number;
  /** Units leaving per week over the last four weeks; null when nothing was recorded. */
  weekly_out: number | null;
  out_since: string | null;
}
export interface StockMove {
  id: string;
  product_id: string;
  kind: "received" | "out" | "adjust";
  qty: number;
  unit_cost: number | null;
  currency: string | null;
  note: string | null;
  moved_on: string;
}

interface ResultLines {
  lines?: { name: string; units: number; per_unit: { landed: number } }[];
}

export async function loadStock(): Promise<{ rows: StockRow[]; moves: StockMove[] }> {
  const sb = supabase();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return { rows: [], moves: [] };
  const [p, m, s] = await Promise.all([
    sb.from("my_products").select("id,name,unit_label,spec_json,landed_cost,landed_currency,real_cost,real_vs_estimate_pct").order("name"),
    sb.from("stock_moves").select("id,product_id,kind,qty,unit_cost,currency,note,moved_on").order("moved_on", { ascending: false }).order("created_at", { ascending: false }).limit(5000),
    sb.from("shipments").select("id,stage,own_status,result_json").eq("user_id", u.user.id).is("received_at", null).or("stage.in.(booked,in_transit,delivered),own_status.in.(ordered,in_transit)"),
  ]);
  if (p.error) throw new Error(p.error.message);
  if (m.error) throw new Error(m.error.message);
  const moves = ((m.data ?? []) as StockMove[]).map((x) => ({ ...x, qty: Number(x.qty), unit_cost: x.unit_cost == null ? null : Number(x.unit_cost) }));
  const incoming = new Map<string, number>();
  for (const sh of (s.data ?? []) as { result_json: ResultLines | null }[]) {
    for (const l of sh.result_json?.lines ?? []) incoming.set(l.name.trim().toLowerCase(), (incoming.get(l.name.trim().toLowerCase()) ?? 0) + l.units);
  }
  const since = new Date(Date.now() - 28 * 864e5).toISOString().slice(0, 10);
  const rows = ((p.data ?? []) as StockRow["product"][]).map((product) => {
    const mine = moves.filter((x) => x.product_id === product.id);
    const receipts = mine.filter((x) => x.kind === "received" && x.unit_cost != null);
    const recQty = receipts.reduce((a, x) => a + x.qty, 0);
    const avg = recQty > 0 ? receipts.reduce((a, x) => a + x.qty * (x.unit_cost as number), 0) / recQty : null;
    const on_hand = mine.reduce((a, x) => a + x.qty, 0);
    const recentOut = mine.filter((x) => x.kind === "out" && x.moved_on >= since).reduce((a, x) => a - x.qty, 0);
    const lastOut = mine.find((x) => x.kind === "out");
    return {
      product: { ...product, landed_cost: product.landed_cost == null ? null : Number(product.landed_cost), real_cost: product.real_cost == null ? null : Number(product.real_cost), real_vs_estimate_pct: product.real_vs_estimate_pct == null ? null : Number(product.real_vs_estimate_pct) },
      on_hand,
      incoming: incoming.get(product.name.trim().toLowerCase()) ?? 0,
      avg_cost: avg,
      currency: receipts[0]?.currency ?? product.landed_currency,
      value: avg != null && on_hand > 0 ? on_hand * avg : 0,
      weekly_out: recentOut > 0 ? recentOut / 4 : null,
      out_since: on_hand <= 0 && mine.length > 0 ? (lastOut?.moved_on ?? null) : null,
    };
  });
  return { rows, moves };
}

export async function recordOut(entries: { product_id: string; qty: number; moved_on: string; note: string }[]) {
  const rows = entries.filter((e) => e.qty > 0).map((e) => ({ product_id: e.product_id, kind: "out", qty: -Math.abs(e.qty), moved_on: e.moved_on, note: e.note.trim() || null }));
  if (rows.length === 0) throw new Error("Enter a quantity.");
  const { error } = await supabase().from("stock_moves").insert(rows);
  if (error) throw new Error(error.message);
}
export async function removeMove(id: string) {
  const { error } = await supabase().from("stock_moves").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

/** Reads a sales file: one product per line as name, quantity and an optional date (YYYY-MM-DD). Commas, semicolons or tabs. */
export function parseSalesFile(text: string, products: { id: string; name: string }[]): { matched: { product_id: string; name: string; qty: number; moved_on: string }[]; unmatched: string[] } {
  const byName = new Map(products.map((p) => [p.name.trim().toLowerCase(), p]));
  const today = new Date().toISOString().slice(0, 10);
  const matched: { product_id: string; name: string; qty: number; moved_on: string }[] = [];
  const unmatched: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const cells = line.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    const qty = Number((cells[1] ?? "").replace(/\s/g, ""));
    if (!cells[0] || !Number.isFinite(qty) || qty <= 0) continue; // header or blank
    const p = byName.get(cells[0].toLowerCase());
    if (!p) {
      unmatched.push(cells[0]);
      continue;
    }
    matched.push({ product_id: p.id, name: p.name, qty, moved_on: /^\d{4}-\d{2}-\d{2}$/.test(cells[2] ?? "") ? cells[2] : today });
  }
  return { matched, unmatched };
}

export interface Receivable {
  received_at: string | null;
  currency: string;
  estimate_total: number;
  lines: { name: string; units: number; estimate: number }[];
}
/** What a shipment would add to stock, from its saved calculation. */
export async function getReceivable(shipmentId: string): Promise<Receivable | null> {
  const { data, error } = await supabase().from("shipments").select("received_at,result_json,snapshot_json,landed_total").eq("id", shipmentId).maybeSingle();
  if (error) throw new Error(error.message);
  const r = data as { received_at: string | null; result_json: (ResultLines & { totals?: { landed: number } }) | null; snapshot_json: { dest_country?: keyof typeof COUNTRIES } | null; landed_total: number | null } | null;
  if (!r?.result_json?.lines?.length) return null;
  return {
    received_at: r.received_at,
    currency: COUNTRIES[r.snapshot_json?.dest_country ?? "MY"]?.currency ?? "MYR",
    estimate_total: Number(r.landed_total ?? r.result_json.totals?.landed ?? 0),
    lines: r.result_json.lines.map((l) => ({ name: l.name, units: l.units, estimate: l.per_unit.landed })),
  };
}
export async function receiveShipment(shipmentId: string, lines: { name: string; qty: number; unit_cost: number; estimate: number }[], currency: string, actualTotal: number) {
  const { error } = await supabase().rpc("receive_shipment", { p_shipment: shipmentId, p_lines: lines.map((l) => ({ name: l.name, qty: l.qty, unit_cost: l.unit_cost, estimate: String(l.estimate) })), p_currency: currency, p_actual_total: actualTotal });
  if (error) throw new Error(error.message);
}
