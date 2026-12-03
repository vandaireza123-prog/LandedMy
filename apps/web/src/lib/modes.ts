/**
 * Shipping-mode suggestions from what is in the shipment. A container is full when EITHER its floor space
 * (pallets / volume) OR its weight limit is reached, whichever comes first — palletised drinks run out of floor
 * long before they reach the payload. Rules of thumb only — the user picks.
 */
import { MODES, type Equipment } from "./lanes";
import type { ProductRow } from "./shipment";
import { uomOf } from "./quantity";

export interface ModeSuggestion {
  mode: Equipment;
  why: string;
  /** How many of the mode's unit (pallets for LCL, containers for full containers) this shipment needs. */
  count?: number;
}

/** Standard 1.2 × 1.0 m pallets on the floor, single-stacked (drinks pallets are not stacked), and a safe payload in kg. */
export const BOX_CAPACITY: Partial<Record<Equipment, { pallets: number; kg: number }>> = {
  "20dc": { pallets: 10, kg: 21000 },
  "20rf": { pallets: 10, kg: 20000 },
  "20ot": { pallets: 10, kg: 21000 },
  "40dc": { pallets: 20, kg: 26000 },
  "40hc": { pallets: 20, kg: 26000 },
  "40rf": { pallets: 20, kg: 26000 },
  "40ot": { pallets: 20, kg: 26000 },
  "45hc": { pallets: 24, kg: 26000 },
};
/** Litres of bottled or canned drink on one pallet (about 60 cases of 12 × 750 ml). */
const LITRES_PER_PALLET = 540;
/** From about this many pallets a full 20' usually costs less than paying per pallet in a shared container. */
const LCL_MAX_PALLETS = 5;

/** Pallets the drinks in the shipment occupy; null when there are no drinks or a non-drink line makes it unknowable. */
export function drinkPallets(products: ProductRow[]): number | null {
  if (!products.length || products.some((p) => p.category === "general")) return null;
  let pallets = 0;
  for (const p of products) {
    const perPallet = p.cases_per_pallet && p.cases_per_pallet > 0 ? p.cases_per_pallet : LITRES_PER_PALLET / Math.max(0.1, (p.volume_ml / 1000) * p.units_per_case);
    pallets += p.cases / perPallet;
  }
  return pallets > 0 ? Math.ceil(pallets - 1e-9) : null;
}

/** Containers of this type needed for the load: the greater of the floor-space count and the weight count. */
export function containersNeeded(mode: Equipment, pallets: number | null, kg: number | null): number | null {
  const cap = BOX_CAPACITY[mode];
  if (!cap || (pallets == null && kg == null)) return null;
  return Math.max(1, pallets != null ? Math.ceil(pallets / cap.pallets) : 1, kg != null ? Math.ceil(kg / cap.kg) : 1);
}

/** Why the chosen mode and count cannot carry the load, or null when it fits (or cannot be judged). */
export function fitWarning(mode: Equipment, count: number, pallets: number | null, kg: number | null): string | null {
  const cap = BOX_CAPACITY[mode];
  const need = containersNeeded(mode, pallets, kg);
  if (!cap || need == null || count >= need) return null;
  const label = MODES[mode].label;
  const byFloor = pallets != null && Math.ceil(pallets / cap.pallets) >= need;
  const reason = byFloor
    ? `about ${pallets} pallets, and a ${label} holds ${cap.pallets}`
    : `${Math.round(kg ?? 0).toLocaleString()} kg, and a ${label} carries about ${cap.kg.toLocaleString()} kg`;
  return `This load does not fit in ${count} × ${label}: ${reason}. It needs ${need}.`;
}

function drinkSuggestions(pallets: number, kg: number | null, wine: boolean): ModeSuggestion[] {
  const small: Equipment = wine ? "20rf" : "20dc";
  const large: Equipment = wine ? "40rf" : "40dc";
  const largeAlt: Equipment = wine ? "40hc" : "40hc";
  const reefer = wine ? " Wine is safest in a reefer in hot months; a dry container is cheaper in cool seasons." : "";
  const nSmall = containersNeeded(small, pallets, kg)!;
  if (pallets <= LCL_MAX_PALLETS) return [
    { mode: "pallet", count: pallets, why: `About ${pallets} pallet${pallets === 1 ? "" : "s"}: a shared container (LCL) is cheapest until a full 20' pays off at around 6 pallets.${reefer}` },
    { mode: small, count: 1, why: "" },
  ];
  if (nSmall === 1) return [
    { mode: small, count: 1, why: `About ${pallets} pallets: a 20' holds 10 on the floor, so one full container is usually cheaper than paying per pallet.${reefer}` },
    { mode: "pallet", count: pallets, why: "" },
  ];
  const nLarge = containersNeeded(large, pallets, kg)!;
  const weightBound = kg != null && Math.ceil(kg / BOX_CAPACITY[large]!.kg) > Math.ceil(pallets / BOX_CAPACITY[large]!.pallets);
  const limit = weightBound
    ? `the weight (${Math.round(kg!).toLocaleString()} kg) is the limit here, at about 26 tonnes per 40'`
    : `floor space runs out before weight: a 20' holds 10 pallets and a 40' holds 20, although both can carry over 20 tonnes`;
  return [
    { mode: large, count: nLarge, why: `About ${pallets} pallets — ${limit}. That is ${nLarge} × 40' (or ${nSmall} × 20').${reefer}` },
    { mode: largeAlt, count: containersNeeded(largeAlt, pallets, kg)!, why: "" },
  ];
}

