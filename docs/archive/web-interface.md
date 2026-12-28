---
status: archived
---

# Web app interface

Decisions that only Screenr's web app followed, until the
[iPhone app became its one interface](../product-brief.md#iphone-only-without-a-web-app--2026-12-27)
and issue #1127 removed the web app. The files they name are in Git's history.
Decisions that the iPhone app follows too stay in
[interface design](../interface-design.md), and today's website is described
in [the website](../website.md).

### Full-width feed entry actions — 2026-10-12

**Decision:** Keep the poster beside the author line, title, and metadata at
the top of each feed entry. Place the entry actions beneath that block across
the full card width. On desktop they form one row. On phone they form at most
two rows: the title actions first, then reaction counts and React. Each
comment shows Reply, React, and its reaction counts on one line.

Align React with the other text actions, and remove the empty space that the
copy-status message reserves beneath each entry when it has no message.

**Why:** The user accepted this after the design review found that six feed
entries filled seven phone screens. On phone, each action stacked on its own
row in the narrow column beside the poster, and React sat on a separate,
indented row in every entry and comment.

**Rejected alternatives:** A wrapping row beside the poster saves less height
because that column is about 250px wide on phone. Fixing only the alignment
and spacing would keep the vertical stack.

**Implementation note:** [Issue #166](https://github.com/jubishop/screenr/issues/166)
places the reaction counts and React after the other actions on the same
line. The reaction picker and errors open beneath the whole line. The copy
status wraps in the space beside the icon, so it adds no row. Phones narrower
than 390px can wrap the title actions onto a second line. Since
[issue #572](https://github.com/jubishop/screenr/issues/572), the actions
are [icons](../interface-design.md#icon-actions-on-feed-entries--2026-11-09), and a full entry's
title actions, React, Comment, the copy link, and Report fit on one line at
390px; reaction counts can wrap it onto a second. Since
[issue #1002](https://github.com/jubishop/screenr/issues/1002), the web's line
holds [three actions](../interface-design.md#three-actions-under-each-post--2026-12-23).

### Copy link as an icon button — 2026-10-12

**Decision:** Show **Copy link to discussion** as a link icon button at the
end of the title-actions row. Keep "Copy link to discussion" as its
accessible name and hover tooltip. Keep the behavior from
[issue #19](https://github.com/jubishop/screenr/issues/19): copy the full
item URL, stay on the current page, and show "Link copied." beside the
button, or the existing error message when copying fails.

**Why:** The user accepted the icon so phone entries keep at most two action
rows. The full text label would wrap onto a third row at 390px.

**Rejected alternatives:** A shorter "Copy link" text label may still wrap on
narrower phones. The full label needs its own row on phone.

**Updated — 2026-12-23:** The link moves into each post's
[More actions menu](../interface-design.md#three-actions-under-each-post--2026-12-23).

### Remove decorative page chrome — 2026-10-12

**Decision:** Remove the top bar that shows "YOUR PEOPLE. YOUR PICKS." and
"A private circle" on every member page. Remove the "Good company. Great
things to watch." slogan from the desktop sidebar. Keep the screenr logo and
the login page branding.

**Why:** The user accepted removing repeated branding that pushed content
down. On phone, the top bar added about 70px to every page before its
content.

**Implementation note:** [Issue #167](https://github.com/jubishop/screenr/issues/167)
removed both from the page frame in `src/components/screen.tsx`.

### Four-item navigation with a phone bottom bar — 2026-10-12

**Decision:** Reduce the main navigation to four items: Your circle, Find a
title, Friends, and Account. Move Invite friends to a prominent button at the
top of the Friends page that opens the existing invitations page. Mark
Friends as the current section on the invitations page. The desktop sidebar
uses the same four items.

On phone, show the navigation as a bar fixed to the bottom of the screen,
clear of the device's bottom safe area. Keep a slim sticky top header, about
56px tall, with the logo and notification bell.

**Why:** The user accepted moving navigation within thumb reach and freeing
the top of the screen. The current sticky phone header with five tabs is
about 136px tall, and the "Invite friends" label wraps onto two lines.

**Rejected alternatives:** Four top tabs would still use about 110px at the
top of the screen. A five-tab bottom bar would keep Invite friends as a
primary destination.

**Clarified — 2026-10-12:** The phone bottom bar uses the short labels
Circle, Find, Friends, and Account, at 12px or larger and meeting text
contrast requirements. The desktop sidebar and page headings keep the full
names. This addresses the small navigation text raised in
[issue #146](https://github.com/jubishop/screenr/issues/146). The user chose
short labels over the full names at 12px or 11px.

**Clarified — 2026-10-12:** The slim phone header also shows the viewer's
avatar beside the notification bell. It links to the viewer's profile, with
"Your profile" as its accessible name. On desktop, the sidebar keeps its
link to the viewer's profile. The user chose this so a phone has a direct
path to the viewer's own profile, which the hidden sidebar link provided
only on wider screens.

**Implementation note:** [Issue #167](https://github.com/jubishop/screenr/issues/167)
renders one navigation for both layouts in `src/components/screen.tsx`. Each
item shows the full name in the sidebar and the short label in the phone bar.
The current item has `aria-current="page"`, and Friends has
`aria-current="true"` on the invitations page. Phone pages pad their content
and give it scroll margins, so the 56px header and the 60px bar never cover
content, focused controls, or the New activity button. Focusing the header or
bar keeps the scroll position. Both clear the device's safe areas.
[Issue #170](https://github.com/jubishop/screenr/issues/170) adds the header
avatar link, shown only on phones beside the bell.

### Page titles and focus after navigation — 2026-10-12

**Decision:** Give each member page its own document title. After client
navigation, move focus to the new page's heading, and add a skip link to the
main content. The four-item navigation marks the current page with
`aria-current="page"`. This is the decided approach in
[issue #136](https://github.com/jubishop/screenr/issues/136).

**Why:** Every tab, history entry, and bookmark read "Screenr · Better with
friends", and keyboard users started from the top of the sidebar after each
navigation.

**Implementation note:** `memberTitle` in `src/member-routes.ts` names each
page with its heading, the title's name, or the person's display name,
followed by "· Screenr", for example "Find a title · Screenr". Until a title
or profile loads, the route names the page: "Movie", "TV show", or
"@username". `src/components/screen.tsx` renders the title, which React places
in the document head, and the member page drops the layout's title. The server
sends the title with the page, and client navigation changes it in the same
render. A refresh that renames the title or person updates the title. A read
that finds the page missing titles it "Page not found"; other failed reads
keep the title. Every screen after the first in a document comes from client
navigation and focuses its heading, or the main region when an error replaces
the heading. Focus moves without scrolling, so linked entries keep their
position, and refreshes never move focus. The skip link is the first focusable
element and shows above the phone header only while focused. It focuses the
main region without changing the URL. The heading and the main region keep
focus only until they lose it and show no focus ring.
`tests/browser/page-frame.spec.ts` checks titles, focus after keyboard, link,
and Back navigation at 390px and 1366px, focus during refreshes, and the skip
link.

### Plain page titles — 2026-10-12

**Decision:** Title each member page with its name in a smaller heading.
Remove the small uppercase label above each heading. Keep a subtitle only
where it explains how the page works.

| Page | Heading | Subtitle |
| --- | --- | --- |
| Friends feed | Your circle | None |
| Find a title | Find a title | None |
| Friends | Friends | None |
| Invitations | Invite friends | Keep the explanation of the 30-day link and automatic friendship. |
| Account | Account | None. Move "Keep the same profile and friendships when you change sign-in methods." into the Sign-in methods section, and move View your profile into the Your profile section beside Edit profile. |
| Watch together | Watch together | Keep the participants and the explanation of the result order. |

Title and profile pages keep the title or person's name as the heading.

**Why:** The user accepted plain titles after the review found that the
friends feed heading, its label, and its subtitle used about 330px of a
phone screen before the first entry. Slogans such as "One you. One circle."
on Account and "What's on your mind?" on Find a title did not name the page.

**Rejected alternative:** Compacting only the friends feed would keep the
slogans on the other pages.

**Clarified — 2026-10-12:** Plain page headings are 28px on phone and 32px
on desktop. Title and profile pages keep their current, larger heading sizes
so a movie, show, or person stands out more than a utility page. The user
chose this over 24px and 28px headings and over leaving the size to the
implementer.

**Implementation note:** [Issue #167](https://github.com/jubishop/screenr/issues/167)
gives the plain headings the `page-title` class. Desktop sizes apply above
560px. The Friends heading row holds the Invite friends button. Title and
profile headers keep their line above the name: the title's kind and year,
and the profile's @username, which #170 moves below the name.

### Trailer collapsed until played — 2026-10-12

**Decision:** When a title has a supported trailer, show a one-line
"Play trailer" button with the existing Watch on YouTube link in place of the
open player. Activating the button expands the responsive 16:9 player inline
and starts playback where the browser allows it. Do not load the YouTube
player until the viewer activates the button. Keep the existing referrer
policy, the direct YouTube link, and the fallback text once the player is
open. The player stays open through page refreshes.

**Why:** The user accepted collapsing the trailer because on desktop the
open player filled a full screen above friends' discussion. Not loading the
player also avoids contacting YouTube for viewers who never play it.

**Rejected alternatives:** Moving the open player below the feed would keep
its height on every visit. Keeping it in place leaves the discussion below
the fold.

**Clarified — 2026-10-12:** Keep the `youtube.com` embed domain after the
viewer activates Play trailer. YouTube Premium removes ads from embedded
videos only for signed-in viewers whose browser allows YouTube's cookies on
other sites, and the privacy-enhanced `youtube-nocookie.com` mode is not
designed to use that session. Its privacy benefit after playback starts is
also disputed, while not loading the player before Play already provides
the main privacy gain. The user chose `youtube.com` after reviewing this
tradeoff for [issue #112](https://github.com/jubishop/screenr/issues/112).

**Superseded in part — 2026-12-26:**
[Poster plays the trailer](../interface-design.md#poster-plays-the-trailer--2026-12-26) replaces the
one-line row and moves the player to the top of the page. The rest still
applies.

### Interface polish — 2026-10-12

**Decision:** Include these smaller changes:

- **Descriptions:** On Find a title search results and Watch together, show
  the full title description clamped to two lines with an ellipsis instead
  of cutting it at 150 characters, which can end mid-word.
- **Row indicators:** End search and Watch together rows with a chevron
  instead of the upper-right arrow. The rows open pages inside Screenr, and
  the arrow suggests an external link.
- **Icons:** Replace the text-symbol navigation icons with one small set of
  inline SVG icons owned by Screenr, without a new dependency. Use the same
  set for the copy link, more actions, play, and chevron icons.
- **Friend requests in notifications:** While a friend request is still
  pending, show Accept and Decline on its notification. Either action marks
  that notification read and replaces the buttons with the result. Selecting
  the rest of the notification keeps its current behavior.

**Why:** The user selected all four items from the design review. The
navigation symbols rendered at mismatched sizes, and accepting a request
otherwise required leaving the panel for the Friends page.

**Implementation note:** [Issue #168](https://github.com/jubishop/screenr/issues/168)
applied the description clamp and chevron to the shared title card in
`src/components/title-card.tsx`. Phones still hide the description, as
before. The shared icon set lives in `src/components/icons.tsx`.
[Issue #166](https://github.com/jubishop/screenr/issues/166) added the link
icon and [#167](https://github.com/jubishop/screenr/issues/167) the
navigation icons; later stages add theirs to the same module.
[Issue #170](https://github.com/jubishop/screenr/issues/170) added the more
actions and placeholder person icons. It also added the notification Accept
and Decline actions. An answered request leaves the server's list, so the
open panel keeps that row with its result.

### Pending feedback during navigation — 2026-10-12

**Decision:** Show a pending state on navigation and title links while the
next member screen loads, with a thin progress indicator.
[Issue #137](https://github.com/jubishop/screenr/issues/137) records it.

**Why:** Each navigation waits for the server to render the next screen,
which can take seconds for an uncached title. On a phone, tapping a title or
a navigation item showed nothing until the server responded, so people
tapped again.

**Rejected alternative:** A member-segment `loading.tsx` would blank the
navigation during each load, because `Screen` renders it.

**Implementation note:** `src/components/pending-navigation.tsx` wraps
`next/link`, so every member link reports its `useLinkStatus` pending state.
Choosing a notification reports its `router.push` transition the same way.
Each screen counts its own reports, so the next screen never starts with the
bar showing.
While either waits, the current screen stays in place, and a 3px bar spans
the top of the window, with a dark segment sliding along a lime track. The
bar fades in after 200ms, so fast navigations don't flash it, and it takes
no layout space. With reduced motion it is a still, full-width line in the
text color. Background refreshes don't show it.

### Dark theme follows the system setting — 2026-10-12

**Decision:** Add a dark color theme that follows the device's light or dark
appearance setting, with no in-app control. Cover every member page, the
login and setup pages, and the credits page. Define all interface colors as
shared theme values so both themes use the same names, and declare the
supported color schemes so form controls and scrollbars match. Posters,
streaming service logos, and the trailer player keep their own colors. Text
in both themes meets the existing contrast requirements, and the contrast
tests check both themes.

**Why:** The user chose to include a dark theme after the review noted that
Screenr has none, while people often browse TV and movies in a dark room.

**Rejected alternatives:** A Light, Dark, and System control in Account adds
a setting to store and apply before the first paint. Deferring the theme to a
separate issue was also offered.

**Clarified — 2026-10-12:** Base the dark palette on the brand's deep green.
Use green-tinted charcoal surfaces, with the page around `#0f1a17` and cards
one step lighter. Use warm off-white text close to the light theme's paper
color, muted sage for secondary text, and the lime accent for the current
navigation item and pressed states. The implementer chooses the exact values
within the contrast requirements. The user chose this over a neutral gray
palette and over reviewing a preview of both directions first.

**Implementation note:** [Issue #171](https://github.com/jubishop/screenr/issues/171)
defines every interface color as a custom property on `:root` in
`src/app/style.css`. A `prefers-color-scheme: dark` block overrides each one
except the shared lime accent, the brand dot, and the poster and trailer
player stand-ins. The dark page is `#0f1a17`, cards `#182621`, text
`#eeece2`, and secondary text `#9aac9f`. Primary and danger buttons invert:
a light fill labeled in the card color. The current navigation item, an open
menu button, and pressed filters keep the lime fill with deep green labels,
and pressed reactions get a lime ring. Stylesheets declare
`color-scheme: light dark`, and the head carries a theme color for each
scheme. The offline page in `public/sw.js` repeats the theme values it uses.
`tests/app/theme.test.ts` fails on a color outside the theme values, a
light value without a dark one, or a pairing below the contrast
requirements. In both themes, focus rings reach 3:1 against the page, cards,
and error messages, and field and button borders reach 3:1 against the page
and cards. [Issue #196](https://github.com/jubishop/screenr/issues/196)
darkened the light focus ring to `#6c9440` and borders to `#849286`.
`tests/browser/contrast.spec.ts` audits text contrast and painted colors in
both schemes.

### Supported browsers — 2026-11-01

**Decision:** The web app supports Next.js's default browser targets: Chrome
and Edge 111, Firefox 111, and Safari 16.4, including Safari on iOS 16.4.
Client code that uses a newer browser API checks for it and falls back.

**Why:** An agent settled this as a routine detail in
[issue #360](https://github.com/jubishop/screenr/issues/360); the user may
override it. Next.js compiles client code for these versions by default, but
doesn't polyfill newer APIs, so members on an older supported browser got a
broken page with no explanation. iOS 16 is the last release for the iPhone 8
and iPhone X.

**Rejected alternative:** A static check for newer APIs, or a matching
`browserslist` entry, was optional in #360 and skipped: the fallbacks and
their tests cover the two APIs found.

**Implementation note:** `anySignal` in `src/components/client.ts` uses
`AbortSignal.any` (Safari 17.4, Chrome 116, Firefox 124) when it exists and
otherwise follows each signal with an abort listener. Requests, screen
refreshes, the notification panel, and title search combine their signals
through it. Member paths check for a query with `toString()` rather than
`URLSearchParams.size` (Safari 17, Chrome 113, Firefox 112).
`tests/browser/supported-browsers.spec.ts` removes both APIs, then refreshes
a page, switches a Find a title tab, searches, and opens notifications.
`tests/app/api-client.test.ts` and `tests/app/member-routes.test.ts` cover
requests and member paths without them.
