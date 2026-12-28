import { fileUrl } from "../web/files";
import type { Child } from "../web/html";

/** What a page tells browsers and search engines about itself. */
export type Metadata = { title: string; description?: string };

// A page's <head>, with its design's stylesheet and the color of that
// stylesheet's --paper in each theme, which tests/app/theme.test.ts checks.
export function Head({
  title,
  description,
  styles,
  paper,
  children,
}: Metadata & {
  styles: string;
  paper: { light: string; dark: string };
  children?: Child;
}) {
  return (
    <head>
      <meta charset="utf-8" />
      <meta
        name="viewport"
        content="width=device-width, initial-scale=1, viewport-fit=cover"
      />
      <title>{title}</title>
      {description && <meta name="description" content={description} />}
      <meta
        name="theme-color"
        content={paper.light}
        media="(prefers-color-scheme: light)"
      />
      <meta
        name="theme-color"
        content={paper.dark}
        media="(prefers-color-scheme: dark)"
      />
      <meta name="color-scheme" content="light dark" />
      {children}
      <link rel="stylesheet" href={fileUrl(styles)} />
      <link
        rel="icon"
        href={fileUrl("/favicon.ico")}
        sizes="48x48"
        type="image/x-icon"
      />
      <link
        rel="icon"
        href={fileUrl("/icon.svg")}
        sizes="any"
        type="image/svg+xml"
      />
      <link
        rel="apple-touch-icon"
        href={fileUrl("/apple-icon.png")}
        sizes="180x180"
        type="image/png"
      />
    </head>
  );
}
