---
status: current
---

# Find a title suggestions

Show relevant titles before the viewer searches on Find a title.
[Issue #39](https://github.com/jubishop/screenr/issues/39) tracks implementation.
This document records accepted decisions and their implementation.
All decisions follow Screenr's
[privacy and known-people boundary](product-brief.md#privacy-and-the-known-people-circle--2026-09-07).

## Accepted decisions

### Initial action scope — 2026-09-07

**Decision:** Show suggestions before a search. Use Recommend and Want to
watch actions, and exclude titles the viewer has marked with those actions.
Implement this with the two existing actions. Add Watching as a suggestion
source and viewer exclusion when watch-status tracking is implemented.

**Why:** The user accepted this scope after source inspection confirmed
that Watching has no stored state or controls yet. It lets suggestions
ship without expanding this issue into watch-status tracking.

**Tradeoff:** The first implementation cannot use Watching activity.

**Updated — 2026-10-12:**
[Watch statuses in suggestions](#watch-statuses-in-suggestions--2026-10-12)
adds Watching and Caught up as sources and every current status as a viewer
exclusion.

### Viewer exclusions follow current choices — 2026-09-07

**Decision:** Exclude a title while the viewer currently marks either
Recommend or Want to watch. Once both actions are removed, the title can
appear again if it otherwise qualifies for suggestions. A past action
does not permanently exclude a title.

**Why:** The user accepted using current choices for exclusions and making
a title eligible again after both choices are removed.

**Updated — 2026-10-12:** Any current
[watch status](#watch-statuses-in-suggestions--2026-10-12) also
excludes a title, and clearing it follows the same rule.

**Tradeoff:** A title the viewer previously removed can return. Removal
does not act as a permanent dismissal from suggestions.

### Second-degree activity can qualify a title — 2026-09-07

**Decision:** A title can appear when only friends of friends recommend it
or mark it Want to watch. Direct-friend support is not required. Apply the
same viewer exclusions, weighted ranking, and anonymous explanation rules.
When there is no direct-friend activity, use wording such as "N friends of
friends recommend this" without implying that a direct friend also does.

**Why:** The user accepted using second-degree signals to discover titles
that no direct friend has marked.

**Tradeoff:** Some suggestions have no named direct-friend explanation.
Their contributors remain anonymous.

### Ordering and social distance — 2026-09-07

**Decision:** Use a 3:1 weighting: a direct friend's action counts as 3;
a friend's friend's action counts as 1. Compare weighted recommendation
totals first, weighted Want to watch totals second, then the most recent
of those actions. Count each person once per action, even if several mutual
friends connect them to the viewer. A direct friend belongs only to the
direct-friend group and is not also counted as a friend of a friend.

For example, four second-degree recommendations score 4 and can outrank
one direct-friend recommendation, which scores 3. Recommendation totals
take priority over Want to watch totals rather than combining the two
action types into one score.

**Why:** The user accepted giving endorsements priority over interest alone
and requested a lower-weight contribution from friends of friends. The
user selected 3:1 rather than the proposed 4:1 weighting. No additional
reason for the exact ratio was stated.

**Updated — 2026-10-12:** A
[top 10 Recommend](profile-top-ten.md#rank-based-weight--2026-10-12)
multiplies the person's recommendation weight by 1.5 at #10, up to 1.95 at
#1, in both social groups. Direct-friend explanations show the rank and list
top 10 recommenders first; friend-of-friend counts do not mention it.

**Updated — 2026-10-12:** Weighted
[Watching totals](#watch-statuses-in-suggestions--2026-10-12) come after
Want to watch totals and before the most recent action.

**Tradeoff:** This extends discovery beyond direct friends. The anonymous
count decision below defines what can be revealed about second-degree
signals. It does not grant access to another person's posts or discussions.

### Explanations on title tiles — 2026-09-07

**Decision:** Present suggestions as a tiled list. Under each tile's image,
explain why the title appears, including who recommends it or has marked it
Want to watch. Identify direct friends by name; explain friends-of-friends
activity through anonymous counts under the decision below.

**Why:** The user requested visible reasons beneath each title's image.

### Anonymous friends-of-friends explanations — 2026-09-07

**Decision:** Explain second-degree activity with counts such as "N friends
of friends also recommend this" or the equivalent for Want to watch. Do
not identify those people or their mutual-friend connections. Do not return
their names, usernames, avatars, user IDs, activity-entry IDs, or connecting
friendship paths in suggestion display data. Do not provide links or
drill-down controls that reveal who contributed to a second-degree count.
Direct-friend explanations can identify the friends and their actions.

Keep the existing access rules for profiles, posts, reviews, and discussion
threads. Using a second-degree action to suggest a title does not grant
access to that person's activity entry or its replies.

**Why:** The user rejected named second-degree explanations to preserve
privacy and requested anonymous counts instead. The user then reinforced
the close-circle privacy rule and selected 3:1 ranking, retaining the
anonymous exception without allowing second-degree identities here.

**Tradeoff:** Counts reveal that second-degree activity exists, while
withholding attribution to individual people. This is a limited aggregate
exception to the existing direct-friend activity audience, not a broader
change to content access.

### Minimum friends of friends per signal — 2026-10-12

**Decision:** Use a title's second-degree Recommend signal only when at least
three different friends of friends currently recommend it. Apply the same
minimum separately to second-degree Want to watch. Count distinct people
after the existing access, blocking, and viewer-exclusion rules.

Ignore a signal below the minimum entirely: it does not make a title
eligible, does not add to its ranking score (including profile top 10
weights), and does not produce a count label. A title that direct friends'
signals qualify still appears, ranked by those signals alone. This resolves
[issue #107](https://github.com/jubishop/screenr/issues/107).

**Why:** A count of one could identify a person when the viewer's
friend-of-friend group is small, because members can see accepted friends on
profiles. A title that appears without any explanation would also reveal
that someone in the extended circle acted, so signals below the minimum
cannot affect eligibility either. The user first chose a minimum of two, then
changed it to three.

**Tradeoff:** Fewer second-degree suggestions appear while the circle is
small. Per-action minimums keep a label such as "3 friends of friends
recommend this" from describing a smaller group.

**Rejected alternatives:** A minimum of two can still reveal both people when
a viewer knows exactly two friends of friends. A minimum overall
friend-of-friend group size would still let one person's action on a title be
inferred. Keeping below-minimum titles without labels or ranking boosts
would still disclose that someone acted.

**Updated — 2026-10-12:** Second-degree
[Watching](#watch-statuses-in-suggestions--2026-10-12) needs its own three
people.

**Accepted risk — 2026-11-09:** The minimum doesn't stop a member who invites
sock puppets. Signing up through an invitation makes the new member the
inviter's friend, so a member who invites one account, which then invites two
more, gains two friends of friends they control. Once those two mark a title,
a count of three there shows that one real friend of a friend took that
action, and profiles list each member's friends, so a viewer with one
candidate learns who. This exposes a non-friend's friends-only Want to watch,
Recommend, and Watching titles. The owner accepted the risk: "who cares. this
app is not that obsessed with this level of privacy about who recommends
something." The minimum stays three, and invited accounts count like any
other. Counts still never name anyone, so the
[privacy policy](product-brief.md#public-privacy-policy--2026-10-13) stays
accurate. Rejected: leaving out the viewer's invitees and everyone they
invite, counting only people who are friends of two of the viewer's friends,
raising the minimum, and dropping friends-of-friends counts. This resolves
[issue #574](https://github.com/jubishop/screenr/issues/574).

### Watch statuses in suggestions — 2026-10-12

**Decision:** Leave a title out of the viewer's suggestions while the viewer
has any current status on it: Want to watch, Watching, Caught up, Finished,
or Stopped watching. A current Recommend still excludes it as well. Count
friends' current Watching and Caught up statuses as suggestion sources;
Finished and Stopped watching do not count. Compare the weighted Recommend
total first, then Want to watch, then Watching, keeping the 3:1
direct-to-second-degree weighting and the
[three-person second-degree minimum](#minimum-friends-of-friends-per-signal--2026-10-12)
for each action. Explain Watching signals next to the existing explanations,
for example "Maya Chen is watching" and "3 friends of friends are watching".
This resolves [issue #192](https://github.com/jubishop/screenr/issues/192)
and supersedes the Recommend and Want to watch–only sources and exclusions
above.

**Why:** The user accepted the recommended answers. A viewer with a current
status already knows the title. Watching and Caught up both mean the friend
is still watching. No separate reason was stated for leaving out Finished and
Stopped watching or for ranking Watching after Want to watch.

**Tradeoff:** A friend who finished a title suggests it only by also
recommending it. A title the viewer finished or stopped watching stays out of
suggestions until the viewer clears that status.

**Updated — 2026-12-07:** The private
[Not interested](product-brief.md#not-interested--2026-12-07) status also
keeps a title out of the viewer's suggestions. It is never a source or signal
for anyone else's.

### Switching between suggestions and search — 2026-09-07

**Decision:** While browsing suggestions, keep them visible as the viewer
types. Submitting a search replaces suggestions with search results.
Clearing the search box restores suggestions without requiring another
submission.

Normal catalog search can return titles the viewer already recommends or
wants to watch. The viewer exclusions apply only to suggestions.

**Why:** The user accepted this transition between browsing and explicit
search, including automatic restoration when the search box is cleared.

**Tradeoff:** Typing alone does not run a search or filter suggestions.

### Suggestion tile actions — 2026-09-07

**Decision:** Selecting a suggestion tile opens the existing title page.
The viewer reads details and eligible discussions and changes Recommend
or Want to watch there. Do not add inline title actions to suggestion tiles.

**Why:** The user accepted the existing search and Watch together pattern
to keep suggestion tiles easy to browse.

**Tradeoff:** Saving a suggested title requires opening its title page.

### Movies and TV appear together — 2026-09-07

**Decision:** Show movies and TV shows together in one ranked suggestion
list. Do not add type filters, separate sections, or visible movie/TV type
labels to suggestion tiles for now. Title identity still distinguishes
movies from shows for correct links and deduplication.

**Why:** The user rejected the proposed All, Movies, and TV filters and
said the two types can appear together without distinction for now.

**Tradeoff:** Viewers cannot narrow suggestions by title type. This decision
covers the suggestion list; it does not remove existing controls or title
information elsewhere in the app.

### Show all eligible titles — 2026-09-07

**Decision:** Show every eligible title in the agreed ranked order, with
no fixed suggestion limit for now.

**Why:** The user accepted keeping all eligible titles available at this
stage, consistent with Watch together.

**Tradeoff:** The list can become long as the viewer's circle adds titles.

**Superseded — 2026-11-01:** Find a title ranks and caps its suggestion and
Friends recommend lists on the server, applying its filters before the cap,
and refreshes viewing information only for the titles it sends. Titles
below the cap are no longer listed there, though search still finds them.
The user chose this over keeping every eligible title after a repository
review measured a 1.8 MB Find screen with 1,516 suggestions for a
[synthetic one-year circle](development-workflow.md#synthetic-circles)
([issue #375](https://github.com/jubishop/screenr/issues/375)).

## Implementation guidance

The guidance below follows the accepted decisions and existing application
behavior. It describes engineering choices, not additional interview answers.

### Sources and access

- Use active Recommend and Want to watch records and active Watching or
  Caught up progress entries. Removed actions and cleared statuses do not
  qualify or rank a title, even when replies keep their feed entries visible.
  Comments and replies are not recommendation signals or viewer exclusions.
- Exclude titles the viewer currently recommends or holds any current status
  for: Want to watch, an active progress entry, Stopped watching included, or
  the private [Not interested](data-and-access.md#not-interested). Not
  interested is never a source or signal for anyone else's suggestions.
- Derive direct friends from current accepted friendships, subject to
  blocking. Derive friends of friends through two current accepted,
  unblocked friendship edges. Exclude the viewer, direct friends, anyone
  blocked in either direction by the viewer, and anyone more than two
  friendships away. A pending request does not establish an eligible edge.
- Deduplicate each person within their social group and each title by its
  catalog identity. Multiple connecting friends must not multiply a signal.
  A person can contribute once to each of the Recommend, Want to watch, and
  Watching totals; Recommend can go with Watching or Caught up.
- Read eligibility, current actions, viewer exclusions, and aggregates in
  one consistent database snapshot. Return named direct-friend contributors
  and ordinary second-degree person counts for each action. The 3:1 scores
  determine order; they are not the person counts shown in explanations.
- Apply the
  [three-person minimum](#minimum-friends-of-friends-per-signal--2026-10-12)
  to each title's second-degree Recommend, Want to watch, and Watching groups
  after these rules. Drop a smaller group before eligibility, scoring, the
  latest-action tie-break, and the returned counts, so a second-degree count
  is either zero or at least three.
- Do not widen `screenr_can_read` or load second-degree private feed entries
  into browser data to calculate anonymous counts. Existing activity and
  discussion endpoints keep their access rules. Apply the same restriction
  to initial rendered data and subsequent screen API responses.
- Unfriending, blocking, and action changes affect subsequent reads. A former
  direct friend can contribute anonymously only if an eligible two-edge
  connection remains; a blocked person cannot contribute through another
  mutual friend. Removing the final eligible connection removes that signal.
- Read existing stored title metadata for social suggestions. This query
  needs no catalog recommendation service or external title-detail requests.
  Issue #93 adds bounded, cached viewing-option lookups after this query, using
  the existing TMDB provider client and separate saved-service storage.

### Ordering and presentation

- Sort descending by `3 * direct_recommenders + second_degree_recommenders`,
  where a
  [top 10 Recommend](profile-top-ten.md#rank-based-weight--2026-10-12)
  counts 1.5 at #10 up to 1.95 at #1,
  then `3 * direct_want_to_watch + second_degree_want_to_watch`, then
  `3 * direct_watching + second_degree_watching`, then the latest activation
  of an eligible, currently active action or Watching status. Second-degree
  terms and actions come only from groups that meet the minimum. Replies do
  not affect this time. Use title name and catalog ID as stable final
  tie-breaks.
- Use a responsive poster grid with the title and social explanations
  beneath each image. Handle missing posters and singular/plural counts.
  Explain Recommend, Want to watch, and Watching separately and omit
  zero-count claims. A friend who is Caught up reads as watching.
  Keep the tile link keyboard-accessible and readable on phone and desktop.
- Preserve the current screen refresh conventions and the viewer's search
  text and display mode during refreshes. Returning from a title page reads
  current choices, so a newly saved title is excluded from suggestions.
- Treat whitespace-only search input as empty. Clearing it must invalidate
  any in-flight search so a late response cannot replace restored suggestions.
  Likewise, an older request cannot overwrite a newer submitted search.
  Editing a submitted query keeps its existing results until the next submit
  or clear, consistent with the existing submit-based search.
- With no eligible suggestions, show a short empty message and keep search
  available. Do not substitute globally popular titles or explain absence
  using private people or activity. Distinguish empty suggestions from a
  failed load and from a submitted search with no matches.
- A failed suggestion refresh must not continue to present unverifiable
  private social data as current or prevent catalog search. Provide a clear
  retry path and preserve search text.

### Implementation

`src/server/title-suggestions.ts` implements the single-snapshot query.
It separates current direct friends from unique eligible second-degree
people, then filters active actions and Watching or Caught up entries in
`watch_progress`, drops titles the viewer has a current choice for, drops
second-degree groups below the minimum, and aggregates the rest. It sums recommendations in twentieths: 20 for a plain
Recommend or `40 - rank` for a profile top 10 one, times the group weight. It
reads names only for direct-friend attribution, and each named recommender
carries their top 10 rank, top 10 recommenders first. Its explicit response fields contain public title metadata,
direct-friend names/usernames, and anonymous second-degree counts. Ranking scores, second-degree identities, and connecting paths are
not returned. `src/server/screens.ts` includes these suggestions for `/search`
with the [Friends recommend](interface-design.md#friends-recommend-as-a-find-a-title-tab--2026-10-12)
list, and adds viewing options and the viewer's saved service identities.

`src/components/title-search.tsx` owns the search input, results, the tabs, and
tiled suggestions. The read also brings the [For you
tab](data-and-access.md#recommendations-in-find-a-title), whose titles share
its viewing-option read and which clients filter themselves. Results use the
title card in `src/components/title-card.tsx`, shared with Friends recommend
and Watch together; a title without a release date shows only its kind.
`src/components/screen.tsx` keeps search mounted when suggestion reads fail,
clearing social data through the existing screen refresh logic while preserving
search text and submitted results. Search requests have a timeout and an abort
controller. Clearing, submitting a newer query, or leaving the page cancels the
old request; only the current request can publish results or errors. The
existing Poster component accepts responsive image sizes for the grid. The
optional **My services** filter includes the titles that the viewer's saved
services and [Count free services](title-availability.md#viewing-access)
setting make available, as the server's filter below describes. It starts off
and preserves the existing social order.

Find a title lists the 50 highest-ranked titles of each list
([superseded decision](#show-all-eligible-titles--2026-09-07),
[issue #375](https://github.com/jubishop/screenr/issues/375)). Its filters
apply on the server before the cap, so a filtered list still fills to 50:
My services narrows both lists, and the Movies/TV filter and hiding finished
titles narrow Friends recommend. The screen read names them in its path as
`services=mine`, `type=movie` or `type=tv`, and `finished=hidden`, which
`src/member-routes.ts` parses with the route. The web keeps them out of its
address: `src/components/screen.tsx` holds them for the visit, starting with
finished titles hidden, and `screenPath` adds them to each read, including
the page load's, so changing one reads the screen again. The lists already
shown stay filtered in the browser until that read arrives. The iPhone app
sends the same filters from its `FindModel`, starting with finished titles
hidden, and its Siri shortcuts read with finished titles hidden
([iPhone guide](../ios/README.md#find-a-title),
[issue #448](https://github.com/jubishop/screenr/issues/448)). A read without
filters lists every title, finished ones included, as iPhone builds from
before #448 expect; they filter the capped lists themselves. On the server, My
services leaves out titles whose stored viewing options, current or stale,
list no subscription or free option from one of the viewer's services, nor,
while the viewer's Count free services setting is on, any free option,
unless they are upcoming shows coming to one of those services, the
[viewing access](title-availability.md#viewing-access) rule; titles with
unknown options stay in, and clients leave them out with their notice. Every
listed title and search result carries its `access`, `matchingServiceIds`,
and `comingServices`, which the web and the iPhone app filter and mark by. Both
queries score every eligible title, then read title details, gather direct
friends' names, and build JSON only for the listed ones. Viewing options are
read and refreshed only for listed titles, so titles below the cap are not
refreshed from Find. In a
[synthetic one-year circle](development-workflow.md#synthetic-circles), the
screen went from 1,617 suggestions and 920 recommendations in 1.4 MB to 50 of
each in 60 KB. Service notes use broad names, such as AMC+, without
plan or reseller suffixes. Failed availability remains visible with the filter
off; when it is on, a notice explains how to see titles with unknown options.
These additions follow the
[saved-service decision](product-brief.md#saved-streaming-services-and-discovery--2026-09-10).

The submitted query is the `q` parameter of `/search`, which
`src/member-routes.ts` parses and builds like other member parameters. A
new query adds a history entry, resubmitting the current one retries it, and
clearing the box replaces the current entry with `/search`. Draft edits stay
out of the URL. Reloading, Back, and Forward run the URL's search again, so
returning from a result restores its query and results
([#135](https://github.com/jubishop/screenr/issues/135)).

`tests/app/title-suggestions.test.ts` exercises the public screen loader
against PostgreSQL, including weighting, top 10 weights, unique connections, current choices,
blocking, the second-degree minimum, preserved discussions, the 50-title
cap and My services before it, and watch statuses as sources, exclusions,
and a ranking tier. `tests/app/friends-recommend.test.ts` covers Friends
recommend's cap and each filter before it.
Browser coverage in `tests/browser/title-suggestions.spec.ts` uses the real
app and the local catalog fixture to check identity privacy in initial page
data and API responses, Watching explanations, tile layout/navigation, search
transitions, the search URL through history and reloads, delayed responses,
and recovery from network failures. The issue owns the acceptance checklist.

## Scope boundary

Watching and the other
[watch statuses](title-feed.md#watch-progress-entries) shipped in #100, and
[#192](https://github.com/jubishop/screenr/issues/192) added them to
suggestions as [decided](#watch-statuses-in-suggestions--2026-10-12). The
original suggestion issue does not build that tracking, the separately planned Friends recommend view,
inline title actions, permanent dismissals, or global recommendations.
Issue #93 adds the optional service filter described above; title-type filters
remain outside this suggestion view.
It does not expand access to profiles, activity entries, or discussions.
