import Link from "next/link";
import { DataCredits } from "../../components/data-credits";

export default function Credits() {
  return (
    <main className="auth-page">
      <Link href="/" className="brand">
        screenr<span>●</span>
      </Link>
      <section className="auth-card policy">
        <h1>Catalog credits</h1>
        <img src="/tmdb.svg" width="120" height="16" alt="TMDB" />
        <p>
          <DataCredits />
        </p>
        <Link className="text-button" href="/">
          Back to Screenr →
        </Link>
      </section>
    </main>
  );
}
