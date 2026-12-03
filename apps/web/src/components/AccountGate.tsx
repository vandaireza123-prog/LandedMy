"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Shell } from "./ui";
import { SignInBox } from "./SignInBox";
import { signOut, useUser } from "@/lib/supabase";
import { claimInvites } from "@/lib/quotes";

/** The signed-in frame for the importer's own pages: sidebar, sign-in when needed, and links to the roles the account has. */
export function AccountGate({ active, title, blurb, children }: { active: "products" | "payments" | "stock"; title: string; blurb: string; children: ReactNode }) {
  const { user, ready } = useUser();
  const [roles, setRoles] = useState({ partner: false, hq: false });
  useEffect(() => {
    if (user) claimInvites().then((r) => setRoles({ partner: r.partners.length > 0, hq: r.is_hq })).catch(() => {});
  }, [user]);
  return (
    <Shell active={active} wide partner={roles.partner} hq={roles.hq} right={user ? <button type="button" onClick={() => signOut()} className="font-semibold text-teal">Sign out</button> : undefined}>
      {!ready ? (
        <p className="px-5 pt-6 text-sm text-muted">Loading…</p>
      ) : !user ? (
        <div className="px-5 pt-3 lg:max-w-[440px] lg:pt-6">
          <h1 className="font-display text-[30px] font-bold leading-[1.12]">{title}</h1>
          <p className="mb-4 mt-1 text-sm text-muted">{blurb}</p>
          <SignInBox path={`/${active}/`} />
        </div>
      ) : (
        children
      )}
    </Shell>
  );
}