export function suggestModes(products: ProductRow[], kg: number | null): ModeSuggestion[] {
  if (!products.length) return [];
  const ch = (p: ProductRow) => (p.hs6 ?? "").slice(0, 4);
  const aircraft = products.some((p) => ["8801", "8802"].includes(ch(p)));
  const vehicles = products.some((p) => ["8701", "8702", "8703", "8704", "8705", "8711", "8429", "8430"].includes(ch(p)));
  const drinks = products.some((p) => p.category !== "general");
  const wine = products.some((p) => p.category === "still_wine" || p.category === "sparkling");
  const bulkLitres = products.filter((p) => p.category === "general" && uomOf(p) === "litre").reduce((a, p) => a + p.cases, 0);
  const big = products.some((p) => ["8807", "8411", "8429", "8430", "8905"].includes(ch(p)) && (p.weight_per_uom ?? 0) > 1000);

  if (aircraft) return [
    { mode: "ferry", why: "Complete aircraft are usually ferried; helicopters and light aircraft also travel in a 40' HC or on a flat rack with rotors or wings removed." },
    { mode: "40fr", why: "" },
    { mode: "40hc", why: "" },
  ];
  if (vehicles) return [
    { mode: "roro", why: "Vehicles and self-propelled machinery usually go roll-on/roll-off; smaller ones fit a 40' HC." },
    { mode: "40hc", why: "" },
  ];
  if (bulkLitres >= 15000) return [
    { mode: "isotank", why: "An ISO tank holds about 20,000–26,000 litres of non-hazardous liquid." },
    { mode: "20dc", why: "" },
  ];
  if (big) return [
    { mode: "40fr", why: "Heavy or oversize items over a tonne each usually travel on a flat rack or as breakbulk." },
    { mode: "breakbulk", why: "" },
  ];
  const pallets = drinkPallets(products);
  if (pallets != null) return drinkSuggestions(pallets, kg, wine);
  if (drinks) return [
    { mode: "pallet", why: "Drinks move on pallets: shared container (LCL) up to about 5 pallets, a 20' for up to 10, a 40' for up to 20. Count your pallets, not only the weight." },
    { mode: wine ? "20rf" : "20dc", why: "" },
  ];
  // Non-drink goods: only the weight is known, so say so — light, bulky goods fill a container long before its weight limit.
  const byWeight = " This is by weight only: bulky goods fill the space first (a 20' is about 10 pallets or 28 m³ usable, a 40' about 20 pallets or 58 m³).";
  if (kg == null) return [
    { mode: "air", why: "Add a weight per item on step 1 for a better suggestion." },
    { mode: "pallet", why: "" },
  ];
  if (kg <= 30) return [{ mode: "express", why: "Under about 30 kg, express courier is usually cheapest door to door." }, { mode: "post", why: "" }];
  if (kg <= 500) return [{ mode: "air", why: "Up to about 500 kg, air cargo is quick and often close in price to sea once port charges are added." }, { mode: "pallet", why: "" }];
  if (kg <= 8000) return [{ mode: "pallet", why: "Between about 0.5 and 8 tonnes, a shared container (LCL) is usually cheapest; air if it is urgent." + byWeight }, { mode: "air", why: "" }];
  if (kg <= 21000) return [{ mode: "20dc", count: 1, why: "A 20' container carries up to about 21 tonnes." + byWeight }, { mode: "40hc", count: 1, why: "" }];
  const n = containersNeeded("40hc", null, kg)!;
  return [{ mode: "40hc", count: n, why: `Over about 21 tonnes, use 40' containers (around 26 tonnes each): ${n} for this weight.` + byWeight }, { mode: "breakbulk", why: "" }];
}
