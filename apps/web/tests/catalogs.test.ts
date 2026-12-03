import { describe, expect, it } from "vitest";
import { CATALOGS, loadCatalog, searchCatalogs } from "../src/lib/hs/catalogs";
import hs6 from "../src/lib/hs/hs6.json";

const known = new Set((hs6 as unknown as { subheadings: [string, string][] }).subheadings.map((r) => r[0]));
const UOMS = ["piece", "set", "pair", "box", "kg", "litre", "metre"];

describe("product catalogues", () => {
  it("every item has a real HS 2022 six-digit code, a confidence flag and a valid unit", async () => {
    for (const id of Object.keys(CATALOGS)) {
      const cat = await loadCatalog(id);
      expect(cat._meta.id).toBe(id);
      const names = new Set<string>();
      for (const g of cat.groups)
        for (const i of g.items) {
          expect(known.has(i.hs), `${id}: ${i.n} → ${i.hs}`).toBe(true);
          expect(["high", "check"]).toContain(i.c);
          if (i.c === "check" && id !== "aviation") expect(i.note, `${id}: ${i.n} needs a note`).toBeTruthy();
          if (i.u) expect(UOMS).toContain(i.u);
          expect(names.has(i.n), `${id}: duplicate ${i.n}`).toBe(false);
          names.add(i.n);
        }
    }
  });
  const top = async (q: string) => (await searchCatalogs(q, 4))[0]?.item.hs;
  it("finds everyday products by the words importers use", async () => {
    expect(await top("smartphone")).toBe("851713");
    expect(await top("power bank")).toBe("850760");
    expect(await top("laptop")).toBe("847130");
    expect(await top("air fryer")).toBe("851660");
    expect(await top("hoodie")).toBe("611020");
    expect(await top("tudung")).toBe("621430");
    expect(await top("flip-flops")).toBe("640220");
    expect(await top("school bag")).toBe("420292");
    expect(await top("swashplate")).toMatch(/^88/);
    expect(await top("sofa")).toBe("940161");
    expect(await top("wardrobe")).toBe("940350");
    expect(await top("shampoo")).toBe("330510");
    expect(await top("lipstick")).toBe("330410");
    expect(await top("brake pad")).toBe("870830");
    expect(await top("spark plug")).toBe("851110");
    expect(await top("instant noodles")).toBe("190230");
    expect(await top("olive oil")).toBe("150920");
  });
});
