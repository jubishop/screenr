---
status: current
---

# Watch together

Watch together helps friends find something they both want to see.
[Issue #26](https://github.com/jubishop/screenr/issues/26) tracks implementation.
The decisions below were accepted in the product interview.

## Accepted decisions

### Watch together entry point and participant scope — 2026-09-07

**Decision:** Add a Watch together link to an accepted friend's profile.
Open a dedicated page that compares the signed-in viewer's and friend's
Want to watch choices. The first interface covers these two people. Keep
the implementation flexible enough to support more participants later.
Apply the existing friendship and blocking rules.

**Why:** The user wants to help friends decide what to watch together and
sees potential value in comparing more than two people's choices later.

**Tradeoff:** The first interface has no group-selection controls. The
decisions below define the page behavior.

### Watch together shared titles — 2026-09-07

**Decision:** Include every title that both participants currently mark
Want to watch. Exclude titles that only one participant has marked. Use
current choices, so removing Want to watch removes the title from the
shared results.

**Why:** The user specified every shared title when asked whether to show
shared choices or everything either participant has added.

**Tradeoff:** Titles wanted by only one participant do not appear as
suggestions in this view.

### Watch together ordering — 2026-09-07

**Decision:** Order shared titles by when they most recently became a
shared Want to watch choice, newest first. For two people, this is the later
of their current Want to watch additions. Adding a title again after
removing it can make it a new shared match.

**Why:** The user accepted newest shared matches first so new options are
easy to notice.

**Tradeoff:** Alphabetical order would make a known title easier to find,
but it would not surface new shared choices first.

### Watch together title-type filter — 2026-09-07

**Decision:** Provide All, Movies, and TV filters. Select All by default.
Each filter preserves the newest-shared-first ordering.

**Why:** The user accepted the filter so participants can narrow the list
to the kind of title they feel like watching.

### Watch together title actions — 2026-09-07

**Decision:** Selecting a result opens its existing title page. Users change
their Want to watch choice there. The Watch together page provides browsing
and filtering, with no inline changes to title choices.

**Why:** The user chose to use the existing title pages for changes.

### Streaming services from either participant — 2026-09-10

**Decision:** Compare each shared Want to watch title with the streaming
services saved by either participant. A matching service held by one person
is enough; both people do not need the same service. Show matching titles
first. Keep shared titles without a matching service in a separate section
below, explaining that neither person has a listed service for them.
Preserve the existing shared-choice ordering within each section.

This extends the earlier single-list presentation. It does not change the
requirement that both participants currently want to watch each title.
Implementation is tracked in [issue #93](https://github.com/jubishop/screenr/issues/93).

**Why:** The user wants Watch together to prioritize titles the pair can
watch using a service one of them has, while retaining their other shared
choices below.

### Free options qualify automatically — 2026-09-10

**Decision:** A reported free or ad-supported US option also puts a shared
title in the top section, even when neither participant selected that
service. Label the free option clearly. Paid rental and purchase offers do
not qualify.

**Why:** The user accepted including these options because they do not
require a paid subscription.

The [optional free services decision](product-brief.md#optional-free-services--2026-12-04)
lets the viewer turn this off.

### Prompt to save streaming services — 2026-10-12

**Decision:** When the viewer has no saved streaming services, show a short
note above the Watch together results: "Save your streaming services to see
what you can watch right now." Link it to the streaming services setting on
the Account page. The note does not change which titles appear or their
order.

**Why:** The user accepted the prompt after the 2026-10-12
[design review](interface-design.md) found that a viewer without saved
services sees shared titles under "Not on your services" with no hint about
the cause.

### At home and In theaters modes — 2026-10-16

**Decision:** Keep the single Watch together link on a friend's profile.
The page switches between At home and In theaters, with At home selected
by default. At home is the comparison described above, unchanged.
In theaters lists shared movies that are in US theaters now, following the
[In theaters decision](title-availability.md#in-theaters-from-a-recent-us-theatrical-date--2026-10-16).
It shows no showtimes, theater locations, or ticket links, and uses no
member location.

**Why:** The user wants one Watch together option for watching at home and
another for going out to a theater. They chose in-theaters status alone
because showtimes need a separate, usually paid, provider and a member
location setting.

**Rejected alternatives:** Two separate links on the friend's profile.
Adding showtimes and nearby theaters. Filing the data source as research
first.

Since 2026-12-19, At home leaves out theater-only movies, as the
[At home decision](product-brief.md#in-theaters-on-want-to-watch-pages--2026-10-16)
records.

[Issue #311](https://github.com/jubishop/screenr/issues/311) implemented it
for the web, as described under [Implementation](#implementation), and
[issue #312](https://github.com/jubishop/screenr/issues/312) brought it to the
iPhone app, as [the iPhone app](want-to-watch.md#iphone-app) describes.

### In theaters uses shared choices — 2026-10-16

**Decision:** In theaters includes only movies that both participants
currently mark Want to watch, the same rule as At home.

**Why:** The user chose to keep the shared-choice rule.

**Tradeoff:** The list will often be short or empty, because a movie must
be both a shared choice and in theaters now. The rejected alternative
listed movies that only one participant wants below the shared ones.

### Unknown release data in In theaters — 2026-10-16

**Decision:** When a movie's release data cannot be loaded, In theaters
lists it in a separate Availability unknown section below the list instead
of leaving it out. This applies to Watch together and to
[Want to watch pages](product-brief.md#in-theaters-on-want-to-watch-pages--2026-10-16),
matching the Availability unknown section At home already uses.

**Why:** The user accepted this.

**Rejected alternative:** Leaving such movies out of In theaters.

### The selected mode stays in the URL — 2026-10-16

**Decision:** The page URL records the selected mode, such as
`mode=theaters`, so reloading the page keeps At home or In theaters. A URL
without the mode opens At home. This applies to Watch together and to Want
to watch pages.

**Why:** The user accepted keeping the choice in the page address.

**Rejected alternative:** Starting in At home on every reload, as the
title-type filter resets to All.

### Our picks — 2026-12-23

**Decision:** A member can save a title to watch with one friend, from its
title page or the watch status menu, even when both have already seen it. The
pair's Watch together page lists these under **Our picks**, above the titles
both want to watch, and says who added each.

- **Separate pairs:** each pick belongs to two friends, who alone can see it.
  Saving a title with several friends makes a separate pick with each, and
  watching it with one leaves the others open.
- **Button text:** "Watch with Maya" offers the last friend picked in one tap.
  Once saved it reads "With Maya", or "With 3 friends" for several, and never
  lists several names; the sheet it opens does. An arrow, not the word
  "Change", leads to the other choices. At larger text sizes the friends'
  photos go and the text wraps.
- **Notification:** saving a pick notifies the friend in the bell, by iPhone
  push under its own setting, on by default, and in activity email for members
  who turned that on. Removing a pick or marking it watched sends nothing
  about the pick.
- **Watched together:** takes the pick off both people's list and sets the
  member's own status to Finished, dated today, even when it was already
  Finished. The friend's status stays as it was. A changed status sends the
  usual [friend activity](notifications.md#friend-activity-notifications--2026-11-09)
  alert, which doesn't say who watched.
- **Matching names:** when friends a title is saved with share a display name,
  the panel adds each one's @username beside the name and in the screen reader
  label of their actions. The button adds it for the friend it names when any
  other of the member's friends has exactly the same display name, whether or
  not the title is saved with them: "Watch with Maya @mayalee", then "With
  Maya @mayalee". Every other friend shows the name alone.
  [#1005](https://github.com/jubishop/screenr/issues/1005) added this to the
  panel on the web, and
  [#1007](https://github.com/jubishop/screenr/issues/1007) to the button.

[Issue #1000](https://github.com/jubishop/screenr/issues/1000) built the
server and the web, as [Our picks](#our-picks) describes, and
[#1001](https://github.com/jubishop/screenr/issues/1001) the
[iPhone app](../ios/README.md#our-picks).

**Why:** Shared Want to watch choices can't hold a movie both people have
finished and would watch again. The user accepted a friend's proposal for
this, chose the shorter button text so it fits larger text sizes, and accepted
the recommended notification and Watched together behavior. Without a username,
two friends of the same name look and sound alike in the panel, where a member
removes a pick or marks it watched, and on the button, where one tap could
alert the wrong friend unnoticed; adding it only for them keeps the other rows
and buttons short at larger text sizes.

**Rejected alternatives:** One group plan that everyone picked can see. "Saved
with 3 friends", and a button that never names anyone. A bell notification
alone, or none. Watched together as a second way to only remove the pick, or
as a dated history the pair shares. Sending no friend activity alert for it,
or leaving out the friend who watched. Usernames on every saved friend, as in
the list to pick from, or on none. The button's username only in its screen
reader label, or not at all.

## Implementation

The profile link opens `/watch-together?with=<friend-username>`. The signed-in
viewer is always a participant. The page accepts exactly one friend; missing,
repeated, self, and inaccessible participant requests do not return a comparison.
The server uses the same current friendship and blocking rules as private feeds.

`src/server/watch-together.ts` reads participants, permissions, and active
Want to watch choices in one PostgreSQL snapshot. It groups by title identity
and requires a choice from every participant. The query accepts a participant
list to support a future group interface without a separate pair-specific data
model. This does not expose group selection or establish future group rules.

The latest participant addition determines the shared date. Replies and
recommendations do not affect it. Equal dates sort by title name, then title ID,
for stable results. The query returns every match without a feed-sized limit.
The shared-choice query needs no persistent private cache. Issue #93 adds
member service selections in `db/009-streaming-services.sql`. After the
permission check, the server combines the participants' selected service
identities and reads viewing options through the existing availability cache.
It returns only the services matching each shared title, not either person's
full settings or whose service matched.

The page shares the search result title card in
`src/components/title-card.tsx`. [Our picks](#our-picks) come first, then
the shared titles that aren't picks under **Both want to watch**, whose
sections the rest of this page describes. Its All / Movies / TV filter covers
both and stays selected
during background refreshes, including a failed one that hides the list until
the next read, as on the iPhone; opening or reloading the page starts with
All. At home leaves out the shared
[movies only in theaters](want-to-watch.md#movies-only-in-theaters) through
`atHome`, as Want to watch pages do. The payload's `hasSharedTitles` says
whether the pair shares any title, those included, so empty states
distinguish no shared choices ("No shared titles yet.", with Find a title),
shared choices that are all movies only in theaters ("Only in theaters right
now.", with a See In theaters link to In theaters), and no matches for the
selected title type. iPhone builds from before
[issue #907](https://github.com/jubishop/screenr/issues/907) ignore
`hasSharedTitles` and say "No shared titles yet." in the second case.
**Ready to watch** contains titles with a matching saved
service, by subscription or free, or any free option. **Not on your services**
keeps other known shared choices below. Either participant's saved services
count, but only the viewer's own
[Count free services](title-availability.md#viewing-access) setting decides
whether other free options do, as on their Want to watch pages; the payload's
`countFreeServices` carries it. With it off, the page says "Your services
first" and "On a service either of you has.", and drops "or offer free
viewing" from Not on your services. **Availability unknown** keeps failed lookups separate. Each
section preserves newest-shared-first ordering. Service notes use broad
identities without plan or reseller labels. The server reports only whether
the viewer has saved services. Without any, the page shows the prompt above
the results, linked to `/account#streaming-services`.

The existing screen refresh checks choices and access every three seconds
while visible and when the page becomes visible again. A failed refresh
clears private results until a successful read. Unfriending or blocking
makes the comparison unavailable on the next access check. Data already
delivered to a browser cannot be retracted.

`/watch-together?with=<friend-username>&mode=theaters` opens In theaters;
the URL without the mode stays At home. The server reads the same
participants, permissions, and shared choices in the same snapshot, then
keeps the shared movies with In theaters status, and those whose release
data cannot be loaded, through `inTheaters`, newest shared first. It reads
neither participant's streaming services and no viewing options, so the
payload has no `viewerHasServices`. The page shows the At home and In
theaters switch between the heading and the list, hides the title-type
filter and the save-services prompt, and lists the [picks](#our-picks) in
theaters, then **Both want to watch**, then **Availability unknown**, with
"No shared movies in theaters." when none are showing. Title links keep `?from=watch_together`. Refreshes and access
checks are unchanged. [In theaters on Want to watch pages](want-to-watch.md#in-theaters)
describes the mode parameter, the shared list, and the payload.

### Our picks

`src/server/picks.ts` holds the [picks](#our-picks--2026-12-23), and
[Our picks](data-and-access.md#our-picks) describes their storage, access, and
the `pick` action. `src/components/watch-pick.tsx` holds the controls.

- **Where:** the button has a row of its own beneath a title page's
  [tiles](interface-design.md#title-page-header--2026-12-23), and is the first
  item of a full feed entry's watch status menu. The title page's own status
  menu and For you don't repeat it. A member with no friends has neither.
- **Button:** "Watch together" opens the friends to pick from. Once the member
  has picked someone, an unsaved title reads "Watch with Maya", which saves it
  in one tap, beside an arrow to the friends. A saved title reads "✓ With
  Maya" or "✓ With 3 friends" and opens those friends. The one friend it names
  gets a username where [names match](#our-picks--2026-12-23).
- **Panel:** it says who can see a pick, then lists the friends by the last one
  picked and then by name, with a search over names and usernames. For a saved
  title it lists each friend, with the username only where
  [names match](#our-picks--2026-12-23), and See our list, Watched together,
  and Remove from our list, then Save with another friend for those left.
  Escape, an outside press, or moving focus elsewhere closes it. A choice
  returns focus to the button, and Escape to whichever of the button and its
  arrow opened it. In a feed it takes the menu's place, and focus returns to
  the status button.
- **Larger text:** the button's words wrap at any width, and its photos give up
  their room once its text passes 21px, about a third above its usual size.
- **Page:** `picks` in the payload holds the pair's picks, newest first, each
  with `addedBy`, the user ID of the friend who added it, and otherwise a
  shared title's fields. At home lists every pick, with its viewing options
  and release status, even a movie only in theaters. In theaters lists those
  in theaters now, and puts one whose release data could not be loaded under
  Availability unknown.
- **In both lists:** `titles` still holds every title both want to watch, picks
  included, so builds that don't know `picks` lose nothing; newer clients show
  such a title in Our picks alone. When every shared title that a mode and the
  filter would show is a pick, the page says "All in Our picks."

The iPhone app has the same button, lists, and sections, in a sheet where the
web has a panel. [Its guide](../ios/README.md#our-picks) describes them.

`tests/app/picks.test.ts` covers who can read and change a pick, its end with
the friendship or an account, the last friend picked, Watched together, and
the notification. `tests/app/in-theaters.test.ts` covers the two modes, and
`tests/browser/our-picks.spec.ts` the controls and the page.
