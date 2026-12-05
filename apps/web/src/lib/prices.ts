"use client";
import { supabase } from "./supabase";
import type { AppState } from "./state";
import { engineQuantity } from "./quantity";

/**
 * Keeps the supplier prices typed into a calculation, with no account or contact detail attached, so Costavora can
 * build its own typical price per product. Sent once per distinct calculation; failures are silent by design.
 */
export function logPrices(state: AppState): void {
  try {
    const items = state.products
      .map((p) => {
        const hs6 = (p.category === "general" ? p.hs6 || p.hs_code : p.hs_code || "").replace(/\D/g, "").slice(0, 6);
        if (p.category === "general") {
          const q = engineQuantity(p);
          return { hs6, name: p.name, price: Number(q.unit_cost.toFixed(4)), unit: q.unit_label, qty: q.units_per_case * q.cases };
        }
        return { hs6, name: p.name, price: p.unit_cost, unit: `${p.volume_ml} ml`, qty: p.units_per_case * p.cases };
      })
      .filter((i) => i.hs6.length === 6 && i.price > 0);
    if (!items.length) return;
    const key = JSON.stringify([state.origin_iso, state.currency, items.map((i) => [i.hs6, i.name, i.price])]);
    if (sessionStorage.getItem("cv:prices") === key) return;
    sessionStorage.setItem("cv:prices", key);
    void supabase().rpc("log_prices", { p_origin: state.origin_iso, p_dest: state.dest_country, p_currency: state.currency, p_incoterm: state.incoterm, p_items: items }).then(() => {}, () => {});
  } catch {
    /* storage or network unavailable */
  }
}

export interface PriceRef { ok: boolean; hs6?: string; origin?: string; year?: number; unit?: string; typical?: number; low?: number; high?: number; per_kg?: number | null; partners?: number; source?: string; reason?: string }
/** Typical export price for a product category from one country, in USD. */
export async function priceRef(hs: string, originIso: string): Promise<PriceRef> {
  const hs6 = hs.replace(/\D/g, "").slice(0, 6);
  if (hs6.length !== 6) return { ok: false, reason: "bad_request" };
  try {
    const r = await fetch(`/.netlify/functions/price-ref?hs=${hs6}&origin=${originIso}`);
    return (await r.json()) as PriceRef;
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
