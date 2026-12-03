"use client";
import type { ShipmentResult } from "@landedmy/engine";
import { supabase } from "./supabase";
import type { AppState, ProductRow } from "./state";
import { COUNTRIES } from "./country";
import { engineQuantity } from "./quantity";

export interface Supplier {
  id: string;
  name: string;
  country: string | null;
  currency: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
}
export interface MyProduct {
  id: string;
  supplier_id: string | null;
  name: string;
  hs_code: string | null;
  hs_check: boolean;
  unit_label: string | null;
  spec_json: ProductRow | null;
  buy_price: number | null;
  buy_currency: string | null;
  landed_cost: number | null;
  landed_currency: string | null;
  last_shipment_id: string | null;
  last_calculated_at: string | null;
}
export interface Payment {
  id: string;
  shipment_id: string | null;
  supplier_id: string | null;
  kind: "factory" | "freight" | "customs" | "local" | "other";
  label: string;
  payee: string | null;
  amount: number;
  currency: string;
  due_on: string | null;
  status: "pending" | "paid";
  paid_on: string | null;
  proof_path: string | null;
  proof_name: string | null;
  source: "manual" | "invoice";
}
export const KIND_LABEL: Record<Payment["kind"], string> = { factory: "Factory or supplier", freight: "Shipping", customs: "Customs duty and tax", local: "Local charges", other: "Other" };

const ok = <T,>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(/duplicate key/.test(r.error.message) ? "That name is already in your list." : r.error.message);
  return r.data as T;
};

// ---- suppliers ----
export async function listSuppliers(): Promise<Supplier[]> {
  return ok(await supabase().from("suppliers").select("id,name,country,currency,contact_name,contact_email,contact_phone").order("name")) ?? [];
}
export async function addSupplier(s: { name: string; country?: string; currency?: string; contact_name?: string; contact_email?: string; contact_phone?: string }): Promise<Supplier> {
  const row = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, typeof v === "string" && v.trim() === "" ? null : typeof v === "string" ? v.trim() : v]));
  return ok(await supabase().from("suppliers").insert(row).select("id,name,country,currency,contact_name,contact_email,contact_phone").single());
}
export async function removeSupplier(id: string) {
  ok(await supabase().from("suppliers").delete().eq("id", id));
}

// ---- products ----
const P_COLS = "id,supplier_id,name,hs_code,hs_check,unit_label,spec_json,buy_price,buy_currency,landed_cost,landed_currency,last_shipment_id,last_calculated_at";
export async function listProducts(): Promise<MyProduct[]> {
  const rows = ok(await supabase().from("my_products").select(P_COLS).order("name")) as MyProduct[] | null;
  return (rows ?? []).map((p) => ({ ...p, buy_price: p.buy_price == null ? null : Number(p.buy_price), landed_cost: p.landed_cost == null ? null : Number(p.landed_cost) }));
}
export async function addProduct(p: { name: string; hs_code: string; supplier_id: string | null; buy_price: number | null; buy_currency: string | null }) {
  ok(await supabase().from("my_products").insert({ ...p, name: p.name.trim(), hs_code: p.hs_code.trim() || null }));
}
export async function setProductSupplier(id: string, supplierId: string | null) {
  ok(await supabase().from("my_products").update({ supplier_id: supplierId, updated_at: new Date().toISOString() }).eq("id", id));
}
export async function removeProduct(id: string) {
  ok(await supabase().from("my_products").delete().eq("id", id));
}

/**
 * Keeps "My products" up to date from a saved calculation: every product in it is added, or refreshed with
 * the latest buy price and landed cost per unit. Never throws: saving the shipment matters more.
 */
