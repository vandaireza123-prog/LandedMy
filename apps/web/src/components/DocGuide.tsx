"use client";

/**
 * What each standard shipping document looks like and what it has to show, so nobody uploads the wrong paper.
 * Samples use invented details and carry an EXAMPLE mark. Documents a partner adds by hand have no guide.
 */
interface Guide {
  heading: string;
  ref: string;
  blocks: { label: string; lines: string[] }[];
  cols: string[];
  rows: string[][];
  footLeft: string;
  footRight: string;
  must: string[];
  who: { customer: string; partner: string };
  sentBack: string;
}

const SELLER = { label: "SELLER / SHIPPER", lines: ["Yarra Ridge Estate Pty Ltd", "12 Vineyard Rd, Healesville VIC 3777, Australia"] };
const BUYER = { label: "BUYER / CONSIGNEE", lines: ["Demo Imports Sdn Bhd", "Shah Alam, Selangor, Malaysia"] };

const GUIDES: Record<string, Guide> = {
  "commercial invoice": {
    heading: "COMMERCIAL INVOICE",
    ref: "No. INV-2026-0412 · 28 Nov 2026",
    blocks: [SELLER, BUYER, { label: "TERMS", lines: ["EXW Healesville · AUD", "Origin: Australia"] }],
    cols: ["Description · HS code", "Qty", "Unit", "Amount"],
    rows: [["Shiraz 2023, 750 ml, 14% · 2204.21", "12,000", "5.00", "60,000.00"]],
    footLeft: "Signed: T. Example, Export Manager",
    footRight: "Total AUD 60,000.00",
    must: [
      "Seller and buyer: full company names and addresses",
      "Invoice number and date",
      "Each product described clearly, with its HS code",
      "Quantity, unit price, line total and grand total",
      "Currency and price terms (EXW, FOB or CIF, with the place)",
      "Country of origin",
      "Supplier's signature or company stamp",
    ],
    who: { customer: "Your supplier. Ask for the final invoice, not the proforma.", partner: "The importer gets it from their supplier." },
    sentBack: "It is a proforma. The total does not match what was paid. The product description is too vague (\"goods\", \"samples\").",
  },
  "packing list": {
    heading: "PACKING LIST",
    ref: "For invoice INV-2026-0412 · 28 Nov 2026",
    blocks: [SELLER, BUYER, { label: "MARKS", lines: ["DEMO / PORT KLANG", "Pallets 1 to 17"] }],
    cols: ["Contents", "Cartons", "Net kg", "Gross kg"],
    rows: [["Shiraz 2023, 12 × 750 ml per carton", "1,000", "9,000", "13,500"]],
    footLeft: "17 pallets · 120 × 100 × 160 cm each",
    footRight: "Total 13,500 kg · 32.6 m³",
    must: [
      "The same seller, buyer and invoice number as the commercial invoice",
      "Number of cartons or pallets",
      "What is inside each carton",
      "Net weight and gross weight",
      "Carton or pallet sizes, or the total volume",
      "Marks and numbers written on the cartons",
    ],
    who: { customer: "Your supplier, together with the invoice. It needs no prices.", partner: "The importer gets it from their supplier." },
    sentBack: "Weights or carton counts do not match the invoice. Sizes are missing, so space cannot be booked.",
  },
  "bill of lading or air waybill": {
    heading: "BILL OF LADING",
    ref: "B/L No. EXMP1234567 · Shipped on board 6 Dec 2026",
    blocks: [SELLER, BUYER, { label: "NOTIFY PARTY", lines: ["Example Forwarder Sdn Bhd", "Shah Alam, Malaysia"] }],
    cols: ["Container · seal", "Packages", "Gross kg", "m³"],
    rows: [["EXMU 123456-7 · seal 004512 · 1 × 40' reefer", "17 pallets", "13,500", "32.6"]],
    footLeft: "MV Example Star, voyage 048N · Melbourne to Port Klang",
    footRight: "Freight prepaid",
    must: [
      "Bill of lading or air waybill number",
      "Shipper, consignee and notify party",
      "Vessel and voyage, or flight number",
      "Port of loading and port of discharge",
      "Container and seal numbers (sea freight)",
      "Number of packages, weight and volume",
      "Freight prepaid or collect, and the date shipped on board",
    ],
    who: { customer: "Your logistics partner uploads it once the cargo has left. You do not need to do anything.", partner: "The carrier issues it to you after departure." },
    sentBack: "The consignee name does not match the importer on the invoice. It is a draft, not the final copy.",
  },
  "customs declaration": {
    heading: "CUSTOMS DECLARATION",
    ref: "Declaration No. EX-2026-004512 · 30 Dec 2026",
    blocks: [{ label: "IMPORTER", lines: ["Demo Imports Sdn Bhd", "Reg. No. 000000-X"] }, { label: "CUSTOMS AGENT", lines: ["Example Forwarder Sdn Bhd"] }, { label: "STATION", lines: ["Port Klang", "B/L EXMP1234567"] }],
    cols: ["HS code · goods", "Value", "Duty", "Tax"],
    rows: [["2204.21 · wine in bottles", "0,000.00", "0,000.00", "0,000.00"]],
    footLeft: "Declared by the agent on the importer's behalf",
    footRight: "Total payable 0,000.00",
    must: [
      "Declaration number and date",
      "Importer's name and registration number",
      "The customs agent who lodged it",
      "HS code for every item",
      "Customs value of the goods",
      "Duty and tax worked out for each item",
      "Bill of lading or air waybill number, and the customs station",
    ],
    who: { customer: "Your logistics partner or their customs agent lodges it and uploads a copy. In Malaysia this is Customs Form No. 1 (K1).", partner: "You or your customs agent lodge it. In Malaysia this is Customs Form No. 1 (K1)." },
    sentBack: "HS codes differ from the invoice. The importer's name or registration number is wrong.",
  },
  "duty and tax payment receipt": {
    heading: "OFFICIAL RECEIPT",
    ref: "Receipt No. EX-R-778812 · 31 Dec 2026",
    blocks: [{ label: "RECEIVED FROM", lines: ["Demo Imports Sdn Bhd", "via Example Forwarder Sdn Bhd"] }, { label: "FOR DECLARATION", lines: ["EX-2026-004512"] }],
    cols: ["Payment", "", "", "Amount"],
    rows: [
      ["Import duty", "", "", "0,000.00"],
      ["Excise duty", "", "", "0,000.00"],
      ["Sales tax", "", "", "0,000.00"],
    ],
    footLeft: "Issued by the customs authority",
    footRight: "Total paid 0,000.00",
    must: [
      "Official receipt number and date",
      "The declaration number it pays",
      "Amounts split into import duty, excise and sales tax",
      "Total paid",
      "Who paid",
    ],
    who: { customer: "Your logistics partner uploads it after paying customs. Keep it: your accountant needs it.", partner: "Customs issues it when the duty and tax are paid." },
    sentBack: "It is a bank transfer slip, not the customs receipt. The declaration number is missing.",
  },
  "proof of delivery": {
    heading: "DELIVERY ORDER",
    ref: "D/O No. EX-DO-3391 · 4 Jan 2027, 10:40",
    blocks: [{ label: "DELIVERED TO", lines: ["Demo Imports Sdn Bhd", "Shah Alam, Selangor, Malaysia"] }, { label: "CARRIER", lines: ["Example Forwarder Sdn Bhd", "Lorry EXA 1234"] }],
    cols: ["Goods", "", "Sent", "Received"],
    rows: [["Pallets of wine, shipment CV-0000", "", "17", "17"]],
    footLeft: "Received in good order: A. Example (signature, company stamp)",
    footRight: "No damage noted",
    must: [
      "Delivery order number",
      "Delivery address",
      "Date and time of delivery",
      "Number of packages delivered",
      "Receiver's name, signature and company stamp",
      "Any damage or shortage, written on it at handover",
    ],
    who: { customer: "Your logistics partner uploads it after delivery. Before you sign, count the packages and write any damage on it.", partner: "Your driver gets it signed at handover." },
    sentBack: "No signature or stamp. The number of packages received is not filled in.",
  },
};

