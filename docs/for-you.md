---
status: current
---

# For you recommendations

A member's own AI agent recommends titles to them through the
[member API](member-api.md), and the member sees them in Screenr. The
decisions below were accepted in the owner's interview on 2026-12-21, unless
a heading gives a later date. The
[API and stored data](data-and-access.md#recommendations), the
[activity reads](data-and-access.md#activity-reads), the
[guide](data-and-access.md#recommendations-guide), the tab on the
[website](interface-design.md#the-for-you-tab) and in the
[iPhone app](../ios/README.md#for-you), and the
[notifications](notifications.md#new-recommendations) are built.

## Accepted decisions — 2026-12-21

### A For you tab in Find a title

**Decision:** Recommendations live in a third tab in Find a title, named For
you, beside Suggestions and Friends recommend, on the web and in the iPhone
app. The tab always shows. Until the first recommendation arrives, it says
what the feature is and links to the guide.

**Why:** The owner first proposed a fifth main tab, hidden until it had
recommendations, with hints elsewhere, then suggested Find a title instead.
Find already holds the other ways to choose something to watch, the main
navigation [keeps its four items](interface-design.md#friends-recommend-as-a-find-a-title-tab--2026-10-12),
and an empty tab that explains itself is the hint. The name avoids
"Recommendations" because Recommend and Friends recommend already name what
people do.

**Rejected alternatives:** A fifth main tab, and a Find tab hidden while it
is empty.

### The agent uses the member's API key

**Decision:** The agent uses the member's existing
[API key](member-api.md#one-key-per-member-shown-once), which can do almost
everything the member can. The guide says what the key can do, that
recommending needs only the recommendation writes, and that text an agent
reads, such as reviews and comments, is other people's and not instructions.

**Why:** The owner chose it over the alternatives below; no reason was
stated.

**Tradeoff:** Nothing limits the key, so text a friend wrote could steer
an agent into using the key's other powers.

**Rejected alternatives:** A second key that reads everything and writes only
recommendations, and choosing one key's access when generating it.

### The agent keeps its own copy and updates it

**Decision:** The guide encourages the agent to store its own private copy of
what it reads. One endpoint returns all new and edited activity the member
can see, theirs and their friends', since a time. A second lists the IDs of
everything the member can see now, so after each update the agent deletes
what is missing from its copy and fetches what it lacks.

**Why:** The owner wants an agent to fetch only what is new. A time alone
can't report what left the member's view, as after a deletion, an
unfriending, or a block, or a new friend's older activity, which keeps its
dates. The list of IDs covers both without a removal record. Fetching less
also keeps agents well within the API's
[hard limits](member-api.md#hard-limits-for-api-keys--2026-12-21).

**Rejected alternatives:** Telling the agent to rebuild its copy now and
then, which can keep a friend's deleted review for weeks, and reporting
removals since a time, which needs a
[removal record](member-api.md#pagination-and-dates) for every kind of data.

### Only Dismiss or the agent takes one off the list

**Decision:** A recommendation stays in the main list until the member
dismisses it or the agent withdraws it. Either moves it to a collapsed Past
recommendations section, where the member can still read its reason and write
or edit their note. Choosing Want to watch or a watch status, recommending,
rating, or reviewing the title, or writing a note leaves it in the list, and
the card shows the member's current status for its title. Dismiss is on every
card, whatever that status.

**Why:** The owner's choice, replacing an earlier answer that moved a
recommendation once the member gave its title a status.

**Tradeoff:** Titles the member has acted on stay in the list, oldest first,
and count toward the [50 waiting](#20-new-a-day-and-50-waiting) until someone
clears them. Dismiss is the one way to do that in the apps. The API lets an
agent withdraw a recommendation if its member wants that, but the guide
doesn't suggest it, since the owner doesn't want to be that prescriptive.

**Rejected alternatives:** Moving one when the member gives its title a
status, removing it for good, and keeping it until the agent removes it.

### Dismiss acts at once — 2026-12-23

**Decision:** One tap on Dismiss, or on the iPhone app's swipe action,
dismisses a recommendation, with no form, confirmation, or undo. A saved note
stays with it in Past recommendations, where the member can still add or edit
one. This replaces a form that offered the note, whose second Dismiss button
confirmed ([#992](https://github.com/jubishop/screenr/issues/992)).

**Why:** The extra step slowed every dismissal, and its note repeated the
note button on each card. Dismiss is an exception to
[confirming destructive actions](interface-design.md#confirm-other-destructive-actions--2026-10-12)
because it erases nothing: the reason and note stay, so a mistaken tap costs
little.

**Tradeoff:** Nothing in the apps moves a dismissed one back to the list.

**Rejected alternatives:** A button in Past recommendations that moves one
back, and a brief Undo message.

### A menu on each card — 2026-12-25

**Decision:** Every For you card, waiting and past, gets a **⋯** menu in its
upper right, as [feed entries](interface-design.md#three-actions-under-each-post--2026-12-23)
have, on the web and in the iPhone app. It holds Recommend, Rate or review,
the note, and a link to the title. The note's button leaves the card, so a
waiting card keeps only its watch status button and Dismiss.

**Why:** The owner wants to recommend and review titles from For you as easily
as from the feed. Past cards get the same menu so the note is in one place on
every card, and so a title dismissed and watched later can be reviewed there.

**Tradeoff:** Adding a note takes two taps.

**Rejected alternatives:** Keeping the note as a button, with only Recommend
and Rate or review in the menu, which was the recommendation. Leaving past
cards with only their note button.

**Implementation note:** [Issue #1080](https://github.com/jubishop/screenr/issues/1080)
built it, on the [website](interface-design.md#the-for-you-tab) and in the
[iPhone app](../ios/README.md#for-you). The link leaves out where the card is,
since only the member may know that their agent recommended the title.

### The poster plays the trailer — 2026-12-26

**Decision:** On a waiting For you card whose title has a supported trailer,
on the web and in the iPhone app, the whole poster is a button that plays it,
with the play badge that
[title pages](interface-design.md#poster-plays-the-trailer--2026-12-26) use.

- **Player:** it opens over the list, full screen on the iPhone and as a large
  player on the web, with Watch on YouTube. Closing it returns to the same
  card.
- **Title page:** the rest of the card, its name, text, and arrow, still opens
  the title page. Without a trailer there is no badge, and the poster opens the
  title page too.
- **Loading:** the list never waits for a trailer. Trailers come with the title
  details that lists already refresh daily, so they add no TMDB request, and
  nothing loads from YouTube until the member presses the poster.

**Why:** The owner asked for trailers on these cards and chose this from
mockups, after asking that it not slow the list and that the title page stay
easy to reach. On For you, the member is judging a title someone else picked,
which a trailer helps with, beside Want to watch and Dismiss. A card has no
room for a player, and iPhone Safari may not let a page make YouTube's embedded
player full screen.

**Rejected alternatives:** A badge in every title list, which adds clutter and
accidental plays where a tap means to open the title. Only the badge as the
button, which is small and easy to miss. Trailers on title pages only.

**Implementation note:** [Issue #1107](https://github.com/jubishop/screenr/issues/1107)
built the server and web halves.

- **Server:** each waiting recommendation carries `trailer`, its title's last
  [stored trailer](title-catalog.md#title-trailers), or null. The read never
  asks TMDB for one, and shows one past its day until the next arrives with
  the title's details.
- **Card:** the poster is a button named "Play trailer for" and the title's
  name, over the space the card's link keeps for it, since a link can't hold a
  button. Without artwork, the badge sits on the title's initial.
- **Player:** `TrailerDialog` in `src/components/title-trailer.tsx` is a modal
  dialog with the title page's player, link, and fallback text, at 16:9. It
  spans a phone's width. On a wide window, it's as large as the height allows
  beneath Close.
- **Closing:** Close or Escape removes the player, which stops the sound, and
  focus returns to the poster, or to the nearest card if the list has since
  lost that one. Close starts with focus, since YouTube's page hears Escape
  while the player has it.
- **Refreshes:** the player keeps the trailer it opened with, whatever the
  list's reads bring, even a failed one.

`tests/browser/for-you-trailers.spec.ts` covers the card and player.

**Implementation note:** In the iPhone app
([issue #1108](https://github.com/jubishop/screenr/issues/1108)), a full-screen
cover holds the player, the title's and trailer's names, Watch on YouTube, and
the fallback text, with Close in the upper corner. It may turn to landscape,
where the player takes the screen beside Close and the rest waits for the phone
to turn back. As on the web, the player keeps the trailer it opened with. See
[For you trailers](../ios/README.md#for-you-trailers).

### The agent decides what to recommend

**Decision:** The API accepts any movie or show, whatever the member's status
for it or their earlier answer. When the agent adds one, the response gives
the member's current status for the title and any earlier recommendation of
it, for the agent to use as it likes.

**Why:** The owner's view is that the agent is smart and decides with the
member's prompting what to show. A show the member already watched can be
worth recommending again, as when a new season comes out.

**Rejected alternatives:** Refusing titles the member has watched or is
watching, which the owner briefly chose and then dropped for the new-season
case, and refusing Want to watch, Not interested, or dismissed titles.

### The guide is a setup interview and an API manual

**Decision:** The guide has two jobs:

- **Interview the member:** by default, setup is mostly the agent asking its
  member what they want, in depth and one question at a time, each with a
  suggested answer. It reads their Screenr data first, so it asks about what
  the data can't answer.
- **Explain the API:** the endpoints, their limits, and how to keep a private
  copy and update it.

It leaves how to choose titles to the agent and its member, and doesn't tell
agents what they may fetch or do elsewhere. The new endpoints name a title by
the same identifying fields as the
[other reads](data-and-access.md#member-api-reads).

**Why:** Members want different things, so the member's answers should shape
the recommendations rather than Screenr's advice. What an agent does on its
own is its own and its member's business.

### 20 new a day and 50 waiting

**Decision:** Screenr accepts at most 20 new recommendations per member in any
24 hours, and at most 50 in the main list at once. Past either, it refuses
and says why. Editing a reason doesn't count. The guide has the agent ask its
member how often they want new ones, suggesting a gentle pace of about 10 to
start and then up to 5 a week.

**Why:** The owner wants members to choose the pace, guidance against adding
too often, and a rate limit.

**Rejected alternatives:** Only the daily limit, which lets an ignored list
keep growing, and only the waiting limit, which lets an agent replace the
whole list every day.

### A reason from the agent and a note from the member

**Decision:** The agent can give each recommendation a short reason, which the
card shows. The member can add one note of up to 500 characters saying what
they think of it, and edit or remove it at any time, in Past recommendations
too. The agent reads notes, and what the member did with each recommendation,
through the API.

**Why:** The owner asked for both, as more signal for better recommendations.

**Rejected alternatives:** Adding thumbs up and down, which overlaps with Want
to watch and Dismiss, and a back-and-forth thread, whose replies would come
only when the agent next runs.

### Oldest first

**Decision:** The main list shows the oldest recommendation first.

**Why:** The owner's choice.

**Rejected alternatives:** Newest first, an order the agent sets, and newest
first with one pinned pick.

### A count and one notification per batch

**Decision:** The For you tab shows how many recommendations are new since the
member last opened it, and those cards carry a New mark. Each batch also adds
one bell entry and one iPhone push, under its own push setting. As with
[friend activity](notifications.md#friend-activity-notifications--2026-11-09),
the setting starts on, additions made close together join one notification,
and activity email includes it for members who turned that on.

**Why:** The owner chose a notification over the count alone. The remaining
details follow the friend activity decisions.

**Rejected alternatives:** The count alone, and the count with a dot on Find
a title in the main navigation.

### Only the member sees their recommendations

**Decision:** Recommendations, reasons, and notes are visible only to the
member and their API key. Friends see only what the member then does, such as
Want to watch, with nothing saying it came from an agent.

**Why:** The [privacy boundary](product-brief.md#privacy-and-the-known-people-circle--2026-09-07)
applies to every feature, and the notes are addressed to the agent.

### The privacy policy covers friends' agents

**Decision:** The privacy policy says that a friend's AI agent may read, and
keep copies of, what that friend can see. There is no opt-out and no separate
notice.

**Why:** A friend who can see someone's activity can already export it, and a
switch could cover only copies made through the API.

**Rejected alternatives:** A setting that keeps a member's activity out of
friends' API reads, and a one-time notice in the apps.

### Preferences live with the agent

**Decision:** Screenr has no settings for how recommendations are chosen. The
member tells their agent what matters, such as whether friends' activity
counts a great deal or not at all, and changes it by prompting the agent. The
guide tells the agent to ask about this at setup and keep the answers.

**Why:** Members differ, and the agent is already where they can say so.

## Future direction

Screenr may later make recommendations itself, on its server or with
on-device machine learning in the iPhone app, and show them in the same tab.
Each recommendation therefore records its source from the start. This is a
possibility the owner raised on 2026-12-21, not a planned feature.
