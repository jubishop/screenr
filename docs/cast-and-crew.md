---
status: current
---

# Cast and crew

Who made a movie or show and who is in it: the row of people on a title page,
and the page that lists a person's movies and shows. Both come from TMDB, the
[title catalog's](title-catalog.md) source.

## Cast and crew row — 2026-12-25

**Decision:** Movie and TV title pages, in the web app and the iPhone app, have
a "Cast and crew" section after the trailer and before Start a conversation. It
is one row that scrolls sideways: each person's photo, name, and role, with the
director first and then the top-billed cast.

**Why:** The user asked for credits such as the actors and director on the
title page, unsure where, and chose this from mockups of the iPhone app without
giving a reason.

**Tradeoff:** The row is below the first screen and pushes the discussion down
by about a quarter of a screen. The rejected alternatives were the names as text
beneath the synopsis, which was the recommendation because they help a member
decide whether to watch; the same names beside the poster, which fits only about
two actors; and both the text and the row.

### Cast and crew row implementation

This implements the decision above for the server, the web app, and the iPhone
app.

**Source.** Movie and TV details append `credits` to the request Screenr
already makes, such as
`append_to_response=release_dates,external_ids,credits`, so the row adds no
TMDB request. `parseCredits` in `src/server/title-credits.ts` lists every
`Director` in a movie's crew, or everyone in a show's `created_by` with the role
"Creator", then the first 10 of the cast in TMDB's order, which is by billing.
Someone credited more than once is listed once, at their first place, with
every role, such as "Director, Mr. Skip". Their parts come from the whole cast,
since directors are often billed past the first 10: Peter Berg is 18th in
Deepwater Horizon's. Such a person within the first 10 leaves fewer than 10
others. A blank or missing character gives no role, and a photo path that isn't
a TMDB image path gives no photo.

**Storage.** [`db/068-title-credits.sql`](../db/068-title-credits.sql) adds the
nullable `title.credits` column, which the previous release ignores. It holds
the listed people alone, as the payload sends them, and follows the
[title details](title-catalog.md#title-details) cache, title lists' refreshes
included. A successful refresh replaces them, with an empty list when TMDB
credits nobody, and a failed one keeps them. Credits are malformed when the
part, its cast, a movie's crew, or a show's `created_by` isn't a list of what
Screenr reads, or when a person the row would show has no ID or name. Those
keep the stored people, fail nothing else, and are logged once as
`catalog response invalid` with `part` `credits`. The migration marks no title
due, so a title stored before it gets its row at its next details refresh.

**Payload.** Title screens send `credits`, a list in the row's order of each
person's TMDB `id`, `name`, `role` or null, and `photoPath` or null, which is
empty with nobody to show. The type is `CreditedPerson` in `src/shared.ts`.
Title lists neither read nor carry it. It is a new optional field, so installed
iPhone builds ignore it and `SCREENR_IOS_MINIMUM_BUILD` stays unchanged
([additive payloads](data-and-access.md#changes-that-app-builds-depend-on)).

**Web.** `TitleCredits` in `src/components/title-credits.tsx` draws the section,
or nothing for an empty list. The row is a list named by the heading, and shares
the profile top 10's sideways scrolling through `.scroll-row` in
`src/app/style.css`. Each person is one link to
`https://www.themoviedb.org/person/<id>`, in a new tab, that reads as their name
and role. Photos are TMDB's `h632` size, cropped round toward the top, where
faces are. They go through `next/image`, so the browser asks TMDB for none, and
the initial on a missing poster's background stands in for a missing one. Names
and roles wrap and are never cut, as on the iPhone. A column widens from 7 to at
most 10 ems so that a long surname, such as Schwarzenegger, doesn't break. The
widths are in ems, so photos grow with the text, and the gaps leave a person cut
at the row's edge at common widths, which shows that it scrolls.

**iPhone.** `CreditsSection` in `ios/Screenr/TitlePage/CreditsSection.swift`
shows the people as sent, and `TitleView` leaves the section out for an empty
list or a payload without `credits`. Each person is one `Link` to
`https://www.themoviedb.org/person/<id>`, which opens in the browser, and
`ImageSource.person(_:)` loads the web's `h632` photos. Photos are 68 points at
the default text size, about 80 at xxLarge as in the mockup, and grow with the
text. A long word widens its person's column, up to the page's width, instead of
breaking. The mockup's even spacing showed nearly all of the fourth person at
the screen's edge, so `CreditsGap` widens the gaps, from 12 points, until the
edge leaves between a quarter and three quarters of someone's photo.

**Tests.** `tests/app/title-credits.test.ts` covers co-directors, a director who
acts past the first 10, several creators, people credited twice, missing photos
and roles, the cache with a failed refresh, missing and malformed credits and
their log lines, and title lists and search without the people, against a fake
TMDB and the real database, and checks that no request is added.
`tests/browser/title-credits.spec.ts` checks the row's place with and without a
trailer, its names, links, and photos, the person cut at its edge, scrolling by
wheel, touch, and keyboard while the page stays still, both themes, whole names
and roles at 200% text size, and no section without people, at desktop, 390px,
and 320px widths. The iPhone app's `TitlePresentationTests` covers reading the
people and a payload without them, `CreditsGapTests` the cut photo at every
screen width, and `CreditsTests` the rest, as the
[iPhone app guide](../ios/README.md#cast-and-crew) describes.

## Person pages — 2026-12-25

**Decision:** Tapping a person in the row opens a page in Screenr that lists
their movies and shows. Beneath their photo, name, and bio, a "Known for" row
shows the posters of their most-rated titles. Every title follows, newest first,
with their role and the
[TMDB user score](title-catalog.md#tmdb-user-score--2026-10-30), and an All,
Movies, and TV filter. Talk shows, news, and appearances as themselves are left
out. Until the page is built, a person in the row opens their TMDB page.

**Why:** The user wanted the page in Screenr, provided an API could supply it
cleanly, which the findings below confirm. The Known for row was recommended
because people mostly tap a face to learn where they know it from; the user
accepted that without a further reason.

**Tradeoff:** A page is much more to build than a link. The rejected
alternatives were only linking to TMDB, people who can't be tapped, one list
with the newest first, which opens with recent and unreleased titles, and a grid
of posters without roles or scores.

## TMDB findings — 2026-12-25

From requests to TMDB's API that day:

- **A title's people:** `credits` can be appended to the movie and TV details
  Screenr already requests, so the row adds no request. It grew Deepwater
  Horizon's details from 12 KB to 66 KB, and four shows' from 6–11 KB to
  20–34 KB.
- **Shows:** `credits` holds the
  [latest season's cast](https://developer.themoviedb.org/reference/tv-series-credits).
  `aggregate_credits` covers every episode, but took 128–543 KB for those shows,
  and for Fargo, whose cast changes each season, it ranked a mix of past seasons.
  The details' `created_by` names a show's creators.
- **A person's titles:** `/person/<id>?append_to_response=combined_credits`
  returns the person's details and every movie and show in one request, 80–276 KB
  for three well-known actors and a director, in under 90 ms. Each title has its
  poster, date, votes, and role, so the list needs no request per title.
- **Appearances as themselves:** 48 of Mark Wahlberg's 122 acting credits, and
  162 of Tom Hanks's 281, are talk shows, news, or appearances as themselves.
- **Known for:** ranking by TMDB's vote count alone puts cameos first: Home
  Alone 2, where Kate Hudson is billed 69th, and one episode of Law & Order:
  Special Victims Unit for Britt Lower. Counting only movies where the person is
  billed in the first ten, shows they acted in for five or more episodes, movies
  they directed, and shows they created gave a fitting row for each of the 15
  actors and filmmakers tried. TMDB's department for a person can't choose
  between those: Greta Gerwig's is Acting, but Barbie and Lady Bird lead her row.
