import type { Viewport } from "next";
import "./documents.css";

// Render every page per request, as in (site)/layout.tsx.
export const dynamic = "force-dynamic";
// Each theme color matches that theme's --paper in documents.css.
export const viewport: Viewport = {
  viewportFit: "cover",
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f6f0" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1a17" },
  ],
};

export default function DocumentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <main>
          <a href="/" className="brand">
            screenr<span>●</span>
          </a>
          {children}
          <a className="home" href="/">
            Back to Screenr →
          </a>
        </main>
      </body>
    </html>
  );
}
