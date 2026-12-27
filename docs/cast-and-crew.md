---
status: current
---

# Cast and crew

Who made a movie or show and who is in it: the row of people on a title page,
and the page that lists a person's movies and shows. Both come from TMDB, the
[title catalog's](title-catalog.md) source.

## Cast and crew row — 2026-12-25

**Decision:** Movie and TV title pages, in the web app and the iPhone app, have
a "Cast and crew" section after Where to watch and before Start a conversation.
It is one row that scrolls sideways: each person's photo, name, and role, with
the director first and then the top-billed cast.

**Why:** The user asked for credits such as the actors and director on the
title page, unsure where, and chose this from mockups of the iPhone app without
giving a reason.

**Tradeoff:** The row is below the first screen and pushes the discussion down
by about a quarter of a screen. The rejected alternatives were the names as text
beneath the synopsis, which was the recommendation because they help a member
decide whether to watch; the same names beside the poster, which fits only about
two actors; and both the text and the row.

**Updated — 2026-12-26:** The row came after the Trailer section, which
[playing the trailer from the poster](interface-design.md#poster-plays-the-trailer--2026-12-26)
removes, so it now follows Where to watch.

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
others. A character that is missing, blank, or only a note, such as "(voice)",
names no part, so it adds nothing to the role, while "Woody (voice)" stays
whole. `namedPart` in the same file decides this for the row and for [person
pages](#person-page-implementation). A photo path that isn't a TMDB image path
gives no photo.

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
`src/app/style.css`. Each person is one link to [their
page](#person-page-implementation) that reads as their name and role. Photos are
TMDB's `h632` size, cropped round toward the top, where faces are. They go
through `next/image`, so the browser asks TMDB for none, and the initial on a
missing poster's background stands in for a missing one. Names and roles wrap
and are never cut, as on the iPhone. A column widens from 7 to at most 10 ems so
that a long surname, such as Schwarzenegger, doesn't break. The widths are in
ems, so photos grow with the text, and the gaps leave a person cut at the row's
edge at common widths, which shows that it scrolls.

**iPhone.** `CreditsSection` in `ios/Screenr/TitlePage/CreditsSection.swift`
shows the people as sent, and `TitleView` leaves the section out for an empty
list or a payload without `credits`. Each person is one button that opens
[their page](#person-page-implementation), and
`ImageSource.person(_:)` loads the web's `h632` photos. Photos are 68 points at
the default text size, about 80 at xxLarge as in the mockup, and grow with the
text. A long word widens its person's column, up to the page's width, instead of
breaking. The mockup's even spacing showed nearly all of the fourth person at
the screen's edge, so `SidewaysGap` widens the gaps, from 12 points, until the
edge leaves between a quarter and three quarters of someone's photo.

**Tests.** `tests/app/title-credits.test.ts` covers co-directors, a director who
acts past the first 10, several creators, people credited twice, missing photos
and roles, characters that are only a note, the cache with a failed refresh,
missing and malformed credits and their log lines, and title lists and search
without the people, against a fake TMDB and the real database, and checks that
no request is added.
`tests/browser/title-credits.spec.ts` checks the row's place after Where to
watch, its names, links, and photos, the person cut at its edge, scrolling by
wheel, touch, and keyboard while the page stays still, both themes, whole names
and roles at 200% text size, and no section without people, at desktop, 390px,
and 320px widths. The iPhone app's `TitlePresentationTests` covers reading the
people and a payload without them, `SidewaysGapTests` the cut photo at every
screen width, and `CreditsTests` the rest, as the
[iPhone app guide](../ios/README.md#cast-and-crew) describes.

## Person pages — 2026-12-25

**Decision:** Tapping a person in the row opens a page in Screenr that lists
their movies and shows. Beneath their photo, name, and bio, a "Known for" row
shows the posters of their most-rated titles. Every title follows, newest first,
with their role and the
[TMDB user score](title-catalog.md#tmdb-user-score--2026-10-30), and an All,
Movies, and TV filter. Talk shows, news, and appearances as themselves are left
out. Before each app had the page, a person in its row opened their TMDB page;
both have it now, and nothing links to TMDB's person pages. A decision of
2026-12-26 [drops the score](interface-design.md#less-text-on-title-cards--2026-12-26)
from the list.

**Why:** The user wanted the page in Screenr, provided an API could supply it
cleanly, which the findings below confirm. The Known for row was recommended
because people mostly tap a face to learn where they know it from; the user
accepted that without a further reason.

**Tradeoff:** A page is much more to build than a link. The rejected
alternatives were only linking to TMDB, people who can't be tapped, one list
with the newest first, which opens with recent and unreleased titles, and a grid
of posters without roles or scores.

### Person page implementation

This implements the decision above for the server and the web app
([issue #1083](https://github.com/jubishop/screenr/issues/1083)) and the
iPhone app ([issue #1084](https://github.com/jubishop/screenr/issues/1084)).

**Path.** `/filmography/<TMDB person ID>`, for signed-in members, whose screen's
`kind` is `filmography`: `/people` and the code's `Person` mean members, and
`/credits` is the attribution page. A malformed ID, or a person never stored
whom TMDB answers with a 404, gives "Person not found." The
[universal links](ios-app.md#universal-links-for-member-routes-and-invitations--2026-10-13)
claim the path, so a shared link opens in the app. A build older than the page
shows "Page not found" for one, as for any path it doesn't know.

**Source.** `src/server/filmography.ts` sends one request,
`/person/<id>?append_to_response=combined_credits`, and none while the stored
data is current. The page shows no release status or streaming services, which
would take a request for each title.

**Titles.** The list has the titles the person acted in, directed, or created,
which TMDB credits as the crew jobs `Director` and `Creator`. No other job
counts. A show they directed any episode of counts as directed. Left out are:

- titles TMDB marks `adult`;
- TV with TMDB's Talk (10767) or News (10763) genre;
- acting credits whose character starts with the word Self, Himself, Herself,
  or Themselves, such as "Self - Guest" or "Himself/Host", but not a name such
  as "Self-Made Man". Another part in the same title still lists it.

Each title is listed once, with every role: the jobs, then the characters, as in
"Director, as Mr. Skip" or "as Twin A, Twin B". Which characters name a part
follows [the row's rule](#cast-and-crew-row-implementation). The newest release
comes first, then titles without a date, and ties go by name and then ID. The
score, which the list carries for released iPhone builds and no longer shows,
follows its [usual rules](title-catalog.md#tmdb-user-score--2026-10-30), from
the votes in the same answer.

**Known for.** Up to 8 titles by TMDB vote count, from movies where the person
is billed in the first ten (`order` 0 to 9), shows they acted in for five or
more episodes, counting all their parts' episodes, movies they directed, and
shows they created. Someone with 8 titles or fewer has no row, since the list
already shows them all.

**Storage.** [`db/069-filmography.sql`](../db/069-filmography.sql) adds the
`filmography` table, which holds what each person's page shows, as its screen
sends it, and none of it as `title` rows. It keeps the
[title details'](title-catalog.md#title-details) rules: refreshed after 24
hours within two seconds, shown as stored and retried after five minutes when
TMDB fails or no longer has the person, and fetched within eight seconds for a
person never stored. That first fetch draws on the
[request limit](data-and-access.md#request-limits) for titles never stored. A
person or listed credit without the shape Screenr reads makes the whole answer
invalid, logged as `catalog response invalid` with `lookup` `person`. The
worker deletes a person [30 days after](title-catalog.md#catalog-retention)
their data expired.

**Payload.** The screen sends `person`, with their TMDB `id`, `name`, and
`department`, `biography`, and `photoPath` or null; `knownFor`, a list of each
poster's title `id`, `name`, and `poster_path`, which is empty without a row;
and `titles`, each with its `role` or null and `tmdb_score`. The types are
`Filmography` and `FilmographyTitle` in `src/shared.ts`. Only this new screen
carries them, so `SCREENR_IOS_MINIMUM_BUILD` stays unchanged.

**Web.** `FilmographyView` in `src/components/filmography.tsx` draws the page
from the title page's three-line text with More, the shared title card and type
filter, and the cast row's photo. A missing photo shows the initial, and a
missing bio, department, or role shows nothing in its place. Someone with no
titles left to list gets a sentence that says so. The filter and an opened bio
last while the page is open, a failed read included. A title opens its page
without `from`, so a save there reports the `title` surface. The photo and
posters are sized in ems, so they grow with the text, and where larger text
leaves a name's longest word no room beside the photo or a card's poster, the
text goes beneath it, on every list of title cards. What a For you or Friends
recommend card holds below its link starts where that text does, from the first
paint: CSS can't pass the text's place to what follows the link, so that part
repeats the link's layout around an unseen copy of the title's name. Only a word
wider than the page breaks.

**iPhone.** `FilmographyView` in `ios/Screenr/Screens/FilmographyView.swift`
shows the same page, built from the title page's cut text with More, the cast
row's photo and sideways row, a top 10's posters, and the title lists' rows and
filter, which spans the page. It keeps the web's rules for missing parts, the
filter, the open bio, and `from`, and has the title page's share button. The
photo and posters are 84 points wide at the default text size, about 99 at
xxLarge as in the mockup. Known for widens its gaps as the cast row does, so
the screen's edge cuts through a poster. The mockup's third filter reads
"TV shows", but every such filter in both apps reads "TV", so this one does too.

**Tests.** `tests/app/filmography.test.ts` covers the titles left out, several
roles in one title, the order, the Known for rule, a director's and a creator's
pages, few titles and none, the cache with each kind of failed refresh, a 404,
invalid answers, the request limit, and cleanup, against a fake TMDB and the
real database. `tests/browser/filmography.spec.ts` opens the page from a title's
row and checks its content and order, the bio, the filter, a failed read, and
missing parts, at desktop, 390px, and 320px widths, in both themes, and at 200%
text size. On the iPhone, `FilmographyTests` in ScreenrKit and in the UI tests
cover the page against the `screen/filmography` fixtures, as the
[iPhone app guide](../ios/README.md#person-pages) describes. On 2026-12-25, the
parser gave the mockup's own Known for row and
first titles for Mark Wahlberg from TMDB's live answer.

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
