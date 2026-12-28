---
status: current
---

# The website

What screenr.club serves beside the API: a landing page, the documentation, and
pages for links opened where the iPhone app isn't. Nothing there signs anyone
in. The
[iPhone-only decision](product-brief.md#iphone-only-without-a-web-app--2026-12-27)
removed the web app that ran there before, whose own decisions are
[archived](archive/web-interface.md).

| Address | What it shows |
| --- | --- |
| `/` | The [landing page](#landing-page) |
| `/privacy`, `/terms`, `/support`, `/credits`, `/docs/api`, `/docs/recommendations` | [Documentation](#design) |
| `/join/<token>` | An [invitation](#invitation-links) |
| Any member path, such as `/titles/movie/42`, and `/?item=…` | The [member link](#member-links) page |
| `/.well-known/apple-app-site-association` | The [links the app opens](../ios/README.md#links) |
| `/sw.js` | A script that removes the [old offline worker](#offline-worker) |

## Design

The site has two designs, each with its own layout under `src/app/` and
stylesheet in `public/`, so a page loads only its own styles:

- **`(site)`:** the landing page, notices such as an unavailable invitation,
  and the 404 page, in the look of
  [artisanalsoftware.com/screenr](https://artisanalsoftware.com/screenr).
  `site.css` uses that site's names for values and classes, so a change there
  is easy to carry here.
- **`(documents)`:** the documentation, in the plain look it always had.

Both follow the device's light or dark setting. Each stylesheet names its
colors as custom properties at the top, and `tests/app/theme.test.ts` fails on
a color outside them, a light value without a dark one, or text below 4.5:1.

The [server](application-stack.md#plain-node-server--2026-12-27) renders every
page as HTML, and none has JavaScript, which the content security policy
forbids. `src/app/not-found.tsx` is the 404 page, and `src/app/failure.tsx` is
the page for an error, such as an invitation's while the database is down.

Files in `public/` are served at their own names, and the server reads them once,
as it starts. Pages name a stylesheet with its content's hash, as `fileUrl` in
`src/web/files.ts` gives it, so browsers keep it for good and still get a new
one at once.

## Landing page

`src/app/(site)/page.tsx` is one screen: the introduction, the App Store
button, two screenshots, and links to the documentation. Feature pages and
guides stay on
[artisanalsoftware.com](product-brief.md#screenr-pages-on-artisanal-software--2026-12-16),
which the page links to.

The screenshots in `public/images/` are that site's, resized to 640 pixels
wide with `cwebp -q 82 -m 6 -resize 640 0`. Replace both together when the app
looks different enough to mislead.

## Invitation links

Where the app is installed, iOS opens `/join/<token>` in it. Anywhere else,
`src/app/(site)/join/[token]/` answers:

- **On an iPhone:** it saves the invitation in the `screenr-invite` cookie and
  goes to the App Store, so the app can
  [pick it up](data-and-access.md#invitation-pickup) after the install. A page
  can't set a cookie, so it goes through `/join/<token>/install`, which the
  app's [links](ios-app.md#universal-links-for-member-routes-and-invitations--2026-10-13)
  leave to the browser.
- **On any other device:** it says that Screenr needs an iPhone, and to open
  the link there. An iPad's Safari presents itself as a Mac, so it gets this
  too.
- **Used up, expired, revoked, or malformed:** it says the invitation is no
  longer available, on every device, and saves nothing.

A message app's preview of the link shows the site's picture and introduction.
It never names the inviter, since anyone who gets the link could read it. The
picture is `public/opengraph-image.png`, drawn from
`scripts/opengraph-image.svg` as the [icons](#app-icons) are.

## Member links

A link to a post, title, or profile opens in the app where it's installed.
Anywhere else, `src/web/routes.ts` serves one page for every member path, which
says the link opens in the app. It's the same page for a path that names
nobody, so it never tells whether a member, title, or conversation exists.
`src/member-routes.ts` decides what is a member path, and any other address
gets the 404 page.

`/` is a member link only with an `item`, which names the post it opens. The
app claims it only then, so the landing page itself opens in the browser.

## Search engines

Search engines may index the landing page and the documentation. Every other
response, from invitations and member links to the API and images, carries
`X-Robots-Tag: noindex, nofollow, noarchive`. `src/web/headers.ts` lists the
indexed pages, and `tests/app/site-headers.test.ts` checks both groups.

## Offline worker

The web app registered an offline service worker, `/sw.js`, in each browser
that opened it. Browsers that kept it still ask that address for a newer one,
so `public/sw.js` now takes over, handles nothing, and unregisters itself. It
has to stay for as long as such browsers may return, which nothing here can
measure.

## App icons

`public/icon.svg` is the source of every icon image. After editing it, or
`scripts/opengraph-image.svg`, run `npx tsx scripts/generate-images.ts` and
commit the images that changed on purpose: the favicon, the 180-pixel Apple
icon, the iPhone app's icons in `ios/Screenr/Assets.xcassets`, and the link
preview's picture. The script renders with `@resvg/resvg-wasm`, so it needs no
system image tools and repeats the same output. The icons in Git came from the
resvg build in Next.js, whose edges differ slightly, so restore the ones you
didn't mean to change.

The favicon keeps the rounded corners. The Apple icon is an opaque full square,
since iOS applies its own shape. `src/web/files.ts` serves it at
`/apple-touch-icon.png` and `/apple-touch-icon-precomposed.png` too, which some
clients ask for without reading the page.

The iPhone app's are a 1024-pixel full square for Screenr and a lime one for
Screenr Dev. The script re-encodes them as RGB without an alpha channel, which
App Store Connect requires. `tests/app/ios-assets.test.ts` checks their size and
format, and that the app's tint and wordmark dot match the site's brand colors.
See the [iPhone app guide](../ios/README.md#icons).

## Tests

`npm run test:site` starts the server as production runs it, and requests it as
browsers and the app do. `tests/site/site.test.ts` covers every page above, each kind
of link with and without a valid invitation, the addresses that went with the
web app, the security headers, and the kept APIs. See
[testing](testing.md#site-tests).
