import { AppStoreButton } from "../shell";

// What a member link shows wherever it doesn't open the app. src/web/routes.ts
// serves this one page for every member link, so it never tells whether a
// member, title, or conversation exists: docs/website.md#member-links
export default function MemberLink() {
  return (
    <section className="container notice">
      <p className="eyebrow">Screenr for iPhone</p>
      <h1>This link opens in the iPhone app.</h1>
      <p>
        What members share on Screenr stays among friends, in the app. Open this
        link on an iPhone where you’re signed in to Screenr to see it.
      </p>
      <div className="actions">
        <AppStoreButton />
      </div>
    </section>
  );
}
