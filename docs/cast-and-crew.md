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
