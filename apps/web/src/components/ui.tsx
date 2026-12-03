"use client";
import type { ReactNode } from "react";
import { Wordmark } from "./site/Brand";
import { LANGS, isRtl, useT, type Lang } from "@/lib/i18n";

export function Shell({ children, right, onLang, lang, onAccount, signedIn, wide, active = "calc", partner, hq }: { children: ReactNode; right?: ReactNode; onLang?: (l: Lang) => void; lang?: Lang; onAccount?: () => void; signedIn?: boolean; wide?: boolean; active?: "calc" | "shipments" | "products" | "payments" | "stock" | "partner" | "hq"; partner?: boolean; hq?: boolean }) {
  const t = useT();
  const langSelect = (cls: string) =>
    onLang && (
      <select value={lang ?? "en"} onChange={(e) => onLang(e.target.value as Lang)} className={cls} aria-label="Language">
        {LANGS.map((l) => (
          <option key={l.code} value={l.code}>
            {l.native}
          </option>
        ))}
      </select>
    );
  return (
    <div className="min-h-dvh bg-ground lg:flex" dir={lang && isRtl(lang) ? "rtl" : "ltr"} lang={lang ?? "en"}>
      {/* Desktop: the app sidebar. Phones keep the compact header below. */}
      <aside className="sticky top-0 hidden h-dvh w-[232px] shrink-0 flex-col gap-8 bg-teal-dark px-[18px] py-7 lg:flex">
        <a href="/" className="px-3 no-underline" aria-label="Costavora home">
          <Wordmark size={22} dark />
        </a>
        <nav className="flex flex-col gap-1 text-[15px]">
          {(
            [
              ["calc", "/calc/", "Calculator"],
              ["shipments", "/shipments/", "My shipments"],
              ["products", "/products/", "Products"],
              ["payments", "/payments/", "Payments"],
              ["stock", "/stock/", "Stock"],
              ...(partner || active === "partner" ? ([["partner", "/partner/", "Partner portal"]] as const) : []),
              ...(hq || active === "hq" ? ([["hq", "/hq/", "HQ console"]] as const) : []),
            ] as const
          ).map(([key, href, label]) =>
            key === active ? (
              <a key={key} href={href} className="rounded-[10px] bg-teal px-3 py-2.5 font-semibold text-ground no-underline" aria-current="page">
                {t(label)}
              </a>
            ) : (
              <a key={key} href={href} className="rounded-[10px] px-3 py-2.5 text-teal-soft no-underline hover:bg-teal/40 hover:text-ground">
                {t(label)}
              </a>
            ),
          )}
          <a href="/#guides" className="rounded-[10px] px-3 py-2.5 text-teal-soft no-underline hover:bg-teal/40 hover:text-ground">
            {t("Guides")}
          </a>
        </nav>
        <div className="mt-auto flex flex-col gap-3 px-3 text-sm">
          {langSelect("rounded-md border border-teal bg-teal-dark px-1.5 py-1 text-[13px] font-semibold text-ground")}
          {onAccount && (
            <button type="button" onClick={onAccount} className="text-start font-semibold text-ground">
              {signedIn ? t("Your account") : t("Sign in")}
              <span className="block font-normal text-teal-soft">{signedIn ? t("Saved shipments and alerts") : t("Free · no login")}</span>
            </button>
          )}
        </div>
      </aside>
      <div className={`mx-auto flex min-h-dvh w-full max-w-md flex-col lg:mx-0 lg:px-6 lg:pt-4 ${wide ? "lg:max-w-[1180px]" : "lg:max-w-[620px]"}`}>
        <header className="flex items-center justify-between px-5 pb-3 pt-12 lg:hidden">
          <a href="/" className="no-underline" aria-label="Costavora home">
            <Wordmark size={17} />
          </a>
          <div className="flex items-center gap-2 text-xs font-medium text-muted">
            <span className="max-w-[96px] truncate text-right leading-tight">{right ?? t("Free · no login")}</span>
            {onAccount && (
              <button type="button" onClick={onAccount} aria-label="Account" className={`flex h-6 w-6 items-center justify-center rounded-full border ${signedIn ? "border-teal bg-teal-tint text-teal" : "border-line bg-white text-muted"}`}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></svg>
              </button>
            )}
            {langSelect("max-w-[92px] rounded-md border border-line bg-white px-1 py-0.5 text-[11px] font-semibold text-ink")}
          </div>
        </header>
        {active !== "calc" && (
          <nav className="flex gap-1.5 overflow-x-auto px-5 pb-1 lg:hidden" aria-label="Sections">
            {(
              [
                ["calc", "/calc/", "Calculator"],
                ["shipments", "/shipments/", "Shipments"],
                ["products", "/products/", "Products"],
                ["payments", "/payments/", "Payments"],
                ["stock", "/stock/", "Stock"],
                ...(partner || active === "partner" ? ([["partner", "/partner/", "Partner"]] as const) : []),
                ...(hq || active === "hq" ? ([["hq", "/hq/", "HQ"]] as const) : []),
              ] as const
            ).map(([key, href, label]) => (
              <a key={key} href={href} aria-current={key === active ? "page" : undefined} className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold no-underline ${key === active ? "bg-teal-dark text-ground" : "border border-line bg-surface text-ink-2"}`}>
                {label}
              </a>
            ))}
          </nav>
        )}
        {children}
      </div>
    </div>
  );
}

export function Progress({ step }: { step: number }) {
  return (
    <div className="flex gap-1.5 px-5 pb-2" aria-label={`Step ${step} of 4`}>
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className={`h-1 flex-1 rounded-full ${i <= step ? "bg-teal" : "bg-line"}`} />
      ))}
    </div>
  );
}

export function Title({ step, title, sub }: { step: number; title: string; sub: string }) {
  const t = useT();
  return (
    <div className="px-5 pt-3">
      <div className="text-xs font-semibold uppercase tracking-wider text-teal">{t("Step {n} of 4", { n: step })}</div>
      <h1 className="mt-1.5 font-display text-[30px] font-bold leading-[1.12] lg:text-[36px]">{t(title)}</h1>
      <p className="mt-1 text-sm leading-snug text-muted">{t(sub)}</p>
    </div>
  );
}

export function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className="text-xs font-semibold text-ink-2">{label}</span>
      {children}
    </label>
  );
}

export const inputCls =
  "h-12 w-full rounded-[10px] border border-line bg-white px-3.5 text-[15px] text-ink outline-none focus:border-teal focus:ring-2 focus:ring-teal/20";
export const smallInputCls =
  "h-10 w-full rounded-lg border border-line bg-white px-2.5 text-sm text-ink outline-none focus:border-teal focus:ring-2 focus:ring-teal/20";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-[18px] border border-line bg-surface p-4 ${className}`}>{children}</div>;
}

export function PrimaryButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-[54px] w-full items-center justify-center rounded-[14px] bg-teal text-base font-semibold text-surface transition hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

export function SecondaryButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-[54px] w-full items-center justify-center rounded-[14px] border border-line bg-surface text-[15px] font-semibold text-ink transition hover:bg-line-2"
    >
      {children}
    </button>
  );
}

export function Footer({ children }: { children: ReactNode }) {
  return <div className="mt-auto flex flex-col gap-2 px-5 pb-8 pt-3">{children}</div>;
}

/** Display currency symbol for the current destination; set by the calculator page from state before render. */
let SYMBOL = "RM";
export function setCurrencySymbol(s: string) {
  SYMBOL = s;
}
export const cs = () => SYMBOL;
export const rm = (n: number, d = 2) =>
  new Intl.NumberFormat("en-MY", { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
