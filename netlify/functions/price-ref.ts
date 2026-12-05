/**
 * GET /.netlify/functions/price-ref?hs=220421&origin=AU
 *
 * A rough "factory gate" price for a product category from one origin country: the average price exporters
 * declared to customs (FOB value ÷ quantity), from UN Comtrade's public preview API. It is an average for the
 * whole HS-6 category, not for one product, so the UI must show it as a range with that caveat.
 *
 * Returns { ok, hs6, origin, year, unit, typical, low, high, per_kg, partners, source } in USD, or { ok:false, reason }.
 * `low`/`high` are the trade-weighted 25th and 75th percentile of the price to each destination market.
 */
import type { Context } from "@netlify/functions";

const API = "https://comtradeapi.un.org/public/v1/preview/C/A/HS";
const REPORTERS = "https://comtradeapi.un.org/files/v1/app/reference/Reporters.json";
/** Comtrade quantity unit codes we can show as a price "per …". */
const UNITS: Record<number, string> = { 2: "m²", 4: "m", 5: "item", 6: "pair", 7: "litre", 8: "kg", 9: "1,000 items", 11: "dozen", 12: "m³", 13: "carat" };

interface Row { partnerCode: number; partner2Code: number; motCode: number; customsCode: string; qtyUnitCode: number; qty: number | null; netWgt: number | null; fobvalue: number | null; primaryValue: number | null }

let reporters: Record<string, number> | null = null;
async function reporterCode(iso2: string): Promise<number | null> {
  if (!reporters) {
    const r = await fetch(REPORTERS);
    if (!r.ok) throw new Error(`reporters ${r.status}`);
    const j = (await r.json()) as { results: { reporterCode: number; reporterCodeIsoAlpha2: string | null; entryExpiredDate?: string; isGroup?: boolean }[] };
    reporters = {};
    for (const e of j.results) if (e.reporterCodeIsoAlpha2 && !e.entryExpiredDate && !e.isGroup) reporters[e.reporterCodeIsoAlpha2] = e.reporterCode;
  }
  return reporters[iso2] ?? null;
}

const sig = (n: number) => Number(n.toPrecision(3));

/** Trade-weighted percentile of a unit price across destination markets. */
function pct(points: { price: number; w: number }[], p: number): number {
  const s = [...points].sort((a, b) => a.price - b.price);
  const total = s.reduce((a, x) => a + x.w, 0);
  let run = 0;
  for (const x of s) {
    run += x.w;
    if (run >= total * p) return x.price;
  }
  return s[s.length - 1].price;
}

export default async (req: Request, _ctx: Context) => {
  const url = new URL(req.url);
  const hs6 = (url.searchParams.get("hs") ?? "").replace(/\D/g, "").slice(0, 6);
  const origin = (url.searchParams.get("origin") ?? "").toUpperCase().slice(0, 2);
  const json = (body: unknown, ttl: number) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": `public, max-age=${Math.min(ttl, 86400)}`, "netlify-cdn-cache-control": `public, durable, s-maxage=${ttl}` } });
  if (hs6.length !== 6 || !/^[A-Z]{2}$/.test(origin)) return json({ ok: false, reason: "bad_request" }, 3600);

  try {
    const rep = await reporterCode(origin);
    if (!rep) return json({ ok: false, reason: "no_country" }, 86400 * 7);
    const last = new Date().getUTCFullYear() - 1;
    for (const year of [last, last - 1, last - 2]) {
      const r = await fetch(`${API}?reporterCode=${rep}&period=${year}&cmdCode=${hs6}&flowCode=X`);
      if (r.status === 429) return json({ ok: false, reason: "busy" }, 120);
      if (!r.ok) throw new Error(`comtrade ${r.status}`);
      const rows = ((await r.json()) as { data: Row[] }).data.filter((x) => x.partner2Code === 0 && x.motCode === 0 && x.customsCode === "C00");
      const value = (x: Row) => x.fobvalue ?? x.primaryValue ?? 0;
      const world = rows.find((x) => x.partnerCode === 0);
      if (!world || value(world) <= 0) continue;
      const unit = UNITS[world.qtyUnitCode];
      const useQty = !!unit && (world.qty ?? 0) > 0;
      const amount = (x: Row) => (useQty ? (x.qtyUnitCode === world.qtyUnitCode ? (x.qty ?? 0) : 0) : (x.netWgt ?? 0));
      if (amount(world) <= 0) continue;
      const points = rows.filter((x) => x.partnerCode !== 0 && value(x) > 0 && amount(x) > 0).map((x) => ({ price: value(x) / amount(x), w: value(x) }));
      const typical = value(world) / amount(world);
      const spread = points.length >= 4;
      return json(
        {
          ok: true,
          hs6,
          origin,
          year,
          unit: useQty ? unit : "kg",
          typical: sig(typical),
          low: sig(spread ? Math.min(pct(points, 0.25), typical) : typical * 0.7),
          high: sig(spread ? Math.max(pct(points, 0.75), typical) : typical * 1.4),
          spread_from: spread ? "markets" : "rule",
          per_kg: (world.netWgt ?? 0) > 0 ? sig(value(world) / (world.netWgt as number)) : null,
          partners: points.length,
          source: `UN Comtrade, ${year} exports, average declared FOB price`,
        },
        86400 * 30,
      );
    }
    return json({ ok: false, reason: "no_data" }, 86400 * 7);
  } catch (e) {
    return json({ ok: false, reason: "unavailable", detail: e instanceof Error ? e.message : "" }, 300);
  }
};
