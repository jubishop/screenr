import { SiteLayout } from "./(site)/layout";

// Every address that no page, API, or member link has.
export default function NotFound() {
  return (
    <SiteLayout title="Page not found · Screenr">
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
    </SiteLayout>
  );
}
