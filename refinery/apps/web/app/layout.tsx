import "@refinery/ui/theme/fonts.css";
import "@refinery/ui/theme/tokens.css";
import "./app.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

// Every page depends on who is asking. Without this, a build with no sign-in configured would bake "signed out" into them.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { default: "Refinery", template: "%s · Refinery" }, description: "Keeps your CRM right, with you in charge." };
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f7f6f2" }, { media: "(prefers-color-scheme: dark)", color: "#131210" }] };
export default function Root({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
