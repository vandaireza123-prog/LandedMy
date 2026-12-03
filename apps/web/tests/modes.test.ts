import { describe, expect, it } from "vitest";
import { containersNeeded, drinkPallets, fitWarning, suggestModes } from "../src/lib/modes";
import type { ProductRow } from "../src/lib/shipment";

const wine = (cases: number, extra: Partial<ProductRow> = {}): ProductRow =>
  ({ id: "w", name: "Red wine", hs_code: "2204.21.11", category: "still_wine", hs_confirmed: true, volume_ml: 750, abv: 13, units_per_case: 12, cases, unit_cost: 5, ...extra }) as ProductRow;
const kgOf = (cases: number) => cases * 9 * 1.5;

describe("mode suggestions respect floor space as well as weight", () => {
  it("13.5 t of wine is 17 pallets: one 40' reefer, never a single 20'", () => {
    const p = [wine(1000)];
    expect(kgOf(1000)).toBe(13500);
    expect(drinkPallets(p)).toBe(17);
    const s = suggestModes(p, 13500);
    expect(s[0]).toMatchObject({ mode: "40rf", count: 1 });
    expect(s.map((x) => x.mode)).not.toContain("20rf");
    expect(s.map((x) => x.mode)).not.toContain("pallet");
    expect(containersNeeded("20dc", 17, 13500)).toBe(2);
    expect(fitWarning("20dc", 1, 17, 13500)).toMatch(/needs 2/);
    expect(fitWarning("40rf", 1, 17, 13500)).toBeNull();
  });
  it("3 pallets go LCL, 10 pallets fill one 20', 20 pallets fill one 40', 21 need two", () => {
    expect(suggestModes([wine(180)], kgOf(180))[0]).toMatchObject({ mode: "pallet", count: 3 });
    expect(suggestModes([wine(600)], kgOf(600))[0]).toMatchObject({ mode: "20rf", count: 1 });
    expect(suggestModes([wine(1200)], kgOf(1200))[0]).toMatchObject({ mode: "40rf", count: 1 });
    expect(suggestModes([wine(1260)], kgOf(1260))[0]).toMatchObject({ mode: "40rf", count: 2 });
  });
  it("uses the user's own cases per pallet when given", () => {
    expect(drinkPallets([wine(1000, { cases_per_pallet: 100 })])).toBe(10);
  });
  it("weight still binds for dense loads", () => {
    expect(containersNeeded("40hc", 10, 60000)).toBe(3);
  });
});
