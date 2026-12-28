import { fileUrl } from "../../web/files";
import type { Child } from "../../web/html";
import { Head, type Metadata } from "../head";
import { SiteShell } from "./shell";

const paper = { light: "#f6f4ee", dark: "#141311" };

// The website's pages have two designs, and each has its own layout and
// stylesheet: the landing page and notices here, and the documentation in
// (documents).
export function SiteLayout({
  title,
  description,
  preview,
  children,
}: Metadata & { preview?: Child; children: Child }) {
  return (
    <html lang="en">
      <Head
        title={title}
        description={description}
        styles="/site.css"
        paper={paper}
      >
        {preview}
      </Head>
      <SiteShell>{children}</SiteShell>
    </html>
  );
}

const description = "Find your next movie or show through your friends.";
const previewTitle = "Your next great watch starts with a friend.";
const picture = {
  // The picture's address resolves against the public origin.
  url: new URL(
    fileUrl("/opengraph-image.png"),
    process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  ).href,
  type: "image/png",
  width: 1200,
  height: 630,
  alt: "A movie screen and conversation bubbles. Better with friends.",
};

// What a link to the site shows in a message or a post. Invitation and member
// links share it, so it names no one. It has no canonical address or og:url,
// so a shared link keeps its own.
const Preview = () => (
  <>
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Screenr" />
    <meta property="og:title" content={previewTitle} />
    <meta property="og:description" content={description} />
    <meta property="og:image" content={picture.url} />
    <meta property="og:image:type" content={picture.type} />
    <meta property="og:image:width" content={picture.width} />
    <meta property="og:image:height" content={picture.height} />
    <meta property="og:image:alt" content={picture.alt} />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content={previewTitle} />
    <meta name="twitter:description" content={description} />
    <meta name="twitter:image" content={picture.url} />
    <meta name="twitter:image:type" content={picture.type} />
    <meta name="twitter:image:width" content={picture.width} />
    <meta name="twitter:image:height" content={picture.height} />
    <meta name="twitter:image:alt" content={picture.alt} />
  </>
);

/** The landing page, an invitation, or a member link's page. */
export const SitePage = ({ children }: { children: Child }) => (
  <SiteLayout
    title="Screenr · Better with friends"
    description={description}
    preview={<Preview />}
  >
    {children}
  </SiteLayout>
);
