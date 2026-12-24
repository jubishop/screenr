---
status: current
---

# Want to watch, Watching, and Recommends pages

A profile's Want to watch page lists the profile owner's current Want to
watch titles. Its Watching and Recommends pages list the owner's current
Watching titles and Caught up shows, and their current Recommends.
[Issue #313](https://github.com/jubishop/screenr/issues/313) built the Want
to watch page for the web, following the [Want to watch page decision](product-brief.md#want-to-watch-page--2026-10-16),
listing only the titles the viewer could watch now.
[Issue #742](https://github.com/jubishop/screenr/issues/742) added the
[Watching and Recommends](#watching-and-recommends) pages on the web, and
had all three list every title with a **My services** filter, following the
[Watching and Recommends pages decision](product-brief.md#watching-and-recommends-pages--2026-12-04).
[Issue #311](https://github.com/jubishop/screenr/issues/311) added its
[At home and In theaters switch](product-brief.md#in-theaters-on-want-to-watch-pages--2026-10-16):
At home is the page described under [Implementation](#implementation), and
[In theaters](#in-theaters) lists the owner's movies in US theaters now.
[Issue #314](https://github.com/jubishop/screenr/issues/314) added the page to
the iPhone app, [issue #312](https://github.com/jubishop/screenr/issues/312)
added the switch there, and
[issue #743](https://github.com/jubishop/screenr/issues/743) added the
Watching and Recommends pages and the My services filter there.
[Issue #907](https://github.com/jubishop/screenr/issues/907) had At home
leave out [movies only in theaters](#movies-only-in-theaters) on both.
[Issue #1020](https://github.com/jubishop/screenr/issues/1020) turned the web
profile's links to the three pages into one row of tiles, following the
[link tiles decision](product-brief.md#watching-and-recommends-pages--2026-12-04),
and [issue #1021](https://github.com/jubishop/screenr/issues/1021) the iPhone
app's.

## Implementation

The viewer's own profile and accepted friends' profiles link to
`/people/<username>/want-to-watch`, `/people/<username>/watching`, and
`/people/<username>/recommends`, in that order, below the top 10 and above
the Friends list. `src/components/profile-view.tsx` shows them as one row of
equal tiles, each an icon above its name: the Want to watch and Watching
statuses' icons, then the title page's Recommend thumb. The row is
`ActionTiles`, shared with the
[title page header](interface-design.md#title-page-header--2026-12-23), so
desktop doesn't stretch it, and where any name doesn't fit its tile, all three
stack as full-width rows. No tile is filled or tinted, since none is a choice.
The links appear when the profile's `can_read` is true, so non-friends,
pending requests, and blocked members see none. `src/member-routes.ts` parses
the routes, and `memberTitle` names the page "Want to watch · <display name>",
or the `@username` until the owner loads.

`src/server/profile-lists.ts` checks access and reads the owner's active Want
to watch entries in one PostgreSQL statement, so both come from one snapshot.
Access uses `screenr_can_read`: the viewer's own page always loads; another
member's needs an accepted friendship and no block in either direction.
Missing, inaccessible, and blocked pages respond 404 with "Want to watch not
found." from both the page and the screen API, and a refresh after an
unfriend or block shows that message. Titles are ordered by when they became
Want to watch, newest first, then by name and ID. A title moved off Want to
watch, by clearing it, recommending it, or choosing a progress status, drops
out on the next read; saving it again puts it first.

The read then loads the viewer's saved services and the titles' viewing
options together, through `withViewingOptions` in `src/server/title-viewing.ts`.
That reads the availability cache for the whole list in one query and does
bounded provider work, as for Watch together and Find a title. The cache,
grouping, failure retry, and older-data label follow
[title availability](title-availability.md) unchanged.

Each title's `access` follows the
[viewing access](title-availability.md#viewing-access) rule that every title
list shares: a subscription or free offer on one of the viewer's saved
services, or, unless the viewer turned off
[Count free services](title-availability.md#viewing-access), any free or
ad-supported option, makes it `available`; a failed lookup makes
it `unknown`; anything else, such as only rental and purchase offers, makes
it `unmatched`. The server sends every title, `unmatched` ones too, but
[movies only in theaters](#movies-only-in-theaters), so the page can list
them all and filter in the browser. The owner's saved services are never
read: on a friend's page, the viewer's services decide, and the response is
the same whatever the owner saves.

The screen payload, which the iPhone app also reads through
`/api/screenr/screen?path=/people/<username>/want-to-watch`, is:

```text
kind               "want-to-watch"
owner              the profile owner: user_id, username, display_name, photo
viewerHasServices  whether the viewer has saved any streaming services
countFreeServices  whether the viewer's Count free services setting is on,
                   which the page's wording follows
hasWantToWatch     whether the owner has any current Want to watch titles,
                   including movies only in theaters
titles             every one but the movies only in theaters, newest
                   first; each title's fields, viewing, access
                   ("available", "unmatched", or "unknown"),
                   matchingServiceIds, the viewer's saved services that
                   carry it, and comingServices, as viewing access says
```

Titles have Watch together's shape, which ScreenrKit decodes as
`ProfileListTitle` in `WantToWatchScreen`. The iPhone fixtures are in
`ios/ScreenrKit/Fixtures/screen/want-to-watch/`. iPhone builds from before
[issue #743](https://github.com/jubishop/screenr/issues/743) show only the
`available` and `unknown` titles, in Ready to watch and Availability unknown
sections, so the `unmatched` titles that the payload now carries leave them
unchanged.

`src/components/profile-lists.tsx` renders all three pages with the shared
`src/components/title-card.tsx`, whose service notes read "On Netflix" or
"Free on Tubi TV" and mark the viewer's matching services. Each card also
shows the title's
[release status](title-availability.md#release-status-implementation), such
as "In theaters", from the `release` field. Selecting a title opens its title
page without `from`; the pages have no inline title actions. Every title
appears in one list, in the server's order, under a count such as "6 titles".

The **My services** button, `MyServicesFilter` in
`src/components/title-services.tsx`, which Find a title shares, sits below
the page heading and starts off on each visit. Turned on, it hides the titles
whose `access` isn't `available` in the browser, with no route parameter,
since the pages list every title without a cap; the count then reads "3
titles on your services or free", or "3 titles on your services" while the
viewer's Count free services is off. The text under the button
[says what the list shows](product-brief.md#saved-streaming-services-and-discovery--2026-09-10)
in each state. A note counts the titles it hides because their viewing
options are unknown, in Find a title's words: "1 title has unknown viewing
options. Turn off My services to see it." The All, Movies,
and TV filter in `src/components/title-kind-filter.tsx`, shared with Watch
together and Friends recommend, follows it. It is a group labeled "Title
type", and its buttons, like My services, wait for the page to be
interactive. Both filters keep the server's order, stay set through a failed
read that hides the list, and reset on reload. On the Want to watch page, the
[At home and In theaters switch](#in-theaters) sits between the page heading
and the filters.

Empty states distinguish an owner with no titles in the list ("No Want to
watch titles yet.", with Find a title on the viewer's own page), a Want to
watch page whose titles are all movies only in theaters ("Only in theaters
right now.", whatever the filters, with a See In theaters link to the page's
In theaters mode), none of the selected title type ("No TV shows on this
list."), and none that My services leaves ("No TV shows on your services or
free.", which says to turn off My services). A viewer without saved services
sees Watch together's "Save your streaming services to see what you can watch
right now." note, linked to `/account#streaming-services`. The pages refresh
like other member screens.

Saves started from these pages' title links count under the `title` surface
in [usage telemetry](usage-telemetry.md#save-attribution).

## Movies only in theaters

At home, here and on [Watch together](watch-together.md#implementation),
leaves out a movie only in theaters, following the
[At home decision](product-brief.md#in-theaters-on-want-to-watch-pages--2026-10-16):
one whose [release status](title-availability.md#release-status-implementation)
has `in_theaters` set, and whose US viewing options loaded, `ok` or `stale`,
and list no subscription, free, ad-supported, rental, or purchase offer.
`atHome` in `src/server/title-viewing.ts` decides it from the reads
`withViewingOptions` makes, where the availability cache's `offered` says
whether TMDB listed any US offer, including the rentals and purchases that
the sections clients get leave out. A movie in theaters with any offer stays,
and In theaters lists it too. A movie whose viewing options or release data
could not be loaded stays, as do unreleased movies, shows, and movies out of
theaters. Each read decides again, so the movie returns once an offer
appears or its theatrical window ends. The My services filter, its count,
and its unknown-options note work on what At home lists. Watching and
Recommends leave nothing out.

## Watching and Recommends

`/people/<username>/watching` lists the owner's active `watch_progress`
entries whose status is `watching` or `caught_up`, ordered by when each
entered its status. `/people/<username>/recommends` lists the owner's active
`recommended` feed items, ordered by when each was recommended, so a top 10
entry keeps its place by that time rather than its rank, which the top 10
just above shows. Both read through the same statement, access rule, viewing
options, and `access` as the Want to watch page, and break ties by name and
ID. A title that leaves its status drops out on the next read, and a new
status, or a new Recommend, puts it first. Missing, inaccessible, and blocked
pages respond 404 with "Watching not found." or "Recommends not found."

Their screen payloads, with kinds `watching` and `recommends`, have the Want
to watch page's shape, with `hasWatching` or `hasRecommends` in place of
`hasWantToWatch`. Each Watching title adds `status`, `watching` or
`caught_up`:

```text
kind               "watching" or "recommends"
owner              the profile owner: user_id, username, display_name, photo
viewerHasServices  whether the viewer has saved any streaming services
countFreeServices  whether the viewer's Count free services setting is on
hasWatching        whether the owner has any current Watching titles or
                   Caught up shows; hasRecommends, any current Recommends
titles             every one, newest first, as on the Want to watch page;
                   on Watching, each with its status
```

The pages name themselves "Watching · <display name>" and "Recommends ·
<display name>", and list their titles with the Want to watch page's count,
filters, empty states, and services note. Each Caught up show's card says
**Caught up** beneath its kind and year, through the title card's `mark`.
Neither page has an In theaters switch.

The [iPhone app](#iphone-app) reads both pages, so their route cases are in
`ios/ScreenrKit/SharedCases/member-routes.json`, and
`tests/app/ios-fixtures.test.ts` records their fixtures, from the cases in
`tests/app/ios-fixture-screens.ts`, in
`ios/ScreenrKit/Fixtures/screen/watching/` and `screen/recommends/`. Builds
from before [issue #743](https://github.com/jubishop/screenr/issues/743)
have no links to them, but the universal links file's `/people/*` claims
both paths, so a shared link opens such a build, whose `Destination` reads
the path as `notFound` and shows Page not found without reading the screen.

## In theaters

`mode=theaters` selects In theaters on Want to watch pages, such as
`/people/<username>/want-to-watch?mode=theaters`, and on
[Watch together](watch-together.md#implementation). `src/member-routes.ts`
parses it as the route's `mode`, and the canonical path keeps it, so a reload,
a sign-in return path, and the screen API all name the same mode. At home is
the default, so its URL has no mode, and any other value opens At home.

`ListModeSwitch` in `src/components/list-mode.tsx` shows At home and In
theaters as links styled like Find a title's tabs, with `aria-current` on the
selected one. Choosing one navigates to that mode's URL, which reads its list
from the server; Back returns to the previous mode. Both pages place it
between the page heading and the list.

The server reads the owner, access, and Want to watch entries with the same
statement and checks as At home, then passes the titles to `inTheaters` in
`src/server/title-viewing.ts`. That keeps the movies in their order and reads
their release status through `getTitleReleases`, with the same three-second
refresh deadline as other title lists. It keeps a movie whose
[release status](title-availability.md#release-status-implementation) has
`in_theaters` set, or whose status is `unavailable`, and never computes
theatrical status itself. Shows never appear. Neither person's streaming
services nor any viewing options are read, so In theaters is the same for
every viewer. The status is derived on each read, so a movie leaves on the
next refresh after its Want to watch is removed or its theatrical window ends.

The screen payload for In theaters, which the iPhone app can read through
`/api/screenr/screen?path=/people/<username>/want-to-watch?mode=theaters`
(URL-encoded), is:

```text
kind            "want-to-watch"
mode            "theaters"; At home's payload has no mode
owner           the profile owner: user_id, username, display_name, photo
hasWantToWatch  whether the owner has any current Want to watch titles,
                including shows and movies not in theaters
titles          movies newest first; each title's fields, tmdb_score, and
                release, whose in_theaters is set, or whose status is
                "unavailable"
```

Watch together's In theaters payload has `kind`, `mode`, `participants`,
`titles` in the same shape, newest shared first, and the pair's
[`picks`](watch-together.md#our-picks). Neither has
`viewerHasServices`, `viewing`, `access`, `matchingServiceIds`, or
`comingServices`.

`InTheatersList`, in the same file, renders both pages' lists with the shared
title card, which shows each movie's release status, such as "In theaters ·
Digital Dec 9", with its
[TMDB user score](title-catalog.md#tmdb-user-score-implementation) beside
it, and no viewing options when a title has none. A count, such as "2 movies
in theaters", comes first. **In theaters now**, which Watch together calls
**Both want to watch**, lists the movies in theaters, noting that the status comes from US release dates and that
showtimes are at local theaters. **Availability unknown** lists the movies
whose release data could not be loaded below it. The My services and All,
Movies, and TV filters, the save-your-services note, and the JustWatch
attribution do not appear, since no one's services count. When no movie is in theaters, a Want to watch page says "No Want to
watch titles yet." for an owner with none, with Find a title on the viewer's
own page, and otherwise "Nothing in theaters right now."; Watch together says
"No shared movies in theaters." The Availability unknown section still
follows the empty state.

## iPhone app

The iPhone app has all three pages, following the web.
`Destination.wantToWatch(username:)`, `Destination.watching(username:)`, and
`Destination.recommends(username:)` read and write their paths, so universal
links and `screenr-dev://` links open them: the viewer's own pages above the
You tab's profile, and a friend's on the current tab. When the profile's
`canRead` is true, `ProfileView` shows the three links as
`ProfileListLinks`, one row of equal tiles, in that order, below the top 10
and above the Friends list. The row is `ActionTiles`, shared with the
[title page header](interface-design.md#title-page-header--2026-12-23), so
where any name doesn't fit its tile, all three stack as full-width rows. The
icons are `bookmark.fill` and `play.circle`, which mark those statuses in the
feed, and the Recommend tile's `hand.thumbsup`. No tile is tinted.
`WantToWatchView`, for At home, and
`ProfileListView`, for Watching and Recommends, render the page through
`ProfileTitleList`. ScreenrKit's `ProfileListPage`, in
`ios/ScreenrKit/Sources/ScreenrKit/People/ProfileLists.swift`, reads
`WantToWatchScreen`, `WatchingScreen`, or `RecommendsScreen` and holds the
introduction, the filters, the count, the unknown-options note, and the
empty states in the web's words. Each empty state's `EmptyListAction` offers
Find a title or See In theaters, which `EmptyListSection` shows; See In
theaters replaces the screen as the mode switch does. Builds from before
[issue #907](https://github.com/jubishop/screenr/issues/907) say "No titles
on this list." when every title is a movie only in theaters.

The page lists every title in one list, in the server's order. Each title's
row shows its release status and TMDB user score, as other iPhone title lists
do, and on Watching, a Caught up show says **Caught up** beneath its kind and
year, through `TitleRow`'s `mark`. **My services** is a `Toggle`, in the
section that Find a title shares, `MyServicesSection`, with its explanation
and Edit services; it starts off on each visit and hides titles whose
`access` isn't `available`. The All, Movies, and TV filter follows it. Both
outlive a failed read and reset when the page opens again. The page polls
like other screens. The services note and Edit services open Settings, where
streaming services are saved, and each title opens its title page without a
list's surface, so a save there reports `title`. Block closes the blocked
person's pages on every tab. On the viewer's own pages, each title joins
Spotlight, since the viewer saved it to Want to watch, gave it a progress
status, or recommended it; a friend's pages add nothing.

[Issue #312](https://github.com/jubishop/screenr/issues/312) added the At
home and In theaters switch to the iPhone app, on Want to watch pages and
[Watch together](watch-together.md#implementation). Each mode is its own
destination: `Destination.wantToWatch(username:mode:)` and
`Destination.watchTogether(with:mode:)` read and write `mode=theaters` with
the web's rules, so a link with the mode opens In theaters, and one without
it, or with another value, opens At home. `ListModePicker` sits between the
introduction and the filter. Choosing a mode replaces the screen on top of
the tab through `Router.replace(_:with:)`, without a push, and the new
destination reads its own screen, so Back leaves the page rather than
returning to the other mode, as a segmented control does. The filter starts
at All again, as after a web reload.

ScreenrKit decodes a payload whose `mode` is `theaters` as
`WantToWatchInTheatersScreen` or `WatchTogetherInTheatersScreen`, with
`ReleaseTitle` titles, and a mode it does not know as a screen that needs a
newer build. `InTheatersSections`, in
`ios/ScreenrKit/Sources/ScreenrKit/People/InTheaters.swift`, holds the count,
In theaters now, the empty states, and Availability unknown in the web's
words, and `InTheatersList` renders them with `TitleRow`, which shows each
movie's release status and TMDB user score without viewing options. The
filter, the services note, and the JustWatch credit do not appear. Movies
open their title pages as At home's titles do: from a Want to watch page
with the `title` surface, and from Watch together with `watch_together`. On
the viewer's own page, In theaters movies join Spotlight too.

## Verification

`tests/app/profile-lists.test.ts` uses a fake TMDB service and the real
database. It covers saved-service matches, free options, rental-only and
other unmatched titles staying listed, the viewer's services deciding on a
friend's page, unknown and older availability, ordering, titles moved off
Want to watch, Watching and Caught up statuses and the statuses left out,
Recommends with a top 10 entry, ties by name, one cache read for each list,
and the friendship and blocking rules on all three pages.
`tests/app/in-theaters.test.ts` covers At home on both pages leaving out
movies only in theaters, and keeping one with only a rental offer, one with
unknown viewing options, one with unknown release data, and movies out of
theaters, unreleased movies, and shows.
`tests/app/member-routes.test.ts` covers the routes, the Want to watch
page's mode, and their document titles. `tests/app/in-theaters.test.ts` uses a fake TMDB service and
the real database to cover In theaters on a friend's page and the viewer's
own, the viewer's services having no effect, Watch together's shared-choice
rule and order, both edges of the theatrical window, limited releases,
digital-only and upcoming movies, shows, removed choices and a window that
ends between reads, unknown release data and a catalog outage, empty pages,
no watch provider requests, one release read per list, and the friendship
and blocking rules on both pages.
`tests/browser/profile-lists.spec.ts` covers the three profile links' row of
tiles on the viewer's own and a friend's profile, at 390 and 1366px in both
themes, and its stacked form at 200% text size at 390 and 320px. It covers
the Want to watch page at 1440, 390, and 320px without horizontal overflow,
keyboard use of the links, both filters, and title rows, the My services
filter's count, unknown note, and empty state, the filters outlasting a
failed read, the empty states and services note, refreshes, and the unfriend
result, with no page or hydration errors. It also opens a friend's Watching
and Recommends pages from their profile, checks their order, Caught up mark,
and My services filter, and the viewer's own empty pages.
`tests/browser/in-theaters.spec.ts` sets up members, friendships, and stored
release data through fixtures. It switches both pages to In theaters and
back, including from the keyboard, reloads in In theaters, checks 1440,
390, and 320px widths without horizontal overflow, opens a movie, and
follows a refresh to Watch together's empty state. It also follows See In
theaters from both pages' At home when every title is a movie only in
theaters.

In the iPhone app, ScreenrKit's `ProfileListsTests`, `InTheatersTests`,
`DestinationTests`, `RouterTests`, `ProfileModelTests`, and
`TitleSpotlightTests` cover the three pages' models and filters, In
theaters, the routes and the mode, placement and the mode switch, Block, and
Spotlight. The UI tests' `WantToWatchTests` check the three links' order,
open the viewer's own page from the You tab, filter it with My services and
by type, and open a title, open a friend's page and switch it to In theaters
and back, open a movie from In theaters, follow See In theaters from a page
whose titles are all movies only in theaters, check that a non-friend's
profile has no links, audit both modes at the largest text size, and render
every `screen/want-to-watch` fixture from its link in its mode, and
`WatchTogetherTests` does the same for Watch together. `ProfileTests` checks
that the links share a row at the default text size and xxLarge, and stack at
the largest, on a friend's profile and the viewer's own.
`WatchingAndRecommendsTests` open a friend's Watching page from its link,
with its Caught up show, and the viewer's own Watching and Recommends pages
from the You tab, filter them, audit Watching at the largest text size, and
render every `screen/watching` and `screen/recommends` fixture. `ShellTests`
opens the viewer's own pages and Watch together from links with and without
the mode.
