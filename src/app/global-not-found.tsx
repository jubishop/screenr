import type { Metadata } from "next";
import "./(site)/site.css";
import { SiteShell } from "./(site)/shell";

// Every address that no page, API, or member link has.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Page not found · Screenr" };
export { viewport } from "./(site)/layout";

export default function NotFound() {
  return (
    <SiteShell>
      <section className="container notice">
        <p className="eyebrow">Page not found</p>
        <h1>There’s nothing here.</h1>
        <p>This address doesn’t lead to a page on Screenr’s website.</p>
        <div className="actions">
          <a className="text-link" href="/">
            Go to Screenr’s home page
          </a>
        </div>
      </section>
    </SiteShell>
  );
}
