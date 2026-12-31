---
status: current
---

# Interface design

Layout and presentation decisions for Screenr's member screens. Most came from a
2026-10-12 design review of the web app, and the iPhone app follows them with
native controls; its own decisions are in [the iPhone app](ios-app.md). The web
app is [gone](product-brief.md#iphone-only-without-a-web-app--2026-12-27), so
where a decision below says it covers the web too, only the iPhone app's part
still applies. Decisions that only the web app followed are
[archived](archive/web-interface.md), and [the website](website.md) describes
the pages that remain. Behavior rules for feeds stay in the
[unified title feed](title-feed.md) decisions. The review's Watch together
change is recorded with the other
[Watch together decisions](watch-together.md#prompt-to-save-streaming-services--2026-10-12).

## Accepted decisions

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

**Implementation note:** [Find a title](../ios/README.md#find-a-title) in the
iPhone guide describes the lists, and
[data and access](data-and-access.md#friends-recommend) the audience and order
of Friends recommend. Its action is a one-tap **+ Want to watch**, which reports
the [`friends_recommend` surface](usage-telemetry.md#save-attribution). A
viewer with another status sees it instead, and a viewer who recommends the
title sees **✓ Recommended**, since Want to watch would withdraw that
Recommend.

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

**Implementation note:** `FindListTiles` in
`ios/Screenr/Find/FindListsView.swift`, with the shared tile style's `current`
look.

### The For you tab

For you is the third list of
[Find a title](#friends-recommend-as-a-find-a-title-tab--2026-10-12), and
follows the [For you decisions](for-you.md).
[Data and access](data-and-access.md#recommendations-in-find-a-title) describes
its read, and the [iPhone guide](../ios/README.md#for-you) how the app shows it.

- **Count and New marks:** the tab's name counts the recommendations added
  since the member last opened it. Opening it clears the count and marks
  the bell's [notification](notifications.md#new-recommendations) of them
  read, while the cards keep their New marks until the member leaves the tab.
- **Cards:** oldest first, with the agent's reason as plain text and the date it
  was added, then the watch status menu and Dismiss. A **⋯** menu holds the
  [rest](for-you.md#a-menu-on-each-card--2026-12-25), and the poster of a title
  with a trailer
  [plays it](for-you.md#the-poster-plays-the-trailer--2026-12-26).
- **Dismiss:** it [acts at once](for-you.md#dismiss-acts-at-once--2026-12-23),
  without a form or confirmation.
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

**Implementation note:**
[Issue #1105](https://github.com/jubishop/screenr/issues/1105) built it in
`TitleRow`, `TitleStatusLine`, and `ViewingLinesView` in
`ios/Screenr/Shared/Titles/`:

- **Score:** a card or tile without a release status leaves no gap where the
  score was. The server still sends `tmdb_score` with each listed title, since
  [released app builds read it](data-and-access.md#changes-that-app-builds-depend-on).
- **Mark:** the ✓ is named "saved service", in Watch together too, where it
  marks the services either person saved. With the line gone, the name is what
  says in words that a service is saved, and what tests find the mark by.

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

**Implementation note:** `RelativeTime` in ScreenrKit's
`EntryPresentation.swift` words these times for feed entries, comments, and
notifications. Minutes and hours count elapsed time, so daylight saving changes
don't shift them, and late on a 25-hour day a time from just after midnight
reads "24h". The current day, dates, and the current year follow the reader's
time zone. A reader's clock running up to a week behind shows new activity as
"now". The feed and the notification sheet read the clock each minute.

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

The discussion's link and Delete later moved into the
[More actions menu](#three-actions-under-each-post--2026-12-23) that ends the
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

**Implementation note:** `friendActivity` in `src/server/feed.ts` derives the
line from the viewer's title feed, so it uses the feed's friendship, audience,
and blocking checks. Each group lists the most recent action first, after top
10 recommenders by rank. The
[iPhone guide](../ios/README.md#title-pages) describes the line.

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

Not interested follows Stopped watching in the menu, and Clear status appears
when a status exists. Want to watch and Not interested hide the last finished
date, and leaving a progress status for either, or clearing it, erases the date
([issue #789](https://github.com/jubishop/screenr/issues/789)). Choosing either
for a top 10 title asks first, since both remove the Recommend.

**Implementation note:** `ios/Screenr/TitlePage/WatchStatusButton.swift`, whose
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
[full-width feed entry actions](archive/web-interface.md#full-width-feed-entry-actions--2026-10-12)
and the feed's one-tap Want to watch in the
[watch status button](#watch-status-button-on-title-pages--2026-10-12) decision.
[Issue #572](https://github.com/jubishop/screenr/issues/572) tracks the web and
[#573](https://github.com/jubishop/screenr/issues/573) the iPhone app.

**Why:** The user wanted every title option in the feed while making entries
tighter. They accepted icons without text because people learn what the
icons mean over time. They chose one status menu everywhere, even at the
cost of a second tap. The reason for leaving out the top 10 is not recorded.

**Rejected alternatives:** Text buttons for every title action would add
rows on phone. A menu that leaves out the Last finished date would give
feeds and title pages two versions of the control.

**Implementation note:**
[Issue #573](https://github.com/jubishop/screenr/issues/573) built it in
`ios/Screenr/Conversation/`, whose Recommend, Rate or review, Share, and Report
have since moved [into a menu](#three-actions-under-each-post--2026-12-23). Its
icons are SF Symbols, filled or tinted for the reader's choice: `bookmark`,
since SF Symbols has no bookmark with a plus, `bookmark.fill`, `play.circle`,
`forward.end.circle`, `checkmark.circle`, `stop.circle`, or `eye.slash` for the
status, then `MenuChevron`; and `face.smiling`, `bubble.left`, and
`arrowshape.turn.up.left` for React, Comment, and Reply. The app uses the title
page's own native prompts: the status button opens its status sheet, since a
SwiftUI `Menu` holds no date field for Last finished; Rate or review opens its
review sheet; withdrawing a top 10 title's Recommend asks in its dialog; and
switching one to Want to watch or Not interested asks inside the status sheet.
`FeedModel.titleActions`, the title page's own `TitlePageModel`, runs them for
the entry last used, which shows a failure beneath the control that failed.

Want to watch chosen on a friend's entry reports the `friend_recommendation` or
`friend_entry` [save surface](usage-telemetry.md#save-attribution); the reader's
own entry sends none. Each feed entry carries the reader's own
`viewer_finished_on` and `viewer_review` for its title, so the sheets start from
the saved date and review.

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

**Implementation note:**
[Issue #1003](https://github.com/jubishop/screenr/issues/1003) built it in
`ios/Screenr/Conversation/EntryView.swift`:

- **Row:** the watch status button for a full entry, the reaction counts with
  React, and Comment. The status shows as text beside its icon, such as
  "Finished", or "Watch" for none. Where that leaves no room on one line for
  React and Comment, the button shows its icon and chevron alone. Reaction
  counts don't affect that choice, so they can wrap the row. The three icons
  need at most about 365 points at the largest accessibility size, so they
  fit on one line at every size on a 402-point-wide iPhone, and at every size
  but the largest on a 375-point one.
- **Menu:** a SwiftUI `Menu` at the end of the author line, or at accessibility
  sizes beside the author's photo. It lists Recommend, or a checked
  "Recommended"; "Rate or review", or "Edit your review"; Share; and last, in
  red, Report, or on the reader's own post or comment, Delete. Report reads the
  same for every kind of post and on a reply, since the form it opens names what
  it reports. A compact entry on a title page omits the first two.
- **Confirmations:** withdrawing a top 10 title's Recommend, and Delete, ask at
  the menu's button. A failure of either shows beneath the author line, by the
  menu, since a long post can put the row off screen. A failed status change
  shows beneath the row.

### Poster-led Circle feed — 2026-12-30

**Decision:** Circle's posts are built around the title's poster, more a wall of
movie posters than a reading list. Profiles and title pages keep their present
look, to start:

- **Written reviews** fill the width with the poster, with the review over it,
  then the title, stars, and author.
- **Everything else** is a row: a full-height poster, a large title, the
  synopsis or the author's words, and the author.
- **Color** comes from each poster, for its post's title and background. The top
  bar and the wordmark's dot match the post at the top and change with
  scrolling. Circle is dark in light mode too.
- **Actions** are plain icons stacked at the right: watch status, one reaction
  icon, and Comment. The ⋯ menu stays at the top right.
- **Reactions** show as one icon with everyone's total. It is the reader's own,
  filled in, or else the most common, outlined, or an outlined heart for none.
  Tapping it opens a strip under the post with all seven and their counts.
- **Reaction icons** are drawn in one line style. Five have no SF Symbol, so the
  app draws them itself, an exception to its rule of SF Symbols only.

[Issue #1155](https://github.com/jubishop/screenr/issues/1155) holds the mockups
and the details decided while filing. In Circle, it supersedes the row's layout
and the watch status text in
[three actions under each post](#three-actions-under-each-post--2026-12-23), the
separate count for each [emoji reaction](title-feed.md#emoji-reactions), and
following the
[system appearance](archive/web-interface.md#dark-theme-follows-the-system-setting--2026-10-12).

**Why:** A friend proposed it, and the user thought it looked great. Beyond that,
the user gave no reason. They asked first what would take more taps, and chose
one reaction icon knowing that joining a reaction then takes two taps rather
than one. They chose Circle only as a place to start.

**Rejected alternatives:** A separate icon and count for each reaction, which was
the recommendation: it shows the split without a tap and joins a reaction in
one, but takes more room. Changing profiles, which show the same posts beneath
a light header, at the same time.

**Implementation note:**
[Issue #1155](https://github.com/jubishop/screenr/issues/1155) built it in
`ios/Screenr/Conversation/Circle/`, where `CirclePost` replaces `EntryView` for
`style: .circle`. The [iPhone app guide](../ios/README.md#circles-posts) names
the pieces.

- **Contrast:** a poster picks only the hues of its post's colors. Each color's
  lightness is fixed, so white, quiet, and accent text keeps 4.5:1 on any post,
  gray and missing posters included. The poster behind it is blurred and held
  to a narrow range of dark lightness. A review's words start where the poster
  has faded enough for white text over a white one, and its title beneath it.
- **Colors on the phone:** they come from the poster file itself, off the main
  actor, and are cached apart from the decoded posters, so scrolling back shows
  a post in its colors at once. While a poster loads, its post has the app's
  green, and nothing moves as it arrives or fails to.
- **Title without a poster:** its ID picks one of 12 hues.
- **Action line:** it leaves out the review, the rating, and the top 10, which
  the post shows, unless that would leave nothing.
- **Linked post or reply:** an outline in the accent color, since a tint would
  hide behind a poster and cost contrast.
- **Comments:** the author and time share one line without the @username, and
  the actions are plain icons, to match the post above them. Until someone
  reacts, a comment's heart has the soft color of Reply and Report, since the
  user found that a white one on every comment stood out too much
  ([#1160](https://github.com/jubishop/screenr/issues/1160)).
- **Accessibility sizes:** the poster goes above the text, and the icons on a
  line beneath it, which ⋯ ends. A title without a poster has no stand-in there.

### Who reacted — 2026-12-30

**Decision:** Everyone who can see how many people reacted to a post or comment
also sees who they are, and with what, for reactions already given too:

- **Where:** one line beneath the seven open reactions, in Circle, on profiles,
  and on title pages. Each person has their photo, a badge with their reaction,
  and their name.
- **Always one line:** it never wraps, so opening the reactions moves the feed
  once, by the same amount for 3 people or 300, and nothing after that moves it.
  For a small group, the line alone shows who chose what.
- **The rest in a sheet:** when not everyone fits, the line shows as many whole
  names as fit, then "21 more". Tapping anywhere on the line opens a sheet with
  one person per row and their reaction, and tapping a person there opens their
  profile.
- **Order, in both:** the reader first, as "You", then people grouped by
  reaction, the most common first.

[Issue #1161](https://github.com/jubishop/screenr/issues/1161) holds the mockup
and the details decided while filing.

**Why:** The user had two hearts on a post and couldn't tell who the other one
was from.

**Rejected alternatives:**

- Wrapping the names onto more lines, or expanding "21 more" in place, both of
  which push the feed down while someone reads it.
- A line of names alone, such as "Alice, Nina and you", which hides who chose
  what behind a tap even for a small group.
- Names under every post without a tap, which puts a band between the posters
  all the way down the feed.
- Showing names only to the post's author.

**Implementation note:** `WhoReacted` draws the line and its sheet, and
ScreenrKit's `ReactorLine` picks which names fit.

- **Within a reaction,** the latest to choose it comes first. Two reactions as
  common keep the order of the seven.
- **Long names and large text:** a first name too long for the line is cut off
  with "…". Where the text is so large that little of it would show, the line
  says only how many people reacted.
- **No line** when nobody has reacted. Whether it shows is settled as the
  reactions open, so someone else's first reaction moves nothing meanwhile.
- **Badges:** Circle's are its own filled icons, over the photo's corner.
  Profiles and title pages keep their emoji, beside the photo and in the sheet.
- **Names come with the counts,** from the same rows
  ([emoji reactions](title-feed.md#emoji-reactions)), so the line needs no
  read of its own.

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

**Implementation note:**
[Issue #1017](https://github.com/jubishop/screenr/issues/1017) built it in
`ios/Screenr/TitlePage/TitleHeaderView.swift`:

- **Tiles:** `ActionTiles` in `ios/Screenr/Shared/ActionTiles.swift` shows the
  row, or full-width rows once any label doesn't fit its tile on one line. The
  labels are in the caption text style, the largest that keeps "Recommended"
  whole in a tile at xxLarge on a 402-point-wide iPhone. The icons are
  `hand.thumbsup`, `star` or, to edit, `pencil`, and `trophy`. A chosen
  Recommend or top 10 fills its icon and is tinted as a chosen status is.
- **Names:** VoiceOver reads "Recommend to friends" and "Add to top 10" for
  tiles not chosen, and otherwise the visible label.
- **Layout:** the poster sits beside the name and status up to xxxLarge, and
  above them at the accessibility sizes and where a word of either doesn't fit
  beside it. "Finished" doesn't at xxLarge on a screen 320 points wide, an
  iPhone's with Display Zoom. A failed change's message shows beneath the
  actions, and the page scrolls to it, since at the accessibility sizes the
  status button can sit a screen above it.
- **Our picks:** its row looks like the tiles. At the accessibility sizes the
  arrow to the other friends goes beneath it, as wide.
- **Synopsis:** `TitleSynopsis.swift` cuts it after three lines, and VoiceOver
  reads all of it. More follows the last line, or goes beneath the words at
  the accessibility sizes.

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

Still, nothing loads from YouTube until the viewer presses play. This supersedes
the "Play trailer" row and the player's place in
[Trailer collapsed until played](archive/web-interface.md#trailer-collapsed-until-played--2026-10-12)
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

**Implementation note:**
[Issue #1104](https://github.com/jubishop/screenr/issues/1104) built it. The
badge is a white symbol on a dark circle, like a top 10 poster's rank, so it
shows over any artwork, and over the initial of a title without any. The player
spans the page at every text size. Where large text puts it past the screen's
end, the page scrolls to it as it opens. The player also closes once no poster
on screen could stop it: when a read of the page fails, which hides the title,
when another screen, tab, or the Notifications sheet covers the page, and when a
read brings another trailer or none. It stays closed as the page returns.
Full-screen video shows over a failed read, so it plays on until it leaves full
screen. See [trailers](../ios/README.md#trailers).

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

**Implementation note:** The Your circle heading row's button starts
[posts without a title](title-feed.md#discussion-posts-without-a-title). A TV
title's composer has Season and Episode pickers.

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

**Implementation note:** `ios/Screenr/Shared/Avatar.swift` is the shared avatar.
The first letter is the first whole character a reader sees, so a leading emoji,
flag, or accented letter stays intact. A hash of the user ID picks one of eight
colors. A [profile photo](data-and-access.md#profile-photos) covers the initial,
which remains while the photo loads or if it cannot load. Blocked people show
the initial.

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

**Implementation note:** The Block message adds "This ends your friendship." or
"This removes the pending friend request." when either applies.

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

**Implementation note:** Remove asks "Remove this comment? Its text will be
erased.", and Revoke asks "Revoke this invitation? Its link will stop working."
The app asks in the system's
[confirmation dialogs](../ios/README.md#conversations).
