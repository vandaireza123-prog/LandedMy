import type { Metadata } from "next";

export const metadata: Metadata = { title: "My products · Costavora", robots: { index: false, follow: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
