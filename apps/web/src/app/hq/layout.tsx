import type { Metadata } from "next";

export const metadata: Metadata = { title: "HQ console · Costavora", robots: { index: false, follow: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
