import type { Child } from "../../web/html";
import { Head, type Metadata } from "../head";

const paper = { light: "#f7f6f0", dark: "#0f1a17" };

export function DocumentLayout({
  title,
  description,
  children,
}: Metadata & { children: Child }) {
  return (
    <html lang="en">
      <Head
        title={title}
        description={description}
        styles="/documents.css"
        paper={paper}
      />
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