export const hasGuide = (title: string) => title.trim().toLowerCase() in GUIDES;

export function DocGuide({ title, as }: { title: string; as: "customer" | "partner" }) {
  const g = GUIDES[title.trim().toLowerCase()];
  if (!g) return null;
  return (
    <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-line-2 pt-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div>
        <div className="relative overflow-hidden rounded-[6px] border border-line bg-white p-3.5 text-[10px] leading-[1.35] text-ink shadow-[0_2px_8px_rgba(28,43,39,0.08)]" aria-label={`Example of a ${title.toLowerCase()} with invented details`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <div className="text-[12px] font-bold tracking-wide">{g.heading}</div>
            <div className="text-muted">{g.ref}</div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-line-2 pt-2">
            {g.blocks.map((b) => (
              <div key={b.label} className="min-w-0">
                <div className="font-semibold text-muted">{b.label}</div>
                {b.lines.map((l, i) => (
                  <div key={l} className={i ? "text-muted" : ""}>{l}</div>
                ))}
              </div>
            ))}
          </div>
          <div className="mt-2 rounded-[3px] border border-line-2">
            <div className="flex gap-2 bg-ground px-1.5 py-1 font-semibold text-muted">
              {g.cols.map((c, i) => (
                <div key={i} className={i ? "w-[52px] shrink-0 text-end" : "min-w-0 flex-1"}>{c}</div>
              ))}
            </div>
            {g.rows.map((r, j) => (
              <div key={j} className="flex gap-2 px-1.5 py-1">
                {r.map((c, i) => (
                  <div key={i} className={i ? "w-[52px] shrink-0 text-end" : "min-w-0 flex-1"}>{c}</div>
                ))}
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-end justify-between gap-3">
            <div className="min-w-0 text-muted">{g.footLeft}</div>
            <div className="shrink-0 text-[11px] font-bold">{g.footRight}</div>
          </div>
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
            <span className="-rotate-[14deg] text-[34px] font-bold tracking-[0.12em] text-[#B4690E]/15">EXAMPLE</span>
          </div>
        </div>
        <p className="mt-2 text-[11.5px] leading-snug text-muted">Example with invented details. The real one will look different; what matters is that it shows everything in the list.</p>
      </div>
      <div className="flex flex-col gap-2.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-teal">It must show</div>
        <ul className="flex flex-col gap-1.5 text-[13px] leading-snug">
          {g.must.map((m) => (
            <li key={m} className="flex gap-2">
              <span className="font-bold text-teal" aria-hidden="true">✓</span>
              <span>{m}</span>
            </li>
          ))}
        </ul>
        <div className="rounded-[10px] bg-ground px-3 py-2.5 text-[12.5px] leading-snug">
          <div className="font-semibold">{as === "customer" ? "Who gives you this" : "Where it comes from"}</div>
          <div className="text-muted">{g.who[as]}</div>
        </div>
        <div className="rounded-[10px] bg-amber-tint px-3 py-2.5 text-[12.5px] leading-snug text-amber">
          <div className="font-semibold">Why it gets sent back</div>
          <div>{g.sentBack}</div>
        </div>
      </div>
    </div>
  );
}
