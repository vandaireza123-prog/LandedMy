"use client";
import type { AppState } from "@/lib/state";
import { freightFor } from "@/lib/freight";
import { Card, rm } from "./ui";
import { useT } from "@/lib/i18n";

export function QuoteGap({ state }: { state: AppState }) {
  const t = useT();
  const est = freightFor(state);
  const bench = est.ok ? est : null;
  const quote = state.forwarder_quote;
  const gapPct = bench && quote > 0 ? (quote > bench.high ? ((quote - bench.high) / bench.high) * 100 : quote < bench.low ? ((quote - bench.low) / bench.low) * 100 : 0) : 0;
  return (
    <Card>
      <div className="text-sm font-semibold">{t("Freight check")}</div>
      {state.incoterm === "CIF" ? (
        <p className="mt-1 text-[13px] text-muted">Your price is CIF, so freight is inside the supplier price. Ask them to split it out and you'll know whether their shipping line is fair.</p>
      ) : quote > 0 && bench ? (
        <div className="mt-2">
          <div className="flex justify-between text-[13px]">
            <span className="text-muted">Your forwarder</span>
            <span className="font-semibold">
              {state.currency} {rm(quote, 0)}
            </span>
          </div>
          <div className="flex justify-between text-[13px]">
            <span className="text-muted">Our estimate{bench.tier === "rough" ? " (rough)" : ""}</span>
            <span>
              {bench.currency} {rm(bench.low, 0)}–{rm(bench.high, 0)}
            </span>
          </div>
          <div className={`mt-2 rounded-lg px-3 py-2 text-[13px] font-semibold ${gapPct > 15 ? "bg-amber-tint text-amber" : "bg-teal-tint text-teal"}`}>
            {gapPct > 10
              ? `${Math.round(gapPct)}% above the top of our range — worth getting a second quote.`
              : gapPct < -10
                ? `${Math.round(-gapPct)}% below the bottom of our range — good price, check what's excluded.`
                : "Within the normal range for this route."}
          </div>
        </div>
      ) : (
        <p className="mt-1 text-[13px] text-muted">
          {bench ? "Enter your forwarder's quote on the previous step and we'll tell you if it's fair." : "No freight estimate for this mode. Ask for real quotes above."}
        </p>
      )}

    </Card>
  );
}
