import { appStoreURL } from "../../app-store";
import type { Child } from "../../web/html";

// The feature pages and guides live on artisanalsoftware.com.
export const guides = "https://artisanalsoftware.com/screenr/guides";

export const AppStoreButton = () => (
  <a className="button" href={appStoreURL}>
    Download on the App Store <span aria-hidden="true">↗</span>
  </a>
);

// The page around its content.
export function SiteShell({ children }: { children: Child }) {
  return (
    <body>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="header">
        <div className="container">
          <a className="brand" href="/" aria-label="Screenr home">
            <img src="/icon.svg" alt="" width="36" height="36" />
            <span>
              Screenr<small>by Artisanal Software</small>
            </span>
          </a>
          <nav className="nav" aria-label="Main navigation">
            <a href="/support">Support</a>
            <a href="/docs/api">API</a>
            <a className="nav-guide" href={guides}>
              The guide <span aria-hidden="true">↗</span>
            </a>
          </nav>
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="footer">
        <div className="container">
          <div className="footer-top">
            <div>
              <a className="brand" href="/">
                <img src="/icon.svg" alt="" width="36" height="36" />
                <span>Screenr</span>
              </a>
              <p>
                TV and movies with the people you know. Joining takes an
                invitation from a member.
              </p>
            </div>
            <AppStoreButton />
          </div>
          <nav aria-labelledby="footer-links">
            <h2 id="footer-links">Made with care</h2>
            <a href="https://artisanalsoftware.com">Artisanal Software</a>
            <a href="/privacy">Privacy Policy</a>
            <a href="/terms">Terms of Use</a>
            <a href="/support">Support</a>
            <a href="/docs/api">API Reference</a>
            <a href="https://github.com/jubishop/screenr">Source on GitHub</a>
          </nav>
          <p className="colophon">
            © {new Date().getFullYear()} Justin Bishop · Source-available
            software · Made for people who love talking about what they watch.
          </p>
        </div>
      </footer>
    </body>
  );
}
