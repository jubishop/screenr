---
status: current
---

# Interface design

Layout and presentation decisions for Screenr's member pages, and the
browsers they support. Most came from a 2026-10-12 design review of the
phone (390px) and desktop (1366px) layouts with seeded local data. Behavior
rules for feeds stay in the
[unified title feed](title-feed.md) decisions. The review's Watch together
change is recorded with the other
[Watch together decisions](watch-together.md#prompt-to-save-streaming-services--2026-10-12).
[Issue #165](https://github.com/jubishop/screenr/issues/165) and its
sub-issues track implementation. The trailer is tracked in
[#112](https://github.com/jubishop/screenr/issues/112), the other destructive
actions in [#132](https://github.com/jubishop/screenr/issues/132), and the
Friends recommend tab in [#102](https://github.com/jubishop/screenr/issues/102).

## Accepted decisions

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
are [icons](#icon-actions-on-feed-entries--2026-11-09), and a full entry's
title actions, React, Comment, the copy link, and Report fit on one line at
390px; reaction counts can wrap it onto a second. Since
[issue #1002](https://github.com/jubishop/screenr/issues/1002), the web's line
holds [three actions](#three-actions-under-each-post--2026-12-23).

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
[More actions menu](#three-actions-under-each-post--2026-12-23).

### Reply count instead of a Conversation heading — 2026-10-12

**Decision:** Remove the visible "Conversation" heading above an entry's
comments. Keep the reply count as small muted text above the comments, using
"1 reply" for a single reply. Keep "Conversation" as the accessible name of
the comment section. Entries without comments continue to show neither the
count nor a heading, as decided in
[issue #42](https://github.com/jubishop/screenr/issues/42).

**Why:** The user accepted removing a heading that repeated on every entry
with comments. The comments' left rule already marks where the discussion
starts, and removing the heading saves about 50px per entry.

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

### Friends recommend as a Find a title tab — 2026-10-12

**Decision:** Reach the Friends recommend view from
[issue #102](https://github.com/jubishop/screenr/issues/102) through two tabs
on Find a title, beneath the search form and My services control:
Suggestions, which holds today's From your circle list, and Friends
recommend. The selected tab is part of the page URL. Searching shows results
in place of the tab content, as search results replace suggestions today. The
main navigation keeps its four items.

The My services filter applies to both tabs and to search results. When it
is on, Friends recommend lists only titles on the viewer's saved services or
free options, and marks matching services the same way as suggestions. The
view's own Movies/TV and Finished filters still apply.

**Why:** The user placed the view with the other ways of choosing something
to watch, keeping the four-item navigation. The user chose one page-wide
services filter because the control sits above both tabs.

**Rejected alternatives:** A link from the friends feed, a fifth navigation
item, and leaving the entry point open in #102.

**Updated — 2026-12-21:** A third tab, [For you](#the-for-you-tab), shows
recommendations from the member's AI agent.

**Updated — 2026-12-26:** The tabs are
[equal tiles](#find-a-titles-lists-as-tiles--2026-12-26), where Friends
recommend's reads "Friends".

**Implementation note:** Friends recommend is `/search?tab=friends-recommend`;
Suggestions, the default, adds no parameter. `src/member-routes.ts` keeps the
tab beside a submitted query, so clearing a search returns to the same tab.
The search screen loads both lists, and one availability read covers them,
so `src/components/title-search.tsx` switches tabs by changing the URL in
place, as it does for a query. Each tab adds a history entry, and the My
services, Movies/TV, and Show finished filters keep their state across tabs.
The server applies the filters before capping each list at 50 titles, so
changing one reads the screen again
([implementation](title-suggestions.md#implementation)).
Show finished, a toggle button beside the Movies/TV group
([#172](https://github.com/jubishop/screenr/issues/172)), starts off on each
visit, so titles the viewer marked Finished stay hidden until they turn it on.
Other statuses never hide a title. When the filters leave no titles and some
are hidden as Finished, the empty message counts them and points to the
switch. Before the page is interactive, or opened in a new tab, each tab is an
ordinary link. The tabs are links in a navigation landmark, with
`aria-current="page"` on the selected one, and searching hides them with the
tab content.
`src/components/friends-recommend.tsx` lists each title in the shared title
card, with "Recommended by" and the friends' names, each top 10 rank beside
its name as in "Maya Chen (#1)", then one action beneath
the card's link. The action is a one-tap **+ Want to watch**, which
reads **✓ Want to watch** and removes it on a second tap. A viewer with
another status sees it instead, and a viewer who recommends the title sees
**✓ Recommended**, since Want to watch would withdraw that Recommend; both
link to the title page. The action and the title links report the
[`friends_recommend` surface](usage-telemetry.md#save-attribution).
[Data and access](data-and-access.md#friends-recommend) describes the list's
audience and order.

### Find a title's lists as tiles — 2026-12-26

**Decision:** On the web and in the iPhone app, Suggestions, Friends
recommend, and For you are three equal tiles, the same ones as a
[title page's](#title-page-header--2026-12-23) and a profile's:

- **Icons:** a light bulb, Recommend's thumb, and the sparkle that marks the
  member's AI agent.
- **Names:** Friends recommend's tile reads "Friends". The list keeps its full
  name elsewhere, such as in the iPhone app's shortcuts. For you counts its
  new recommendations in its name, as in "For you (5)".
- **Open list:** its tile is solid lime with a filled icon, or in the iPhone
  app's light mode the deep green accent.
- **Large text:** where a name doesn't fit its tile, the tiles stack as
  full-width rows, as on the other pages.

This supersedes the iPhone app's
[scrolling row](ios-app.md#find-a-titles-lists-in-one-scrolling-row--2026-12-22)
and the web's underlined tabs.

**Why:** The user wanted more pronounced buttons that match the title page's
and profile's. At their text size, the iPhone app's row also cut off For you
and its count. "Friends recommend" doesn't fit a third of a phone's line at
that size, and the shorter name keeps the tiles as low as the other pages'.

**Tradeoff:** "Friends" is also the name of a page in the main navigation. The
thumb tells them apart.

**Rejected alternatives:** The full name on two lines, which makes the row a
line taller. The soft tint of a chosen Recommend for the open list, which
stands out less.

**Implementation note:** the web's are `ActionTiles` in
`src/components/title-search.tsx`, still links in a navigation landmark. The
iPhone app's are `FindListTiles` in `ios/Screenr/Find/FindListsView.swift`,
with the shared tile style's `current` look.

### The For you tab

For you is `/search?tab=for-you`, the third tab of
[Find a title](#friends-recommend-as-a-find-a-title-tab--2026-10-12), and
follows the [For you decisions](for-you.md). `src/components/for-you.tsx`
holds it, and [data and access](data-and-access.md#recommendations-in-find-a-title)
describes its read.

- **Count and New marks:** the tab's name counts the recommendations added
  since the member last opened it. Opening it clears the count and marks
  the bell's [notification](notifications.md#new-recommendations) of them
  read, while the cards keep their New marks until the member leaves the tab.
  One that arrives while it's open is marked too, and counts as seen only
  once the member can see the page.
- **Cards:** the shared title card, oldest first, with the agent's reason as
  plain text and the date it was added. The actions are the title page's
  watch status menu and Dismiss, which share a phone's row. The status button
  shows the member's status, a link after Dismiss says ✓ Recommended when they
  recommend the title, and a top 10 title asks before it leaves the list, as
  on its own page.
- **Trailer:** on a waiting card whose title has one, the poster is a button
  that [plays it over the list](for-you.md#the-poster-plays-the-trailer--2026-12-26).
- **Menu:** every card, waiting and past, has the
  [More actions menu](#three-actions-under-each-post--2026-12-23) at its upper
  right, level with the title's name
  ([decision](for-you.md#a-menu-on-each-card--2026-12-25)). It holds
  Recommend, checked once chosen; Rate or review, or Edit your review; Add a
  note, or Edit note; and Copy link, which copies the title page's address
  without the `for_you` surface that the card's own links carry. Its button's
  accessible name has the title's, such as "More actions for Night Crossing".
  It sits outside the card's link, so opening it never opens the title.
  Recommending or reviewing leaves the card where it is. The review form, the
  note's form, the top 10 question, and any failure show on the card, and
  closing one returns focus to **⋯**. The card uses the feed entry's
  `useEntryTitleActions` and, for its link, `src/components/copy-link.ts`.
- **Dismiss:** it [acts at once](for-you.md#dismiss-acts-at-once--2026-12-23),
  without a form or confirmation, and another press while it saves does
  nothing. Focus then moves to the nearest card, or to Past recommendations
  after the last one. A failure leaves the card, with the error on it.
- **Filters:** My services and Movies/TV apply. A line above the list says
  how many recommendations they hide and how to see them. Show finished
  belongs to Friends recommend alone.
- **Past recommendations:** closed at first, with its count, below the list.
  It shows 20 at a time, the last dismissed or withdrawn first, each with its
  reason, the member's status, their note, and the same menu, but no other
  action. The filters leave it alone.
- **Without any waiting:** before the first recommendation, the tab says what
  it's for, with the prompt to copy and links to the API key settings and the
  [guide](data-and-access.md#recommendations-guide). Later it says that every
  recommendation has been dismissed or withdrawn.

A failed read hides the tab but keeps its forms, so a note being written
survives. Want to watch saves report the
[`for_you` surface](usage-telemetry.md#save-attribution).

The iPhone app's [For you tab](../ios/README.md#for-you) holds the same
content, order, and rules, with native controls: the review and note forms are
sheets, the menu ends with Share in place of Copy link, and a swipe across a
card offers Dismiss too.

### Less text on title cards — 2026-12-26

**Decision:** In every title list, on the web and in the iPhone app, title
cards and Find a title's suggestion tiles drop two things:

- **The TMDB score.** It stays on title pages,
  [above the synopsis](title-catalog.md#score-and-rotten-tomatoes-link-above-the-synopsis--2026-12-23).
- **The saved services line:** "Included in your saved services", and Watch
  together's "Included in either person’s saved services". A saved service
  keeps its mark, as in "On HBO Max ✓".

This covers Find a title's results and tabs, Want to watch, Watching,
Recommends, In theaters, Watch together, and
[person pages](cast-and-crew.md#person-pages--2026-12-25). It supersedes the
title card part of the
[TMDB user score decision](title-catalog.md#tmdb-user-score--2026-10-30) and
the line in the
[upcoming shows decision](title-availability.md#upcoming-shows-count-on-their-networks-service--2026-12-07).

**Why:** The user finds the cards noisy and crowded with both, and knows which
services they have without being told.

**Rejected alternatives:** Changing only For you cards, the most crowded since
they also carry a note, which would leave the lists unlike each other. Keeping
the score on person pages, whose cards show no services.

**Implementation note:** [Issue #1105](https://github.com/jubishop/screenr/issues/1105)
built both halves, in `TitleCard`, `TitleStatus`, and `TitleServices` in
`src/components/` and in `TitleRow`, `TitleStatusLine`, and `ViewingLinesView`
in `ios/Screenr/Shared/Titles/`:

- **Score:** a card or tile without a release status leaves no gap where the
  score was. The server still sends `tmdb_score` with each listed title, since
  [released app builds read it](data-and-access.md#changes-that-app-builds-depend-on).
- **Mark:** the ✓ is named "saved service", in Watch together too, where it
  marks the services either person saved. With the line gone, the name is what
  says in words that a service is saved, and what tests find the mark by.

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

### Relative activity times and release years — 2026-10-12

**Decision:** Show a feed entry's activity time on its author line, for
example "Maya Chen recommends · 2h". Show the release year on the metadata
line, for example "TV show · 2022", and only the kind when the year is
unknown.

Feed entries, comments, and notifications use one time format: "now" under
a minute, then minutes, hours, or days ("5m", "2h", "3d") under a week, then
the month and day ("Oct 12"), with the year when it is not the current year.
Each time shows the full date and time on hover. Invitation expiry and
availability check times keep their current formats.

**Why:** The user accepted this after the review found that the activity date
sat where the title page shows the release year, so "TV show · 10/12/2026"
read like a release date. Activity times also used three formats:
"10/12/2026", "Oct 12", and "Oct 12, 8:29 AM".

**Rejected alternative:** Absolute dates in one format would fix the
placement and consistency but make recent activity less obvious.

**Updated — 2026-11-08:** Only times from the reader's current local
calendar day stay relative ("now", "5m", "2h"). Any earlier time shows just
its date ("Nov 7"), with the year when it is not the current year, and no
hour. This replaces the day counts ("3d") under a week, so activity from
yesterday evening reads "Nov 7", not "20h". Feed entries, comments, and
notifications keep sharing the one format, and hovering still shows the
full date and time. Each feed entry also shows only this one date, without
the last-finished date; see
[combined title actions](title-feed.md#combine-one-persons-close-together-title-actions--2026-11-08).
The user chose a date for anything before today and applied it to every
shared time, over changing feed entries alone.
[Issue #544](https://github.com/jubishop/screenr/issues/544) tracks the
change.

**Implementation note:** [Issue #168](https://github.com/jubishop/screenr/issues/168)
renders these times with `ActivityTime` in
`src/components/activity-time.tsx`, using `relativeTime` in
`src/components/client.ts`. The iPhone app uses `RelativeTime` in ScreenrKit's
`EntryPresentation.swift` for feed entries, comments, and, since
[issue #544](https://github.com/jubishop/screenr/issues/544), notifications.
Minutes and hours count elapsed time, so daylight saving changes don't shift
them, and late on a 25-hour day a time from just after midnight reads "24h".
The current day, dates, and the current year follow the reader's time zone.
A reader's clock running up to a week behind shows new activity as "now".
Like other dates since
[issue #86](https://github.com/jubishop/screenr/issues/86), the server and
hydration render the UTC date and a UTC hover time, then localize once the
page is interactive. Unchanged screen refreshes don't render again, so a
shared timer renders shown times again
([issue #138](https://github.com/jubishop/screenr/issues/138)): times from the
reader's current day, or ahead of their clock, each minute, so a time from
today becomes a date within a minute of midnight, and earlier dates only when
the reader's time zone or current year changes. The iPhone feed and
notification sheet read the clock each minute. Dates with the same options
share one formatter, rebuilt when the reader's time zone changes, so a large
feed's times stay cheap
([issue #376](https://github.com/jubishop/screenr/issues/376)).

### Compact entries on title pages — 2026-10-12

**Decision:** On a movie or TV title page, show feed entries without the
poster, title name, metadata line, or Want to watch and Recommend buttons;
the page header already provides them. Each compact entry keeps its author
line with the activity time, its body or spoiler control, reactions, and
comments. Place the copy link icon at the end of the author line. Drop "on"
from "commented on" when the title name is absent.

Friends and profile feeds keep full entries.

**Why:** The user accepted removing content that repeated the page header in
every entry on the title page.

**Rejected alternatives:** Removing only the poster would still repeat the
title name and actions. Keeping full entries repeats the header in each one.

**Implementation note:** [Issue #169](https://github.com/jubishop/screenr/issues/169)
renders compact entries with the `compact` mode of `FeedView` in
`src/components/feed.tsx`. The copy link and Delete later moved into the
[More actions menu](#three-actions-under-each-post--2026-12-23) that ends the
author line. A comment's author keeps Delete beside React. With
no title heading, each compact entry takes its accessible name from the
author line.

### Friend activity in the title header — 2026-10-12

**Decision:** Below the title page's Recommend and Want to watch buttons,
summarize which friends currently recommend or want to watch the title, for
example "Recommended by Maya Chen and Sam Okafor · Theo Park wants to watch".
List recommenders first. Show up to three names in each group, followed by
"and N more" when there are others. Each name scrolls to that person's entry
in the title feed. Hide the line when no friend has either action.

Include only current accepted friends, subject to the title feed's access
and blocking rules. Never list the viewer; the header buttons already show
the viewer's own choice. The user confirmed this exclusion on 2026-10-12.

**Why:** The user accepted surfacing friends' signals at the top of the page.
Today they appear only in the feed, below the availability and trailer
sections.

**Updated — 2026-10-12:** The
[profile top 10](profile-top-ten.md#show-ranks-where-friends-are-named--2026-10-12)
adds each recommender's rank beside their name and lists top 10
recommenders first, best rank first.

**Updated — 2026-12-23:** The line follows the synopsis, which now comes after
the header's actions, as the
[title page header](#title-page-header--2026-12-23) decision describes.

**Implementation note:** [Issue #169](https://github.com/jubishop/screenr/issues/169)
derives the line from the viewer's title feed with `friendActivity` in
`src/server/feed.ts`, so it uses the feed's friendship, audience, and
blocking checks. Each group lists the most recent action first.
`src/components/title-friends.tsx` renders the line, for example "Recommended
by A, B, C, and 2 more · D and E want to watch". Each name is an in-page link
to the entry, which it scrolls to and focuses. When the entry is still
waiting behind New activity, choosing the name shows the pending activity
first. The line follows refreshes, so it can name a friend's new action
before New activity is chosen. [Issue #99](https://github.com/jubishop/screenr/issues/99)
adds each recommender's top 10 rank, as in "Maya Chen (#1)", and lists top
10 recommenders first by rank.

### Watch status button on title pages — 2026-10-12

**Decision:** In the title page header, replace the Want to watch button
with a status button that shows the viewer's current status, or "+ Want to
watch" when there is none. It opens a menu with Want to watch, Watching,
Caught up (TV only), Finished, Stopped watching, and Clear status, marking
the current choice. Choosing Finished sets the last-finished date to today,
which the viewer can change or clear in the menu. Friends recommend keeps its
one-tap "+ Want to watch" action, and Find a title suggestion tiles stay
[action-free](title-suggestions.md#suggestion-tile-actions--2026-09-07). Feed
entries now use [icon actions](#icon-actions-on-feed-entries--2026-11-09)
instead.
[Issue #100](https://github.com/jubishop/screenr/issues/100) tracks the work.

**Why:** The user chose a single status control that fits beside Recommend
and the profile top 10 control without taking more header space.

**Rejected alternative:** A row of status chips, which takes more room,
especially on phone.

**Clarified — 2026-11-09:** On the web and in the iPhone app, the status
button shows a clear down chevron after its label, so it reads as a menu
rather than a one-tap action like "+ Recommend". The label stays "+ Want to
watch" or the current status, and tapping anywhere on the button opens the
menu. [Issue #570](https://github.com/jubishop/screenr/issues/570) tracks the
web and [#571](https://github.com/jubishop/screenr/issues/571) the iPhone app.

**Why:** The user found the button looked like a single option, not a menu
of statuses. The web chevron is small and the iPhone button has none, so it
matched the one-tap Recommend and top 10 buttons beside it.

**Rejected alternatives:** A split button, where "+ Want to watch" saves at
once and a separate chevron opens the menu, gives two small tap targets. A
neutral label such as "Watch status" when no status is set drops the direct
Want to watch prompt.

**Updated — 2026-12-07:** The menu, including the feed entry icon's, also
offers the private
[Not interested](product-brief.md#not-interested--2026-12-07) status.

**Updated — 2026-12-23:** The button moves beside the poster and reads "Watch"
without a status, as the [title page header](#title-page-header--2026-12-23)
decision describes.

**Implementation note:** `src/components/watch-status.tsx` holds the status
button ([issue #100](https://github.com/jubishop/screenr/issues/100)). Its
`look` is `title` for the header, `entry` for a feed entry, and `words` for a
For you card, which keeps "+ Want to watch" and "✓ Watching". It follows the
More actions menu pattern: Enter, Space, or the arrow keys open it; arrow
keys, Home, and End move between choices; Escape returns to the button;
moving focus elsewhere or pressing outside closes it. Statuses are
menu radio items with a check beside the current one, with Not interested
after Stopped watching. Clear status appears when a status exists. While a
progress status exists, a Last finished date field below the choices offers
Save date and Clear date; Want to watch and Not interested don't show it,
and leaving a progress status for either, or clearing it, erases the date
([issue #789](https://github.com/jubishop/screenr/issues/789)). Choosing Not interested or Want to watch
for a top 10 title asks first, since either removes the Recommend.
Choosing Finished sends the reader's local date. While a choice saves, the
button keeps focus and does not open. The panel opens from the button and
shifts left to stay on a phone screen. When it would pass the bottom of the
screen, above a phone's navigation bar, it opens upward if it fits above the
button, and otherwise scrolls into view, as `usePanelPosition` in
`src/components/panel-position.ts` places it. Feed entries show the same menu
from their [watch status button](#three-actions-under-each-post--2026-12-23),
led by the title's [Our picks](watch-together.md#our-picks) item.
The button's chevron is the `expand` icon at 24px with a 2.5px stroke in the
label's color, larger and heavier than the app's other icons, and it flips
while the menu is open
([issue #570](https://github.com/jubishop/screenr/issues/570)).
In the iPhone app, `ios/Screenr/TitlePage/WatchStatusButton.swift`, whose
`look` is `page` for the header and `card` for a For you card, ends the
status button with `MenuChevron` from `ios/Screenr/Shared/MenuChevron.swift`:
the `chevron.down` symbol at the large image scale and bold weight, in the
label's color, so it is larger and heavier than the label's own icon.
It grows with Dynamic Type; at accessibility sizes the label wraps beside
it. It does not flip, since the status sheet covers the button while open
([issue #571](https://github.com/jubishop/screenr/issues/571)).

### Icon actions on feed entries — 2026-11-09

**Decision:** Feed entry actions become icon buttons, so entries take less
room:

- A full feed entry, including the viewer's own, offers the title page's
  actions except the top 10: Recommend, the watch status menu, and Rate or
  review. Changing a status or Recommend from the viewer's own entry
  follows the same entry rules as the title page.
- The watch status icon shows a down chevron and opens the title page's full
  menu: every status, Clear status, and the Last finished date. It replaces
  the one-tap "+ Want to watch" and the "✓ Watching" link to the title page,
  so saving Want to watch from a feed takes two taps.
- React and Comment become icon buttons too. Each comment shows Reply and
  React as icons.
- This applies to the friends, profile, and title feeds, on the web and in
  the iPhone app. Compact entries on title pages still omit the title
  actions.
- Each icon keeps its action's name as its accessible name and hover
  tooltip, and shows the viewer's current choice, such as Recommended or
  Watching.

This supersedes the text labels in
[full-width feed entry actions](#full-width-feed-entry-actions--2026-10-12)
and the feed's one-tap Want to watch in the
[watch status button](#watch-status-button-on-title-pages--2026-10-12)
decision. [Issue #572](https://github.com/jubishop/screenr/issues/572) tracks
the web and [#573](https://github.com/jubishop/screenr/issues/573) the iPhone
app.

**Why:** The user wanted every title option in the feed while making entries
tighter. They accepted icons without text because people learn what the
icons mean over time. They chose one status menu everywhere, even at the
cost of a second tap. The reason for leaving out the top 10 is not recorded.

**Rejected alternatives:** Text buttons for every title action would add
rows on phone. A menu that leaves out the Last finished date would give
feeds and title pages two versions of the control.

**Implementation note:** [Issue #572](https://github.com/jubishop/screenr/issues/572)
built the web half. Since
[issue #1002](https://github.com/jubishop/screenr/issues/1002), Recommend,
Rate or review, Delete, the copy link, and Report sit in each entry's
[More actions menu](#three-actions-under-each-post--2026-12-23) instead.
`useEntryTitleActions` in `src/components/entry-title-actions.tsx` gives each
full entry the title page's `WatchStatusMenu` in its `entry` look, with the
icons in `src/components/icons.tsx`. Its accessible name, which is also its
tooltip, is "Watch status", or "Watch status: Watching" with the current
status. Its icon is a bookmark with a plus for none, a filled bookmark for
Want to watch, a play triangle, skip-to-end, check, or stop square in a circle
for Watching, Caught up, Finished, and Stopped watching, and a struck-through
eye for Not interested, then a down chevron. A chosen status also sits on the
pressed background. React, Comment, and a comment's Reply are icons named for
their actions: a smiling face, a speech bubble, and a curved arrow. Comment
opens the composer beneath the discussion, as the bottom Comment button did;
an entry without comments shows no discussion until it opens. The first icon
of a line lines its glyph up with the text above.

The title actions follow the title page's rules: withdrawing a top 10
title's Recommend, or switching it to Want to watch, asks first beneath the
action line, and a failed read keeps the question open. Want to watch chosen
on a friend's entry reports the `friend_recommendation` or `friend_entry`
[save surface](usage-telemetry.md#save-attribution); the reader's own entry
sends none. The review form opens beneath the action line. When a change
takes the reader's own entry out of the feed, such as withdrawing its
Recommend, focus moves to the nearest entry. Each feed entry carries the
reader's own `viewer_finished_on` and `viewer_review` for its title, so the
menu and the form start from the saved date and review.

[Issue #573](https://github.com/jubishop/screenr/issues/573) built the
iPhone half in `ios/Screenr/Conversation/`, whose Recommend, Rate or review,
Share, and Report have since moved
[into a menu](#three-actions-under-each-post--2026-12-23). Its icons are SF
Symbols, filled or tinted for the reader's choice: `bookmark`, since SF
Symbols has no bookmark with a plus, `bookmark.fill`, `play.circle`,
`forward.end.circle`, `checkmark.circle`, `stop.circle`, or `eye.slash` for
the status, then `MenuChevron`; and `face.smiling`, `bubble.left`, and
`arrowshape.turn.up.left` for React, Comment, and Reply. Where the web opens a
panel beneath the action line, the app uses the title page's own native
prompts: the status button opens its status sheet, since a SwiftUI `Menu`
holds no date field for Last finished; Rate or review opens its review sheet;
withdrawing a top 10 title's Recommend asks in its dialog; and switching one
to Want to watch or Not interested asks inside the status sheet.
`FeedModel.titleActions`, the title page's own `TitlePageModel`, runs them
for the entry last used, which shows a failure beneath the control that
failed.

### Three actions under each post — 2026-12-23

**Decision:** The row under a feed post keeps the watch status menu, React,
and Comment. A **⋯** menu beside the author holds the rest: Recommend, Rate or
review, the discussion's link, and Report. The top 10 stays on the title page.
This applies on the web and in the iPhone app.

This supersedes the placement of Recommend and Rate or review in
[icon actions on feed entries](#icon-actions-on-feed-entries--2026-11-09).
[Issue #1002](https://github.com/jubishop/screenr/issues/1002) tracks the web
and [#1003](https://github.com/jubishop/screenr/issues/1003) the iPhone app.

**Why:** Up to seven icons compete under each post. The user chose a friend's
proposed three-action row, knowing that recommending from the feed then takes
two taps.

**Rejected alternatives:** Keeping Recommend in the row as a fourth action,
which was the recommendation. Moving only the link and Report. Adding the top
10 to the menu.

**Implementation note:** [Issue #1002](https://github.com/jubishop/screenr/issues/1002)
built the web half, in every feed. `src/components/more-actions.tsx` holds the
menu, which the [profile's](#profile-actions-menu-with-confirmation--2026-10-12)
and [For you's cards](#the-for-you-tab) share, and `src/components/feed.tsx` ends each author line with it. It
lists Recommend, a checkbox that reads "Recommended" with a checkmark once
chosen; Rate or review, or Edit your review; Copy link to discussion; and, in
red below a line, Report on another member's writing or Delete on the
reader's own. Compact entries leave out the first two, and so do posts without
a title. Choosing an item returns focus to the **⋯** button. The review and
report forms, and the questions that Delete and withdrawing a top 10 title's
Recommend ask, still open beneath the action line and return focus there when
they close. A failed Recommend scrolls to its message beneath that line.
"Link copied.", or the copy's error, shows beneath the author line.
While another change saves, the menu still opens, and only its Recommend waits.

The watch status button shows its status beside its icon, or "Watch" without
one, where the whole line fits on one row, and otherwise the icon alone.
`useLabelFit` in `src/components/watch-status.tsx` measures the line whenever
its width, text size, status, or reaction counts change, since CSS alone can't
tell whether the words fit. The button's accessible name stays the same either
way. At 390px the line fits every status without reaction counts, and at twice
the text size the shorter ones, such as "Finished".

**Implementation note:** [Issue #1003](https://github.com/jubishop/screenr/issues/1003)
built the iPhone half in `ios/Screenr/Conversation/EntryView.swift`:

- **Row:** the watch status button for a full entry, the reaction counts with
  React, and Comment. The status shows as text beside its icon, such as
  "Finished", or "Watch" for none. Where that leaves no room on one line for
  React and Comment, the button shows its icon and chevron alone. Reaction
  counts don't affect that choice, so they can wrap the row. The three icons
  need at most about 365 points at the largest accessibility size, so they
  fit on one line at every size on a 402-point-wide iPhone, and at every size
  but the largest on a 375-point one.
- **Menu:** a SwiftUI `Menu` at the end of the author line, or at
  accessibility sizes beside the author's photo. It lists Recommend, or a
  checked "Recommended"; "Rate or review", or "Edit your review"; Share; and
  last, in red, Report, or on the reader's own post or comment, Delete. Report
  reads the same for every kind of post, as on the web and on a reply, since
  the form it opens names what it reports. A compact entry on a title page
  omits the first two.
- **Confirmations:** withdrawing a top 10 title's Recommend, and Delete, ask
  at the menu's button. A failure of either shows beneath the author line, by
  the menu, since a long post can put the row off screen; the web scrolls to
  its message instead. A failed status change shows beneath the row.

### Title page header — 2026-12-23

**Decision:** On the web and in the iPhone app, the title page's header groups
the viewer's actions by use instead of wrapping five text buttons:

- **Watch status** sits beside the poster, under the title, in the feed's
  form: the status's icon and name, such as "Finished", or "Watch" for none,
  then the down chevron.
- **Three equal tiles** follow, each an icon above a short label: Recommend,
  or "Recommended"; "Rate or review", or "Edit review"; and "Top 10", or
  "#3 in top 10". Each stays one tap, and a chosen Recommend or top 10 is
  tinted.
- **Watch with Maya**, the [Our picks](watch-together.md#our-picks--2026-12-23)
  button, has a full-width row of its own, no more prominent than the tiles.
- **The synopsis** comes after the actions, cut to a few lines with "More".
  The [TMDB score and Rotten Tomatoes link](title-catalog.md#score-and-rotten-tomatoes-link-above-the-synopsis--2026-12-23)
  go directly above it, and friends' activity follows it.
- **Large text:** where a label doesn't fit its tile, the tiles stack as
  full-width rows.

This supersedes "+ Want to watch" as the label for no status in the
[watch status button](#watch-status-button-on-title-pages--2026-10-12)
decision, and the placement and labels of Recommend and the top 10 in the
title header. What each control does is unchanged, and so are the feeds.

**Why:** The user finds the header's buttons crowded and ugly. At their text
size, the iPhone app's four buttons wrap into three uneven rows, and Our picks
adds a fifth. Unlike under a feed post, Recommend and Rate or review stay one
tap here, since this is the page for acting on a title. The Our picks text is
the longest and changes the most, so its own row keeps it from moving the
rest, and one tap on it can notify a friend, so it doesn't stand out.

**Rejected alternatives:** The feed's three-action row, with Our picks in the
status menu. Moving the top 10 into a **⋯** menu. Fewer of the same buttons,
which would still wrap unevenly at larger text sizes. The full synopsis above
the actions, where a long one pushes them down.

**Implementation note:** [Issue #1016](https://github.com/jubishop/screenr/issues/1016)
built the web half in `src/components/title-view.tsx`, with its layout in
`src/app/styles/titles.css`:

- **Tiles:** `ActionTiles` in `src/components/action-tiles.tsx` holds the row,
  up to 27em wide, about a large phone's page, so desktop doesn't stretch it,
  and larger text widens it. When any label doesn't fit its tile, all three
  become full-width rows with the icon beside the label. The page measures the
  widest label when its words or text size change, and the styles compare it
  with the row, so a page that resizes doesn't move again a frame later.
  The icons are a thumb, a star or, to edit, a pencil, and a trophy. A chosen
  Recommend or top 10 fills its icon and sits on the pressed background, as a
  chosen status does. No control in the header is solid green.
- **Names:** a tile's accessible name is its label, or for one not chosen says
  more: "Recommend to friends" and "Add to top 10". The status button's is
  "Watch status", or "Watch status: Finished".
- **Layout:** up to 960px wide, the poster sits beside the name and status,
  with the rest beneath at full width. The name keeps 10em, or its longest
  word, beside the poster, and where larger text or a very narrow screen
  leaves less, the poster goes above. On wider pages, everything sits beside
  the poster.
- **Our picks:** its row is as wide as the tiles, and absent for a member with
  no friends.
- **Prompts:** the review form, the top 10 questions, and a failed change's
  message open beneath the actions, above the synopsis. A failed change
  scrolls to its message, since the status button sits apart from it.
- **Synopsis:** `src/components/title-synopsis.tsx` cuts it after three lines
  with an ellipsis, only on screen, so screen readers get all of it. More shows
  only where that hides something. It opens the rest in place, where it stays
  while the page is open, a failed read included, and focus moves to the text.
  A person's bio on
  [their page](cast-and-crew.md#person-page-implementation) works the same way.

[Issue #1017](https://github.com/jubishop/screenr/issues/1017) built the
iPhone half in `ios/Screenr/TitlePage/TitleHeaderView.swift`, with the web's
labels and order:

- **Tiles:** `ActionTiles` in `ios/Screenr/Shared/ActionTiles.swift` shows the
  row, or full-width rows once any label doesn't fit its tile on one line. The
  labels are in the caption text style, the largest that keeps "Recommended"
  whole in a tile at xxLarge on a 402-point-wide iPhone. The icons are
  `hand.thumbsup`, `star` or, to edit, `pencil`, and `trophy`. A chosen
  Recommend or top 10 fills its icon and is tinted as a chosen status is.
- **Names:** VoiceOver reads the web's names, "Recommend to friends" and "Add
  to top 10" for tiles not chosen, and otherwise the visible label.
- **Layout:** the poster sits beside the name and status up to xxxLarge, and
  above them at the accessibility sizes and, as on the web, where a word of
  either doesn't fit beside it. "Finished" doesn't at xxLarge on a screen 320
  points wide, an iPhone's with Display Zoom. A failed change's message shows
  beneath the actions, and the page scrolls to it, as on the web, since at the
  accessibility sizes the status button can sit a screen above it.
- **Our picks:** its row looks like the tiles. At the accessibility sizes the
  arrow to the other friends goes beneath it, as wide.
- **Synopsis:** `TitleSynopsis.swift` cuts it after three lines, and VoiceOver
  reads all of it. More follows the last line, or goes beneath the words at
  the accessibility sizes.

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
[Poster plays the trailer](#poster-plays-the-trailer--2026-12-26) replaces the
one-line row and moves the player to the top of the page. The rest still
applies.

### Poster plays the trailer — 2026-12-26

**Decision:** On title pages, on the web and in the iPhone app, the poster
plays the title's trailer:

- **Badge:** a poster whose title has a supported trailer carries a play badge,
  and the whole poster is the button. Without a trailer there is no badge, and
  the poster stays inert.
- **Player:** it opens near the top of the page, beneath the poster and name
  and above the actions, with Watch on YouTube under it.
- **Closing:** the badge turns to stop while the player is open, and pressing
  the poster again closes it.
- **Trailer section:** the separate section lower on the page goes away, so the
  poster is the one way to play.

Still, nothing loads from YouTube until the viewer presses play. This
supersedes the "Play trailer" row and the player's place in
[Trailer collapsed until played](#trailer-collapsed-until-played--2026-10-12)
and in the iPhone app's
[inline trailers](ios-app.md#inline-trailers-in-a-swiftui-webview--2026-10-13).
The [cast and crew row](cast-and-crew.md#cast-and-crew-row--2026-12-25) then
follows Where to watch. Waiting
[For you cards](for-you.md#the-poster-plays-the-trailer--2026-12-26) get the
badge too, but no other list does.

**Why:** The user felt that pressing the poster should do something, and chose
these from mockups without giving a reason. Closing was not asked about: an
open player at the top pushes the actions down, so it needs a way to close.

**Rejected alternatives:** Enlarging the poster to fill the screen, which was
the recommendation because it works for every title with a poster. A
full-screen gallery of the poster and stills. Keeping the Trailer section as a
second way to play.

**Implementation note:** [Issue #1103](https://github.com/jubishop/screenr/issues/1103)
built the web half in `src/components/title-trailer.tsx`, with its layout in
`src/app/styles/titles.css`:

- **Button:** the whole poster, named "Play trailer", or "Close trailer" while
  the player is open. Without artwork, it shows the title's initial. The page
  the server sends shows it undimmed, since a poster that brightens once the
  page is interactive would look like a flash.
- **Badge:** a play or stop icon on a dark circle in the lower right corner.
  The circle has its own fill, the same in both themes, so the icon stays
  legible over any artwork.
- **Player:** it comes first in what follows the name and status, so it spans
  the page up to 960px wide, and the column beside the poster on wider ones.
  Watch on YouTube and the fallback text sit under it, and show only while it
  is open.
- **Focus:** opening moves it to the player, and closing returns it to the
  poster.
- **Closing unasked:** a failed page read, which hides the title, also closes
  the player, as before, so it doesn't start playing again on its own.
- **Open menus:** the watch status menu opens over the player, and the page
  hears no press or key inside YouTube's frame. `src/components/close-outside.ts`
  closes the page's menus once focus moves into the frame.

[Title trailers](title-catalog.md#title-trailers) lists its checks.

**Implementation note:** In the iPhone app
([issue #1104](https://github.com/jubishop/screenr/issues/1104)), the badge is
a white symbol on a dark circle, like a top 10 poster's rank, so it shows over
any artwork, and over the initial of a title without any. The player spans the
page at every text size. Where large text puts it past the screen's end, the
page scrolls to it as it opens. The player also closes once no poster on screen
could stop it: when a read of the page fails, which hides the title, when
another screen, tab, or the Notifications sheet covers the page, and when a read
brings another trailer or none. It stays closed as the page returns. Full-screen
video shows over a failed read, so it plays on until it leaves full screen. See
[trailers](../ios/README.md#trailers).

### Start a conversation from the section heading — 2026-10-12

**Decision:** Remove the card that holds only the Start a conversation
button on title pages. Activating the button opens the existing composer card
beneath it. The text field stays hidden until the reader chooses the
button, as decided in [issue #56](https://github.com/jubishop/screenr/issues/56).

**Why:** The user accepted removing a full-width card that looked empty
because it contained only one small text button.

**Rejected alternative:** A button styled like an empty text field would
keep the card's height.

**Changed — 2026-12-23:** On title pages, on the web and in the iPhone app,
the button stands alone above the feed, at the left edge, without a heading.
On the web it has a border, since a small text button would look like a stray
link on a row of its own. This supersedes
placing it on an "Around this title" heading row. The friends feed keeps its
Your circle heading and button.

**Why:** The user found that "Around this title" doesn't make sense as text.
The button already says what the section is for, and the entries beneath it
explain themselves.

**Implementation note:** `src/components/start-conversation.tsx` owns the
button, the draft, and the composer card that opens beneath it.
[Issue #1019](https://github.com/jubishop/screenr/issues/1019) removed the
title page's heading. Screen readers still find the feed as the section named
"Activity feed".
[Issue #103](https://github.com/jubishop/screenr/issues/103) reuses the
component on the Your circle heading row for
[posts without a title](title-feed.md#discussion-posts-without-a-title), and
adds Season and Episode pickers to the TV composer.

### Avatars wherever a person appears — 2026-10-12

**Decision:** Use one avatar component wherever a member appears: feed entry
author lines, comments and replies, Friends and People suggestion rows, Watch
together participants, the profile header, notifications, and the sidebar.
Until profile photos exist, show the first letter of the display name on a
muted background color. Choose the color from a small fixed palette using the
member's stable user ID, so it stays the same after a username change. The
letter must meet the existing text contrast requirements. Avatars beside a
visible name stay out of the accessibility tree, so a link or row is named
for the person alone. Comments without an
available author use a neutral placeholder.

The profile header shows the avatar beside the display name, with the
@username in normal text below the name. This replaces the spaced uppercase
label above the name.

A future profile photo replaces the initial in the same component.

**Why:** The user accepted avatars across the app because people are the
main cue for scanning a social feed, and initials currently appear only in
the sidebar and notifications. The spaced label made usernames read as
"@a l e x".

**Rejected alternatives:** Limiting avatars to people lists and profiles
would leave feeds and comments without them. Waiting for photos leaves the
current gap until a separate feature ships.

**Implementation note:** The first letter is the first whole character a
reader sees, so a leading emoji, flag, or accented letter stays intact.
`src/components/initial.ts` takes it for every initial, including the poster
placeholder ([issue #144](https://github.com/jubishop/screenr/issues/144)).
Browsers without `Intl.Segmenter` fall back to the first code point.

**Implementation note:** `src/components/avatar.tsx` is the shared avatar
([issue #170](https://github.com/jubishop/screenr/issues/170)). A hash of the
user ID picks one of eight theme colors, `--avatar-0` to `--avatar-7`, and
each context sets the size through `--avatar-size`. The avatar also appears
in the profile's Friends list and every Friends page row. A profile photo
from [issue #104](https://github.com/jubishop/screenr/issues/104) covers
the initial inside this component; the initial and its color remain while the
photo loads or if it cannot load. Blocked people show the initial
([profile photos](data-and-access.md#profile-photos)).

### Sectioned Friends page — 2026-10-12

**Decision:** Order the Friends page sections as follows, omitting any empty
relationship section:

1. Requests: incoming friend requests with Accept and Decline.
2. Friends: accepted friends. Each row shows the avatar, display name, and
   @username, and the whole row opens the person's profile. Rows have no
   Friends badge or Unfriend button.
3. Sent requests: outgoing requests with "Request sent" and Cancel.
4. People you may know.
5. Blocked people.

Unfriending moves to the person's profile. On phone, each row keeps its
actions on the same line as the person; the @username may wrap beneath the
display name. Label the username search button "Find" and keep it on one
line at every width; the field's placeholder already says it finds an exact
username.

**Why:** The user accepted separating relationship states after the review
found an incoming request sorted alphabetically among existing friends. Every
friend row also exposed Unfriend, which takes effect on a single tap.

**Rejected alternatives:** Keeping Unfriend on friend rows would leave a
one-tap removal beside every friend. Keeping one list would only fix the
layout problems.

**Implementation note:** [Issue #170](https://github.com/jubishop/screenr/issues/170)
shows People you may know with its empty state at every count. Blocked rows
show the name without a profile link, since blocking hides the profile.
[Issue #132](https://github.com/jubishop/screenr/issues/132) added the
Decline confirmation and the notice that Block leaves on this page.

### Profile actions menu with confirmation — 2026-10-12

**Decision:** On another member's profile, move Unfriend (for accepted
friends) and Block into a "More actions" menu shown as "…" after the main
actions. Watch together and the friend-request actions (send, cancel, or
accept) stay visible. The menu button's name includes the person, it reports
whether it is expanded, and it closes on Escape or when the reader moves
focus or clicks outside it.

Choosing Unfriend or Block shows an in-page confirmation that states the
effect under the existing [unfriending](product-brief.md#access-after-unfriending--2026-09-04)
and [blocking](product-brief.md#blocking--2026-09-04) rules. It offers the
action and Cancel. For example: "Unfriend Maya Chen? You'll both lose access
to each other's posts and discussions." Do not use a browser dialog. Unblock
remains available from Blocked people on the Friends page.

**Why:** The user accepted guarding both actions because each takes effect on
a single tap today. Unfriending removes access to each other's content and
hides comments, and blocking also prevents new friend requests.

**Rejected alternatives:** A menu without confirmation would still act on a
single choice. Visible buttons with confirmation would keep destructive
actions beside Watch together.

**Clarified — 2026-10-12:** After a confirmed Block, open the Friends page
with a dismissible notice, for example "You blocked Maya Chen." The person
appears under Blocked people, where Unblock remains. Today the blocked
profile can no longer load and the page shows "Person not found." instead.
This resolves the blocking result in
[issue #132](https://github.com/jubishop/screenr/issues/132). The user chose
this over keeping the viewer on a minimal blocked profile, which would need a
server change to profile access.

**Implementation note:** [Issue #170](https://github.com/jubishop/screenr/issues/170)
follows the menu button pattern: Enter, Space, or the arrow keys open the
menu and focus an item; arrow keys, Home, and End move between items.
`src/components/more-actions.tsx` holds the menu, which feed entries
[share](#three-actions-under-each-post--2026-12-23), as do
[For you's cards](#the-for-you-tab).
`src/components/confirmation.tsx` is the shared confirmation. Cancel takes
focus when it opens, so the reader hears the question and Enter changes
nothing. The Block message adds "This ends your friendship." or "This
removes the pending friend request." when either applies.

**Implementation note:** A confirmed Block stays open and busy until the
Friends page replaces the profile, and the profile stops refreshing once the
request starts ([issue #132](https://github.com/jubishop/screenr/issues/132)).
`src/components/page-notice.tsx` carries the notice through that client
navigation only, so a reload or later visit omits it. Another page that opens
first, such as when the reader leaves before Friends loads, drops it
([issue #362](https://github.com/jubishop/screenr/issues/362)). The notice
sits beneath the Friends heading and takes focus. Dismiss moves focus to the
heading.

### Confirm other destructive actions — 2026-10-12

**Decision:** Use the same in-page confirmation as Unfriend and Block for
these actions, which act on a single tap today:

- Delete on the viewer's own comment or standalone title comment, and Remove
  on someone else's comment under the viewer's entry. For example: "Delete
  this comment? Its text will be erased."
- Decline on an incoming friend request, on the Friends page and in
  notifications.
- Revoke on an active invitation.

Dismiss on a For you recommendation is an
[exception](for-you.md#dismiss-acts-at-once--2026-12-23): it erases nothing,
so it acts on a single tap.

Each confirmation states the effect and offers the action and Cancel. Do not
use a browser dialog. This resolves the choice between confirmation and undo
in [issue #132](https://github.com/jubishop/screenr/issues/132).

**Why:** The user chose one consistent confirmation pattern for every
destructive action.

**Rejected alternatives:** An undo window would need delayed deletion or
restore support on the server. Leaving Decline as a single tap would make the
pattern inconsistent.

**Implementation note:** `ConfirmAction` in `src/components/confirmation.tsx`
runs the confirmed action and keeps a failure's message in the confirmation
([issue #132](https://github.com/jubishop/screenr/issues/132)). Each
confirmation opens beneath its action's line, in the comment, entry, Friends
row, or invitation card, while the action stays in place. Cancel returns
focus to that action. A failed read that hides the page keeps an open
confirmation, alone and with its focus, from the last snapshot: Unfriend,
Block, or Decline on a profile or the Friends page
([issue #361](https://github.com/jubishop/screenr/issues/361)), and Revoke,
Delete or Remove on an entry or comment, a top 10 prompt on the title page
or an entry, or Remove review
([issue #403](https://github.com/jubishop/screenr/issues/403)). Its action
waits for the next read, and Cancel still closes it. Account keeps Sign-in
methods and the deletion step the same way. A successful read that shows
the action no longer applies, such as after a removal in another tab, closes
the confirmation for good, and so does hiding the replies that hold it, as
hiding them closes a reply form there. Remove asks "Remove this comment? Its
text will be erased.", Decline uses the notification's question, and Revoke
asks "Revoke this invitation? Its link will stop working."

**Implementation note:** When a successful action removes the control that
had focus, focus moves to what takes its place
([issue #191](https://github.com/jubishop/screenr/issues/191)). This covers
Delete and Remove, Revoke, and every Friends row action:

- A comment or standalone entry that keeps replies: its "Comment removed"
  placeholder.
- Accept or Send friend request: the person's new row in Friends or Sent
  requests.
- Otherwise, the next comment, entry, Friends row, or invitation in the same
  list, or the previous one when the removed item was last.
- An emptied list: the conversation's entry after its last comment, the
  activity feed after its last entry, the next Friends section's heading
  (People you may know after Blocked people), or "No active invitations."
  When an entry leaves with its last comment, the nearest entry or the feed
  takes focus.

`src/components/removal-focus.ts` chooses the targets as the write starts and
moves focus once the page no longer shows the control, unless the reader has
moved focus elsewhere. Entries, comments, Friends rows, and invitation cards
take focus without joining the Tab order. The author line and title, the
comment's author, the person, or the signups and expiry name them.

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
