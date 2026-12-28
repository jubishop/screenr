import type { Metadata, Viewport } from "next";
import "./site.css";
import { SiteShell } from "./shell";

// The Content-Security-Policy in src/proxy.ts runs only scripts that carry the
// request's nonce, which Next adds when it renders. Render every page per
// request; a prerendered page's scripts would be blocked.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  // The social image's URL resolves against the public origin.
  metadataBase: new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000"),
  title: "Screenr · Better with friends",
  description: "Find your next movie or show through your friends.",
  // Invitation and member links share this preview, so it names no one. It
  // has no canonical address or og:url, so a shared link keeps its own.
  openGraph: {
    type: "website",
    siteName: "Screenr",
    title: "Your next great watch starts with a friend.",
    description: "Find your next movie or show through your friends.",
  },
  twitter: { card: "summary_large_image" },
};
// Each theme color matches that theme's --paper in site.css.
export const viewport: Viewport = {
  viewportFit: "cover",
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f4ee" },
    { media: "(prefers-color-scheme: dark)", color: "#141311" },
  ],
};

// The website's pages have two designs, and each has its own root layout so
// that a page loads only its own styles: the landing page and notices here,
// and the documentation in (documents).
export default function SiteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <SiteShell>{children}</SiteShell>;
}
