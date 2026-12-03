"use client";
import { useState } from "react";
import { sendMagicLink } from "@/lib/supabase";
import { smallInputCls } from "./ui";

/** Email sign-in with a link, no password. `path` is where the link brings the person back to. */
export function SignInBox({ path, cta = "Email me a sign-in link" }: { path: string; cta?: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [err, setErr] = useState("");
  if (state === "sent")
    return (
      <p className="rounded-[10px] bg-teal-tint px-3 py-2.5 text-[13px] leading-snug text-teal-dark">
        Link sent to <strong>{email}</strong>. Open it on this device and you will come straight back here. It can take a minute; check spam too.
      </p>
    );
  const go = async () => {
    setErr("");
    setState("sending");
    const e = await sendMagicLink(email.trim(), path);
    if (e) {
      setErr(/rate limit/i.test(e) ? "Too many sign-in emails were sent just now. Please try again in a few minutes." : e);
      setState("idle");
    } else setState("sent");
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (email.includes("@")) go();
      }}
    >
      <input type="email" autoComplete="email" className={smallInputCls} placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" />
      <button type="submit" disabled={!email.includes("@") || state === "sending"} className="h-11 rounded-[12px] bg-teal text-[14px] font-semibold text-surface disabled:opacity-40">
        {state === "sending" ? "Sending…" : cta}
      </button>
      {err && <p className="text-xs text-red-700">{err}</p>}
      <p className="text-[11px] leading-snug text-muted">No password. We email you a link; opening it signs you in.</p>
    </form>
  );
}