export async function syncProducts(state: AppState, result: ShipmentResult, shipmentId: string): Promise<void> {
  try {
    const sb = supabase();
    const { data: u } = await sb.auth.getUser();
    if (!u.user) return;
    const existing = (ok(await sb.from("my_products").select("id,name")) as { id: string; name: string }[] | null) ?? [];
    const byName = new Map(existing.map((p) => [p.name.trim().toLowerCase(), p.id]));
    const destCurrency = COUNTRIES[state.dest_country]?.currency ?? null;
    const now = new Date().toISOString();
    for (const p of state.products) {
      const name = p.name?.trim();
      if (!name) continue;
      const line = result.lines.find((l) => l.id === p.id);
      const general = p.category === "general";
      const row = {
        name,
        hs_code: p.hs6 || p.hs_code || null,
        hs_check: !!p.code_check || !p.hs_confirmed,
        unit_label: general ? engineQuantity(p).unit_label : `${p.volume_ml} ml`,
        spec_json: p,
        buy_price: general ? engineQuantity(p).unit_cost : p.unit_cost,
        buy_currency: state.currency,
        landed_cost: line ? Math.round(line.per_unit.landed * 100) / 100 : null,
        landed_currency: destCurrency,
        last_shipment_id: shipmentId,
        last_calculated_at: now,
        updated_at: now,
      };
      const id = byName.get(name.toLowerCase());
      if (id) await sb.from("my_products").update(row).eq("id", id);
      else await sb.from("my_products").insert(row);
    }
  } catch {
    /* the product list is a convenience; never block a save on it */
  }
}

/** Starts a new calculation with these saved products and opens the calculator on the products step. */
export function calculateWith(products: MyProduct[]) {
  const rows = products.filter((p) => p.spec_json).map((p) => ({ ...(p.spec_json as ProductRow), id: crypto.randomUUID() }));
  const KEY = "landedmy:v1";
  let state: Record<string, unknown> = {};
  try {
    state = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    /* start clean */
  }
  const next = { ...state, products: rows, step: 1, saved_id: undefined, saved_name: undefined, forwarder_quote: 0 };
  if (rows.length === 0 && products[0]) (next as Record<string, unknown>).search_q = products[0].name;
  localStorage.setItem(KEY, JSON.stringify(next));
  window.location.href = "/calc/";
}

// ---- payments ----
const PAY_COLS = "id,shipment_id,supplier_id,kind,label,payee,amount,currency,due_on,status,paid_on,proof_path,proof_name,source";
export async function listPayments(): Promise<Payment[]> {
  const rows = ok(await supabase().from("payments").select(PAY_COLS).order("due_on", { ascending: true, nullsFirst: false }).limit(1000)) as Payment[] | null;
  return (rows ?? []).map((p) => ({ ...p, amount: Number(p.amount) }));
}
export async function addPayment(p: { shipment_id: string | null; supplier_id: string | null; kind: Payment["kind"]; label: string; payee: string | null; amount: number; currency: string; due_on: string | null }) {
  ok(await supabase().from("payments").insert(p));
}
export async function markPaid(id: string, proof: File | null) {
  const sb = supabase();
  let patch: Record<string, unknown> = { status: "paid", paid_on: new Date().toISOString().slice(0, 10) };
  if (proof) {
    if (proof.size > 10 * 1024 * 1024) throw new Error("That file is over 10 MB.");
    const { data: u } = await sb.auth.getUser();
    if (!u.user) throw new Error("Sign in first");
    const safe = proof.name.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "proof";
    const path = `${u.user.id}/${crypto.randomUUID()}-${safe}`;
    const up = await sb.storage.from("account-files").upload(path, proof, { contentType: proof.type || undefined });
    if (up.error) throw new Error(/mime|type/i.test(up.error.message) ? "Attach a PDF or an image." : up.error.message);
    patch = { ...patch, proof_path: path, proof_name: proof.name };
  }
  ok(await sb.from("payments").update(patch).eq("id", id));
}
export async function markUnpaid(id: string) {
  ok(await supabase().from("payments").update({ status: "pending", paid_on: null }).eq("id", id));
}
export async function removePayment(id: string) {
  ok(await supabase().from("payments").delete().eq("id", id));
}
export async function proofUrl(path: string): Promise<string> {
  const { data, error } = await supabase().storage.from("account-files").createSignedUrl(path, 300);
  if (error || !data) throw new Error(error?.message ?? "Could not open the file");
  return data.signedUrl;
}

/** "AUD 42,000 and USD 1,860" from a list of amounts in mixed currencies. No conversion: each currency is added up on its own. */
export function sumByCurrency(rows: { amount: number; currency: string }[]): string {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.currency, (m.get(r.currency) ?? 0) + r.amount);
  const parts = [...m.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${new Intl.NumberFormat("en", { maximumFractionDigits: 0 }).format(n)}`);
  if (parts.length === 0) return "";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export async function setShipmentOwn(shipmentId: string, patch: { supplier_id?: string | null; own_status?: string | null }) {
  ok(await supabase().from("shipments").update(patch).eq("id", shipmentId));
}
