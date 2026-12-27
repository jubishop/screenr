---
status: current
---

# Title catalog

Screenr reads movie and TV details and trailers from TMDB on the server, using
the `TMDB_READ_TOKEN` described in [local setup](running-screenr.md#local-setup).
This page covers title search, how title details and trailers are
cached, attributed, and shown, the TMDB user score, the Rotten Tomatoes
link, the US content rating, the season and episode lists for TV
discussion labels, and the titles that links shared to the iPhone app name.
[Title availability](title-availability.md) covers US viewing options.

## Title details

TMDB data is cached for 24 hours. A title page refreshes stored title details
after that, with a two-second timeout. If TMDB fails, times out, returns an
invalid title, or no longer has the title, the page shows the stored details
and waits five minutes before retrying. Migration `013-title-retry.sql` adds
the nullable `title.retry_after` column for this delay, which the previous
release ignores; `fetched_at` still records the last successful fetch. Only a
title that was never stored depends on TMDB, with an eight-second timeout,
and its page first draws on the member's
[request limits](data-and-access.md#request-limits). For such a title, a
TMDB 404 returns not found, and any other TMDB failure or
invalid response returns a 502 catalog error. Details whose TMDB ID differs
from the requested ID count as an invalid title, and their contents are stored
under neither ID. Search returns the same catalog
errors. It sends no request for fewer than two non-space characters, rejects
queries over 120 characters, and drops results that are not movies or TV.
Movie details include their US release dates, which share this cache;
title lists also refresh missing or expired details for them. See
[release status](title-availability.md#release-status-implementation).
Show details include their content ratings, which share it too; see the
[content rating](#content-rating-implementation). Both kinds include their
external IDs, whose Wikidata item shares it too; see the
[Rotten Tomatoes link](#rotten-tomatoes-link-implementation). So do the people
in both kinds' credits; see the
[cast and crew row](cast-and-crew.md#cast-and-crew-row-implementation). Both
kinds' videos bring the title's [trailer](#title-trailers). Title details and
availability load in parallel, and the optional caches are written once the
title is stored. Actions and comments use the stored title without contacting
TMDB, so members can still remove actions on a title TMDB dropped.

Each failed TMDB request other than a 404 is
[logged](deployment.md#failure-logs) once for each member request, with
TMDB's status: `catalog token rejected` for a 401 or 403, which means
`TMDB_READ_TOKEN` no longer works, and `catalog request failed` for anything
else. A TMDB answer the catalog rejects as invalid, such as details without a
name, is logged the same way as `catalog response invalid`, naming the lookup
it answered but none of its values; the lookup still fails or serves what it
has. A failed read or write of the title, trailer, or availability cache is
logged as `catalog cache failed`; the page serves what it has, as for a TMDB
failure.

`public/tmdb.svg` is the unmodified approved short logo from the
[TMDB logo page](https://www.themoviedb.org/about/logos-attribution).
The Credits page and the About section of Settings supply the required
attribution notice
([decision](title-availability.md#data-credits-in-settings--2026-12-23)).

## Catalog retention

A title's cached catalog rows stay while anything other than those caches
references the title: a conversation, which every member action and post on
it has, a top 10 entry, a [Not interested](data-and-access.md#not-interested)
status, which has no conversation, a Want to watch save in
[usage telemetry](usage-telemetry.md), a [`#` mention](title-feed.md#mentions)
of it, a [pick](data-and-access.md#our-picks) two friends saved, or an agent's
[recommendation](data-and-access.md#recommendations) of it, waiting or past.
For any other title, the worker's periodic cleanup, about
once a minute, deletes each row 30 days after it expired:

- an availability row 30 days after its refresh came due, which is a day
  after its last fetch or five minutes after a failed attempt;
- a trailer 30 days after it expired, likewise;
- the title's details once neither remains, 30 days after they expired.
  Details expire a day after they are fetched, at a failed refresh's retry
  time, or, for a search result whose details never loaded, when search
  stored it. Migration `038-title-stored-at.sql` adds `title.stored_at` for
  that last case, which the previous release ignores; titles stored before
  it count from the migration.

A person's [page](cast-and-crew.md#person-page-implementation) goes 30 days
after its data expired by the same rule as details, since nothing references
it.

Search results are the title rows that search stores, so they go the same
way. A page, list, or search that shows a title refreshes what it needs, so
only titles that no one has looked at for about a month lose their rows, and
a later visit fetches the title as one never stored.
[Issue #377](https://github.com/jubishop/screenr/issues/377) settled these
periods as routine; `tests/app/retention.test.ts` covers them.

## TMDB user score — 2026-10-30

**Decision:** Show TMDB's user score, the average rating TMDB members give a
movie or show, on title pages and on every title card that shows
[release status](title-availability.md#release-status-on-title-pages-and-cards--2026-10-16),
in the web app and the iPhone app. Show the TMDB logo followed by the score
as a whole percentage, such as 73% for TMDB's 7.3 out of 10. Show no score
when fewer than 20 TMDB members have rated the title, which also covers
unreleased titles that TMDB reports as 0 with no votes. Take the score from
the title details and search results Screenr already requests, so it adds no
provider, key, or request.

Title cards [lose the score](interface-design.md#less-text-on-title-cards--2026-12-26)
by a decision of 2026-12-26, which leaves it on title pages only.

**Why:** [Issue #339](https://github.com/jubishop/screenr/issues/339) asked
for Rotten Tomatoes scores. After the findings below, the user chose TMDB's
score instead, with the placement, format, and vote threshold above. No
further reason was stated. A percentage keeps the score apart from members'
[1-to-5 star ratings](product-brief.md#ratings-and-written-reviews--2026-09-04),
and the logo credits the source.

**Tradeoff:** The score is TMDB members' rating, not critics'. Titles with
fewer than 20 votes show nothing. The rejected alternatives were Rotten
Tomatoes scores through MDBList, OMDb, or scraping; title pages and search
results only; title pages only; plain "TMDB 73%" text; the raw score out of 10; and
thresholds of 1 and 100 votes.

**Rotten Tomatoes findings (2026-10-30):** Rotten Tomatoes' own API serves
only approved, licensed partners and no longer supports unofficial projects,
according to the [Fandango developer page](https://web.archive.org/web/20220319011123/https:/developer.fandango.com/rotten_tomatoes),
and its logos need permission under its
[licensing terms](https://www.rottentomatoes.com/help_desk).
[MDBList](https://docs.mdblist.com/docs/api) offers critic and audience
scores for movies and TV by TMDB ID with a free key of 1,000 requests a day,
but relays them without Rotten Tomatoes' license.
[OMDb](https://www.omdbapi.com/) returns them for movies only; a reply on its
[issue tracker](https://github.com/omdbapi/OMDb-API/issues/147) gives legal
reasons for TV getting none.
Scraping rottentomatoes.com would break its terms of use.

### TMDB user score implementation

This implements the decision above for the server, the web app, and the
iPhone app.

**Source.** TMDB's `vote_average`, out of 10, and `vote_count` arrive in the
movie and TV details and the multi search results Screenr already requests,
so the score adds no provider, key, or request. `parseScore` in
`src/server/title-score.ts` keeps an average that is a number from 0 to 10
and a count that is a whole number from 0. A missing or non-numeric value,
an average outside 0 to 10, or a negative or fractional count becomes null,
which shows no score.

**Storage.** [`db/034-title-score.sql`](../db/034-title-score.sql) adds the
nullable `title.vote_average` and `title.vote_count` columns, which the
previous release ignores. They follow the [title details](#title-details)
cache: each refresh stores the details' votes with the rest of the details,
so a successful refresh whose votes are missing or invalid clears them, and
a failed refresh keeps the stored ones. A search stores a new result's votes
with its summary, so the result has a score before its details load, and
never replaces a stored title's votes. The migration marks no title due:
a title stored before it shows a score once its details next refresh, which
happens when a page or list shows it a day or more after its last fetch.

**Score.** `tmdbScore` derives the score each time the server sends a
screen: the average times 10, rounded to the nearest whole number with
halves rounding up, such as 73 for 7.3 or 7.25 and 72 for 7.249. It is null
when fewer than 20 members (`minimumVotes`) rated the title or either value
is unusable, which also covers unreleased titles at 0 with no votes.

**Payload.** Title screens send `tmdb_score` beside `release`, and every
title list item that carries `release`, including
[In theaters](want-to-watch.md#in-theaters) lists, carries `tmdb_score` too.
Its type is `TmdbScore` in `src/shared.ts`: the whole percentage from 0 to
100, or null for no score. Clients never compute it, and show it only on title
pages. List items [still carry it](interface-design.md#less-text-on-title-cards--2026-12-26)
for released iPhone builds that show it on title cards. It was a new optional
field, so older iPhone builds ignore it and `SCREENR_IOS_MINIMUM_BUILD` stayed
unchanged
([additive payloads](data-and-access.md#changes-that-app-builds-depend-on)).
`getTitleReleases` and `withViewingOptions` return it beside each title's
release status.

**Web.** `TitleStatus` in `src/components/title-status.tsx` shows the
unmodified `public/tmdb.svg`, with the alt text "TMDB", followed by the
percentage, such as 73%. The logo is about as tall as the capitals beside it.
`src/components/title-view.tsx` draws it, without a release status, for the
score's line
[above the synopsis](#score-and-rotten-tomatoes-link-above-the-synopsis--2026-12-23).
The Credits page's TMDB notice covers attribution.

**iPhone.** ScreenrKit decodes `tmdb_score` as an optional `TMDBScore` on
title screens, so a payload without it decodes and shows no score, and skips
it on list items. `TMDBScore.text` is the percentage, such as "73%". The app's
`TMDBLogo` asset is the same unmodified SVG, kept as a vector. The title
page's `TitleScoreLine` shows the logo, scaled with Dynamic Type, and the score
[above the synopsis](#score-and-rotten-tomatoes-link-above-the-synopsis--2026-12-23).

**Tests.** `tests/app/title-score.test.ts` covers rounding, the 19- and
20-vote boundary, missing and invalid values, the cache and a failed
refresh, the title lists, and search summaries, against a fake TMDB and the
real database, and checks that no request is added.
`tests/browser/title-score.spec.ts` checks the logo and score directly above
a title page's synopsis at desktop, mobile, and 320px widths, that fewer than
20 votes show none and leave no gap, and that Find a title and Watch together
cards never show one.
`tests/app/ios-assets.test.ts` checks that the app's logo is the web's file.
On the iPhone, ScreenrKit's `TMDBScoreTests` read a title page's score and
cover missing and null ones, and the UI tests check the score on the
`screen/title/in-theaters` title page and its absence from title rows.

## Rotten Tomatoes link — 2026-12-04

**Decision:** Every movie and TV title page, in the web app and the iPhone
app, links to the title's own Rotten Tomatoes page when Wikidata records it,
found through the Wikidata ID that TMDB gives for the title. A title Wikidata
doesn't record shows no link.

**Why:** The user asked for a link to each title's Rotten Tomatoes page on
its title page, which
[issue #732](https://github.com/jubishop/screenr/issues/732) tracks, accepted the recommendation to cover movies as well as TV,
and chose exact pages only. No further reason was stated.

**Tradeoff:** Titles Wikidata lacks, often new or obscure ones, show no link.
Wikidata becomes a catalog provider, though it needs no key. The rejected
alternatives were falling back to a Rotten Tomatoes search for the title's
name, a search link for every title, and TV title pages only.

**Findings (2026-12-04):** TMDB's
[external IDs](https://developer.themoviedb.org/reference/movie-external-ids)
for a movie or show include its Wikidata ID. Wikidata's
[Rotten Tomatoes ID property, P1258](https://www.wikidata.org/wiki/Property:P1258),
holds the page path, such as `m/subway` for a movie or `tv/sherlock` for a
series, under the formatter URL `https://www.rottentomatoes.com/$1`. A check
that day found `tv/severance` on Severance's item, which Wikidata matches to
TMDB TV ID 95396. Wikidata's structured data is
[CC0](https://www.wikidata.org/wiki/Wikidata:Licensing). The
[Rotten Tomatoes findings](#tmdb-user-score--2026-10-30) still apply: its
logos need permission, so the link is text.

### Rotten Tomatoes link implementation

This implements the decision above for the server, the web app, and the
iPhone app.

**Wikidata item.** Movie and TV details append `external_ids` to the
request Screenr already makes, such as
`append_to_response=release_dates,external_ids`, so the link adds no TMDB
request. `parseWikidataId` in `src/server/title-rotten-tomatoes.ts` reads
`external_ids.wikidata_id`, an item ID such as Q190050, or none when TMDB
gives null. [`db/050-title-rotten-tomatoes.sql`](../db/050-title-rotten-tomatoes.sql)
adds the nullable `title.wikidata_id`, `title.rotten_tomatoes_id`, and
`title.rotten_tomatoes_refresh_after` columns, which the previous release
ignores. The item follows the [title details](#title-details) cache, title
lists' refreshes included. Missing or malformed external IDs keep the stored
item, fail nothing else, and are logged once as `catalog response invalid`
with `part` `external_ids`. A refresh that brings another item makes the ID
due for a lookup, and one without an item clears the ID. The migration marks
no title due, so a title stored before it gets its link at its next details
refresh.

**Lookup.** Only a title page asks Wikidata, so title lists and search never
do. It asks when the title has an item and `rotten_tomatoes_refresh_after`
is unset or past, after its details are current or refreshed, for the item's
P1258 statements from Wikidata's REST API:
`GET https://www.wikidata.org/w/rest.php/wikibase/v1/entities/items/<item>/statements?property=P1258`,
with the User-Agent `Screenr (https://github.com/jubishop/screenr)` that
[Wikimedia's policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy)
asks for and no personal contact. Wikidata redirects a merged item to the one
it became, which is followed. `parseRottenTomatoesId` takes a preferred-rank
value over a normal-rank one, then the first listed, and skips deprecated
statements, statements without a value, and values that aren't the kind's
page: a movie needs P1258's `m/` form, `m/[0-9A-Za-z_][-0-9A-Za-z_'.]*`, and
a show a series-level `tv/[-0-9a-z_']+`, without a season or episode. Those
patterns come from P1258's format constraint on 2026-12-10. A successful
lookup stores the ID it found, or none for an item without a usable value or
one Wikidata answers 404 for, and the next lookup waits a day. A failed
request, a timeout,
or an answer without the statement list's shape keeps the stored ID, or
shows no link for a title never resolved, and waits five minutes; each is
logged once for each member request as `wikidata request failed`, with
Wikidata's status or the error, or `wikidata response invalid`.

**Time.** The lookup has two seconds, cut short to end when the title's
details could have: two seconds after the page's read starts for a stored
title, and eight for a title never stored. With less than a second left,
such as after a slow details refresh, the lookup waits for the page's next
read. So a lookup never holds a title page longer than its details could,
and a new title usually shows its link on its first view.

**Payload.** Title screens send `rotten_tomatoes_id`, the page's path or
null, beside `content_rating`. Its type is `RottenTomatoesId` in
`src/shared.ts`, and `rottenTomatoesURL` gives
`https://www.rottentomatoes.com/<id>`. The server checks the stored value
against the kind's pattern again as it sends it, and title lists don't carry
it. It is a new optional field, so installed iPhone builds ignore it and
`SCREENR_IOS_MINIMUM_BUILD` stays unchanged
([additive payloads](data-and-access.md#changes-that-app-builds-depend-on)).

**Web.** `TitleStatus` in `src/components/title-status.tsx` takes the ID
only on the title page, where a plain "Rotten Tomatoes" text link, with no
logo, follows the TMDB user score
[above the synopsis](#score-and-rotten-tomatoes-link-above-the-synopsis--2026-12-23),
goes beneath it where the line is too narrow for both, or stands alone without
a score. It opens in a new tab.

**iPhone.** ScreenrKit decodes `rotten_tomatoes_id` as the optional
`TitleScreen.rottenTomatoesId`, so a payload without it decodes with none,
and `rottenTomatoesURL` gives the page. `TitleScoreLine` in
`ios/Screenr/TitlePage/` shows a "Rotten Tomatoes" `Link` after the score,
[above the synopsis](#score-and-rotten-tomatoes-link-above-the-synopsis--2026-12-23),
or beneath it where the line is too narrow for both, which opens in the
browser. The link's hit area is 44 points tall, but only its words take up
room, so the line sits as near the actions and the synopsis as the score
alone would.

**Tests.** `tests/app/title-rotten-tomatoes.test.ts` covers a movie's and a
show's ID, titles without an item, items without a valid ID for the kind,
rank order, a merged item, failed, invalid, and unanswered lookups that keep
the stored ID and their log lines, the lookup's time limit, a refresh that
changes or drops the item or brings malformed external IDs, and title lists
and search that store the item without asking Wikidata, against a fake TMDB,
a fake Wikidata, and the real database, and checks that no TMDB request is
added. Tests reach Wikidata only through `SCREENR_TEST_WIKIDATA_URL`, a
loopback server; with the test catalog and without it, a lookup fails
without leaving the machine. `tests/browser/title-rotten-tomatoes.spec.ts`
checks the link's address, new tab, place after the score and above the
synopsis, and contrast on a movie and a show page, through the browser
catalog's fake Wikidata, at desktop, mobile, and 320px widths, the link without
a score, its place beneath the score at 200% text size, and no link without an
item. In the iPhone fixtures, Night Crossing links to `m/night_crossing` and
Harbor Lights to `tv/harbor_lights`. ScreenrKit's `TitlePresentationTests`
decode them, a title without one, and a payload without the field, and the UI
tests' `TitleTests` check the link and its place on every `screen/title`
fixture. `screen/title/long-synopsis`, where The Quiet Orchard links to
`m/quiet_orchard`, has a score too, and `TitleHeaderTests` checks their line
there at the default text size, xxLarge, and the largest.

## Score and Rotten Tomatoes link above the synopsis — 2026-12-23

**Decision:** On title pages, in the web app and the iPhone app, the TMDB user
score and the Rotten Tomatoes link leave Where to watch for a line of their own
in the [title page header](interface-design.md#title-page-header--2026-12-23),
after the actions and directly above the synopsis. The
[release status](title-availability.md#release-status-on-title-pages-and-cards--2026-10-16)
stays at the top of Where to watch, and title cards keep the score beside it.

**Why:** The user didn't see why a score and a review site's link were under
Where to watch. Neither says where to watch the title: they were there only
because the release status was, and they joined its line. The user chose the
spot from mockups of the iPhone app, without giving a reason for it.

**Tradeoff:** The line adds a row above the synopsis. The rejected alternatives
were under the title beside the poster, which was the recommendation because
that space is mostly empty, and between the synopsis and friends' activity.

## Content rating — 2026-12-07

**Decision:** Every movie and TV title page, in the web app and the iPhone
app, shows the title's US content rating, such as PG-13 or TV-MA, as a small
outlined badge at the end of the kind-and-year line above its name:
"MOVIE · 2024 · PG-13". Title cards don't show it, and a title without a
usable US rating shows the line unchanged.

**Why:** The user asked to see each title's rating on its detail page, which
[issue #751](https://github.com/jubishop/screenr/issues/751) tracks, and
chose the kind-and-year line. No further reason was stated.

**Tradeoff:** The rejected placements were beside the release status and
TMDB score at the top of Where to watch, and next to the title's name in
the heading.

**Findings (2026-12-07):** TMDB gives a movie's ratings as the
`certification` of each entry in its
[release dates](https://developer.themoviedb.org/reference/movie-release-dates),
which Screenr already appends to movie details, and a show's as the `rating`
of each country in its `content_ratings`, which can be appended to TV
details, so the rating adds no TMDB request.

### Content rating implementation

This implements the decision above for the server, the web app, and the
iPhone app.

**Source.** A movie's rating is a `certification` in the US result of the
`release_dates` that movie details already append. A show's is the US
`rating` in `content_ratings`, which TV details append through
`append_to_response=content_ratings`, so the rating adds no request.
`parseContentRating` in `src/server/title-content-rating.ts` takes a movie's
first certification that isn't blank from a theatrical release (TMDB type 3),
else from a limited one (type 2), else from any other type, in TMDB's order.
It trims the value and keeps it only when it is on the kind's US list:
TMDB's `/certification/movie/list` and `/certification/tv/list` on
2026-12-10, checked in as `contentRatings` without NR. Movies accept G, PG,
PG-13, R, and NC-17, and shows TV-Y, TV-Y7, TV-G, TV-PG, TV-14, and TV-MA;
no request reads the lists at runtime. NR, a blank value, a value off the
kind's list, and a title without a US entry give no rating, and no other
country's rating stands in. Since the first certified theatrical release
decides, a theatrical NR shows nothing even when a later release is rated.

**Storage.** [`db/048-title-content-rating.sql`](../db/048-title-content-rating.sql)
adds the nullable `title.content_rating` column, which the previous release
ignores. It follows the [title details](#title-details) cache: a successful
refresh stores the current rating or null, and a failed refresh keeps the
stored one. When a movie's `release_dates` or a show's `content_ratings` is
missing or malformed, meaning the part, its results list, or a movie's US
release list, the stored rating stays and the answer is logged once as
`catalog response invalid`, naming the part but none of its values. For a
movie that is the release dates' existing line, and the refresh counts as
failed, as for [release status](title-availability.md#release-status-implementation);
a show's malformed content ratings fail nothing else. The migration marks no
title due, so a title stored before it shows its rating at its next details
refresh. Search stores no rating.

**Payload.** Title screens send `content_rating`, a string or null, beside
`tmdb_score`. Its type is `ContentRating` in `src/shared.ts`. The server
checks the stored value against the list again as it sends it, and title
lists don't carry it. It is a new optional field, so installed iPhone builds
ignore it and `SCREENR_IOS_MINIMUM_BUILD` stays unchanged
([additive payloads](data-and-access.md#changes-that-app-builds-depend-on)).

**Web.** `TitleView` in `src/components/title-view.tsx` ends the hero's
kind-and-year line with " · " and the rating in a `.content-rating` span: a
1-pixel outline in the line's own color, at its size and letter spacing,
that never breaks inside, so the line wraps before the badge at narrow
widths.

**iPhone.** ScreenrKit decodes `content_rating` as the optional
`TitleScreen.contentRating`, so a payload without it decodes with none.
`TitleHeaderView`'s `DetailsLine` shows the kind and year, such as
"Movie · 2024 ·", and the rating in a 1-point rounded outline of the line's
muted color, in its Dynamic Type font with an inset that scales with it. Its
`FlowLayout` moves the badge beneath when the line is too narrow.

**Tests.** `tests/app/title-content-rating.test.ts` covers a movie's choice
among US release types, a show's US rating, titles without a US entry,
blank, NR, and off-list values, the cache with a failed refresh, missing and
malformed parts and their log lines, and title lists and search results
without the rating, against a fake TMDB and the real database, and checks
that no request is added. `tests/browser/title-content-rating.spec.ts`
checks the badge's text, outline, color, size, and contrast on a movie and a
show title page at desktop and 320px widths, and the unchanged line without
a rating. In the iPhone fixtures, Night Crossing is rated PG-13 and Harbor
Lights TV-MA. ScreenrKit's `TitlePresentationTests` decode them, an unrated
title, and a payload without the field, and the UI tests' `TitleTests`
check the badge on every `screen/title` fixture.

## Title trailers

Title pages and waiting
[For you cards](for-you.md#the-poster-plays-the-trailer--2026-12-26) play a
title's trailer. It comes from TMDB's
[movie videos](https://developer.themoviedb.org/reference/movie-videos)
or [TV videos](https://developer.themoviedb.org/reference/tv-series-videos),
which the [title details](#title-details) request appends with `videos`, so
lists store trailers as they refresh details each day, without another
request. The first supported official trailer is preferred,
then the first supported unofficial trailer. Only YouTube videos marked
`Trailer` with a valid video ID and nonempty name are supported. Clips,
teasers, other providers, and malformed records are skipped.

Migration `003-title-trailers.sql` adds a separate public metadata cache.
Successful results, including no supported trailer, last 24 hours. Details
with missing or malformed videos keep the last trailer, are
[logged](deployment.md#failure-logs) as an invalid part, and fail nothing else.
A title page then asks for the videos alone once its details are read, only
when no current trailer is stored. That request times out after two seconds, or
sooner so that it ends when the details could have, as for the
[Rotten Tomatoes link](#rotten-tomatoes-link-implementation). When it fails, or
its answer is malformed, the page keeps the last trailer and retries after five
minutes, and the title details and conversations stay available. Lists never
ask, so a title without a stored trailer has none there. TMDB credentials stay
on the server.

On the web, a title page's poster is the button that plays the trailer, and
nothing loads from YouTube until the viewer presses it
([poster decision](interface-design.md#poster-plays-the-trailer--2026-12-26)).
Pressing it opens the responsive 16:9 player near the top of the page, moves
focus to it, and requests autoplay, which some browsers block until the viewer
presses play in the player. The player stays open through background refreshes,
until the viewer presses the poster again. Under it, a direct YouTube link and
fallback text serve restricted, removed, or otherwise unavailable embeds.

The player uses the `www.youtube.com` embed domain,
[YouTube's inline playback parameters](https://developers.google.com/youtube/player_parameters),
and a minimum height of 200 pixels. It delegates autoplay, encrypted media,
fullscreen, and picture-in-picture to that frame, so a page
`Content-Security-Policy` must allow `https://www.youtube.com` frames and a
`Permissions-Policy` must not deny those features to it. Its iframe
explicitly uses `strict-origin-when-cross-origin` to satisfy
[YouTube's referrer requirement](https://developers.google.com/youtube/terms/required-minimum-functionality#embedded-youtube-player-and-player-api-clients).
This sends the site origin without the title path. The site's default
`no-referrer` policy still applies to other requests.

The catalog tests exercise real HTTP and PostgreSQL boundaries.
`tests/app/title-trailer.test.ts` covers trailers that arrive with the details,
missing and malformed videos, a title page that needs no request of its own,
and the requests a For you read makes. Browser tests
replace YouTube at the network boundary. They check that a title page sends
no YouTube request before the poster is pressed, opening and closing by mouse,
touch, and keyboard, focus on the opened player and then the poster, the
player's delegated features under the page's policy, a plain poster without a
trailer, the badge with and without artwork, the player's place at desktop,
390px, and 320px widths, in both themes and at twice the text size, the actual
outgoing referrer, and that background refreshes keep the iframe without
reloading it (`tests/browser/title-media.spec.ts`).
Also verify an available real trailer in a local browser before release:
confirm in the network panel that the title page contacts no YouTube domain
before the poster is pressed, press it, check advancing playback on desktop
and mobile, and check the provider link.
Automated provider fixtures do not establish live YouTube availability.

## Season and episode lists

The TV discussion composer's
[Season and Episode pickers](title-feed.md#season-and-episode-labels) read
TMDB's [TV series details](https://developer.themoviedb.org/reference/tv-series-details)
and [TV season details](https://developer.themoviedb.org/reference/tv-season-details)
through the `seasons` and `episodes` actions. `titleSeasons` and
`seasonEpisodes` in `src/server/catalog.ts` request them only when a member
opens the composer or chooses a season, with a five-second timeout, within
the member's [request limits](data-and-access.md#request-limits). The
browser keeps them for that page; the server caches nothing. Seasons and
episodes need positive whole numbers. Specials, TMDB's season 0, are left out
because a label reads "Season N". A season without a name shows "Season N",
and an episode without one shows only its number. A movie ID returns not
found, a TMDB 404 returns not found, and other TMDB failures or malformed
lists return a 502 catalog error, so the post has no label.

## Shared links

The iPhone app's [share extension](../ios/README.md#share-extension) sends the
link and any text another app shared to the `resolve-title` action, such as
`GET /api/screenr/resolve-title?url=…&text=…`. It answers
`{ title, query }`: the stored title the link names, or `title: null` with
the text the extension's search starts from, which may be empty.
`resolveSharedTitle` in `src/server/shared-links.ts` reads the link, or the
first web link in the text when the share has none:

| Link | Result |
| --- | --- |
| TMDB, such as `themoviedb.org/movie/550-fight-club` or a season or other page of `/tv/1396` | That movie or show. |
| IMDb, such as `imdb.com/title/tt0111161/` or a localized `/de/title/…` | TMDB's [find by IMDb ID](https://developer.themoviedb.org/reference/find-by-id), five-second timeout: its movie, or its show, which an episode's or season's ID also names. |
| JustWatch, such as `justwatch.com/us/movie/dune-2021` or a season of `/us/tv-show/severance` | The IMDb ID on the title page, through TMDB's find. |
| Netflix, such as `netflix.com/title/80057281` | A search for the name in the title page's heading. |
| Anything else | A search for the shared text. |

The title then loads like any title page's, stored if it was not. A TMDB 404,
an IMDb ID that TMDB does not know, or a JustWatch page without exactly one
IMDb ID gives a search, as do other links. Other TMDB failures return the
usual 502 catalog error. A link over 2,048 characters returns 400, and only
the text's first 1,000 characters count.

**JustWatch and Netflix findings (2026-10-14):** neither site offers a public
API for this. JustWatch's title pages embed the title's IMDb ID in their page
state, exactly one per page on every title page checked, and most carry
JSON-LD with the name. Netflix's title pages have only `Netflix` as their
`<title>`, no Open Graph title or JSON-LD, and no other catalog's ID; their
first `<h1>` holds the title's name. TMDB has no Netflix IDs, so a Netflix
link cannot name a title directly; the extension's search starts from that
name instead, and the member picks the title. Shared Netflix links checked:
Stranger Things, Breaking Bad, Squid Game, and Dark.

The server requests only the shared page's own path on
`https://www.justwatch.com` or `https://www.netflix.com`, follows at most
three redirects within that site, stops after five seconds, and reads at most
5 MB; title pages run about 1 to 1.5 MB. A failed page leaves the search: the
JustWatch link's name, such as "dune" from `dune-2021`, or the shared text.
That page, or one without exactly one IMDb ID or a heading that names the
title, also [logs](deployment.md#failure-logs) `shared page failed` with the
site and the reason, never the path or the shared text, so a site that blocks
the server or changes its markup shows.
No other site is fetched. Tests serve both sites' pages from a loopback
server named by `SCREENR_TEST_PAGES_URL`.

The search text is the name in quotes, if any, or the text without links,
site names such as "Netflix" or "IMDb", a leading "Watch" or "Check out"
beside them, and a trailing year or kind, such as "Fight Club" from "Fight
Club (1999) - IMDb" and "Stranger Things" from "Check out Stranger Things on
Netflix!". It is at most 120 characters, the search's limit.
`tests/app/shared-links.test.ts` covers each source against fake TMDB and
page servers, along with the redirect and size limits, a dropped connection,
and the failure line for each reason.
