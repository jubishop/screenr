import { SiteLayout } from "./(site)/layout";

// A page that failed to render, such as an invitation's while the database is
// down.
export default function Failure() {
  return (
    <SiteLayout title="Something went wrong · Screenr">
      <section className="container notice">
        <p className="eyebrow">Something went wrong</p>
        <h1>This page couldn’t load.</h1>
        <p>Try again in a moment.</p>
      </section>
    </SiteLayout>
  );
}
