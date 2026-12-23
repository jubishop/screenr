---
status: current
---

# Notifications

Screenr notifies members about friend requests, acceptances, comments,
replies, mentions, titles friends save to watch with them, the activity of
friends they choose, and what their own AI agent recommends through a bell panel, optional activity email, and iPhone
push notifications.
This page holds the accepted notification decisions and describes their
implementation. The [email worker](running-screenr.md#email-worker) and
[provider configuration](running-screenr.md#provider-configuration) describe
email delivery setup, and [push delivery](#push-delivery) describes the
pushes.

## Notification triggers — 2026-09-04

**Decision:** At launch, notify users about friend requests and acceptances,
comments on their posts or reviews, and replies to their comments. Watch
updates, ratings, and recommendations appear in the feed without generating
alerts. Notification visibility and previews follow the existing access,
blocking, and spoiler rules.

**Why:** The user accepted notifications focused on these interactions,
with routine viewing activity left in the feed.

**Updated — 2026-11-09:** A member can now turn on alerts for every feed
entry of a friend they choose, under
[friend activity notifications](#friend-activity-notifications--2026-11-09).
Watch updates, ratings, and recommendations from other friends still notify
no one.

**Updated — 2026-11-12:** Mentioning a friend with `@` notifies them, with
its own Mentions push setting, under the
[mentions decision](product-brief.md#mentions--2026-11-12).
[Issue #666](https://github.com/jubishop/screenr/issues/666) tracks it.

**Updated — 2026-12-21:** What a member's own AI agent recommends to them
notifies them once per batch, under the
[For you decision](for-you.md#a-count-and-one-notification-per-batch). See
[new recommendations](#new-recommendations).

**Updated — 2026-12-23:** Saving a title to watch with a friend notifies
that friend, with its own push setting, under the
[Our picks decision](watch-together.md#our-picks--2026-12-23). See
[Our picks](#our-picks).

## Repeated friend requests notify again — 2026-11-09

**Decision:** A member can send a friend request again after cancelling it
or after the other person declines it, and each new request notifies like
the first: a new bell notification, a push to each of the recipient's
iPhones under the Friend requests push setting, and activity email for
recipients who turned it on. Screenr adds no cooldown and collapses no
friend request notifications. Blocking is the defense: a member who wants
no more requests from someone blocks them, which stops new requests from
either side.

Cancelling or declining deletes the request, and a new request starts with
a new creation time, which the friendship trigger in
`010-notifications.sql` turns into a new notification and the push trigger
in `029-push-jobs.sql` into a push to each device. A withdrawn request's
notification leaves the bell and counts.

**Why:** The user decided to rely on blocking in
[issue #599](https://github.com/jubishop/screenr/issues/599), which a
repository review raised. Screenr is
[invite-only](product-brief.md#invite-only-launch--2026-09-04), so repeated
requests can come only from people already in the circle.

**Rejected:** a 30-day cooldown after a decline, with friend request
notifications collapsed per pair per day, which the review recommended; and
collapsing the notifications alone.

## Friend activity notifications — 2026-11-09

**Decision:** On an accepted friend's profile, a bell toggle in the header
beside Watch together turns on notifications for all of that friend's
activity, on the web and in the iPhone app. The bell shows whether it is on.
One tap toggles it and shows a short confirmation, such as "You'll be
notified about Maya Chen's activity." It starts off for every friend.

While it is on, each new feed entry the friend creates that the member can
see notifies them: watch status changes, ratings and reviews, Recommend,
Want to watch, title comments, and posts without a title. The friend's
replies in other people's discussions don't notify through it. Neither do
review or rating edits or withdrawals, though they still move the entry in
the feed.

Close-together actions follow the feed's
[combined cards](title-feed.md#combine-one-persons-close-together-title-actions--2026-11-08):
an action that joins a card whose notification is still unread updates that
notification, for example to "finished and reviewed", instead of adding
another. Pushes of this kind wait about two minutes so actions in the same
minute arrive as one alert.

These notifications reach the bell, iPhone push under a new Friend activity
push setting, and activity email for members who turned it on. The push
setting is on by default, since the member already chose each friend. They
follow the existing access, blocking, and spoiler rules.

The setting is private; the friend is never told. Ending the friendship,
by unfriending or by a block from either person, deletes it, and becoming
friends again starts with it off.

**Why:** The user wants to follow chosen friends' activity, not only
activity that touches their own posts. The user accepted each
recommendation offered during the interview.

**Rejected:** Notifying for the friend's replies in any discussion;
notifying only for reviews, Recommend, and posts; one notification and an
immediate push per action; leaving friend activity out of activity email,
or out of push and email both; a checked item in the profile's More actions
menu; pausing the setting while not friends and resuming it on refriending;
and notifying for review or rating edits.

[Issue #648](https://github.com/jubishop/screenr/issues/648) built it; see
[friend activity](#friend-activity).

## Notification delivery — 2026-09-04

**Decision:** Provide an in-app notification inbox and opt-in email alerts
for the agreed notification triggers. Activity email alerts remain off until
the user enables them. Browser push notifications are outside the initial
release.

**Why:** The user accepted email as a way to notice friend requests and
replies before checking Screenr becomes a habit.

## Notification panel — 2026-09-11

**Decision:** Open notifications from a bell near the Screenr logo or a
similar persistent position. The bell opens a dropdown panel over the
current page, following the interaction shown in the user's Facebook
reference. Keep the current page in place beneath the panel; opening
notifications does not navigate to a separate page.

On desktop, anchor the dropdown to the bell. On phones, open a full-screen
Notifications panel with a clear Close button. Closing either panel returns
the reader to the same page and scroll position, preserving unfinished
comments.

**Why:** The user wants to check notifications in place and explicitly
selected an overlay instead of the proposed full Notifications page.

**Tradeoff:** The panel temporarily covers part of the current content.
The phone layout covers the full screen to provide enough room to read
and select notifications.

## Notification read state — 2026-09-11

**Decision:** Mark an individual notification read when the member selects
it. Provide a **Mark all as read** action. Opening the panel alone does not
mark notifications read. The bell shows the unread count.

**Why:** The user accepted explicit read actions so opening the panel does
not clear notifications they have not selected.

**Tradeoff:** Members must select notifications or use the bulk action to
clear the unread count, even if they have skimmed the list.

**Updated — 2026-12-22:** Opening the For you tab also marks its unread
notification read, however the member got there, and the next batch then
notifies again. The owner decided this in
[issue #972](https://github.com/jubishop/screenr/issues/972): a member who
read the tab but ignored the bell would keep a badge for titles they had seen,
and get one push and then no more, since later batches join an unread
notification without one. Everything else still waits for the bell, a tapped
push, or **Mark all as read**. See [new recommendations](#new-recommendations).

**Rejected:** reading it only from the bell, and starting a new notification
after 24 hours as friend activity does, which would add up to an entry a day
for a member who never opens them.

## Notification retention — 2026-11-01

**Decision:** Delete a notification more than a year old, counted from its
arrival, once it is read or while its recipient can't see it, in the
worker's existing periodic cleanup. Unread notifications the recipient can
see stay until read. The privacy policy states this retention.

**Why:** The user accepted the recommendation in
[issue #377](https://github.com/jubishop/screenr/issues/377), which found
notifications were never pruned. Keeping unread ones means nothing a member
can see disappears unseen. A notification that access hides, as after a
block, an unfriending, a removed reply, a withdrawn entry, or an edit that
drops a mention, stays unread, since Mark all as read skips it, so the
[unread count](#bounded-reads) walks past it on every read. On 2026-12-13
the user chose to delete hidden unread ones more than a year old, in
[issue #839](https://github.com/jubishop/screenr/issues/839), so that cost
stops growing with history. This supersedes keeping every unread
notification until read: a notice more than a year old that access hides no
longer returns when access does. One to or from a suspended member, or
about a reply on their post, stays while the suspension lasts, since lifting
a suspension restores everything it hid
([member suspension](data-and-access.md#member-suspension)).

**Rejected:** deleting every notification after a year, read or unread, and
keeping all notifications indefinitely. For hidden unread notifications:
having Mark all as read mark them read too, marking a notification read when
an irreversible change hides it, and accepting the cost.

## Unread count capped at 100 — 2026-11-09

**Decision:** Count at most 100 unread notifications, for the bell and for
every push's badge. The web's and the iPhone app's bells show "99+" past 99.
The app icon's badge can show only a number, so it reads 100 for any backlog
of 100 or more.

**Why:** The user accepted the recommendation in
[issue #582](https://github.com/jubishop/screenr/issues/582). Unread
notifications stay until read, and each one counted needs its own visibility
check, so an exact count's cost grew with a member's backlog on every screen
read, panel poll, and push.

**Rejected:** keeping exact counts with a set-based visibility check, as the
feed uses, whose cost still grows with the backlog.

## Activity email timing — 2026-09-11

**Decision:** For members who enable activity emails, wait 10 minutes and
combine new notifications that are still unread into one email. Omit
notifications read before delivery. Opening the panel does not prevent an
email unless the member reads the notifications or marks them all read.

**Why:** The user accepted a delay to reduce emails from active
conversations and omit notifications already read in Screenr.

**Tradeoff:** Email alerts arrive later than in-app notifications. Activity
email remains off by default under the existing delivery decision.

## Activity email sends without the write lock — 2026-11-01

**Decision:** The worker checks an activity email's visibility and marks the
job as sending while it holds the write lock, then calls Resend with no lock
held. Blocks and email opt-outs bump a generation the job records; a send
that raced one is recorded as stale and never retried. Member writes never
wait on Resend.

**Why:** The user accepted the recommendation in
[issue #359](https://github.com/jubishop/screenr/issues/359). Holding the
lock across a send of up to 10 seconds made member writes fail with
"Screenr is busy" for as long as Resend was slow.

**Tradeoff:** An email already in flight when a block or opt-out commits can
still arrive seconds later. It holds only what the recipient could see when
the send started. Rejected: keeping the lock across the send with a shorter
Resend timeout and a pause after repeated failures.

## Current implementation

The bell beside the logo shows the current unread count. It opens an anchored
dropdown on desktop and a full-screen panel on phones. Close or Escape returns
to the underlying page without losing its scroll position or comment drafts.
The panel has All and Unread filters and controls for earlier notifications.
Opening it does not mark notifications read. Selecting a notification marks
it read and opens its person or exact title reply. A reply on a
[post without a title](title-feed.md#discussion-posts-without-a-title) opens
on the friends feed instead. A pending friend request
also shows Accept and Decline; Decline asks for the
[in-page confirmation](interface-design.md#confirm-other-destructive-actions--2026-10-12)
first. Either action marks that notification read and answers only that
request while it is still pending, so a stale Decline cannot end a friendship.
The answered row keeps its result in place of the buttons until the panel
closes or changes view, and selecting it still opens the person.
**Mark all as read** applies
through the newest notification in the displayed snapshot, leaving later
arrivals unread. Older pages and their refreshes keep that boundary; returning
to **Latest notifications** displays new arrivals and updates the boundary.
The open panel reads its page every three seconds while visible and when the
page becomes visible again. Each poll sends the version of the page it shows,
and an unchanged page answers 304 without a body, so the panel keeps its list,
paging, and boundary without rendering again
([issue #199](https://github.com/jubishop/screenr/issues/199)). Changing the
view or a failed read clears the version, so the next read is whole. A
failed read replaces the list with its message and Try again; one that
passes its ten-second deadline says "Refresh timed out. Please try again.",
as a failed screen read does. A failed selection, Accept, Decline, or Mark
all as read keeps the list and focus, and shows its message beside the
control: beneath the notification's buttons, in its Decline confirmation, or
beneath the panel controls
([issue #361](https://github.com/jubishop/screenr/issues/361)).

The iPhone app's bell, at the root of every tab, opens the same panel as a
sheet over the current screen
([bell decision](ios-app.md#bell-in-every-tab-and-find-as-the-search-tab--2026-10-13),
[issue #235](https://github.com/jubishop/screenr/issues/235)). It has the
same filters, pages, boundary, polling, and friend request controls, with
the system's confirmation for Decline. Selecting a notification closes the
sheet and opens its item on the current tab, or a feed entry on Circle; a
failed action shows its message in an alert. The
[iPhone guide](../ios/README.md#notifications-sheet) describes the code.

Migration `010-notifications.sql` creates notification records and transaction
triggers for friendship and comment events. It seeds existing pending friend
requests without sending email. It does not backfill old comments or accepted
friendships. Invited signup creates one new-friend notification for the inviter.
Comments notify their content owner and addressed commenter, excluding the
actor and duplicate recipients. Watch status changes and reviews notify only
members who follow the friend's [activity](#friend-activity); comments on a
progress entry, review, or post without a title notify like comments on other
entries. Migration `024-discussion-posts.sql` finds a post's
owner for the trigger and the visible list. Notifications use current names
and access. The bell and activity email contain no comment text; the iPhone
push extension's
[single notification read](data-and-access.md#single-notification-read) adds
a short excerpt, except for spoilers. Withdrawn requests and deleted or
inaccessible comments disappear from lists and counts. Restoring comment
access preserves the notification's read state.

### Friend activity

[Issue #648](https://github.com/jubishop/screenr/issues/648) built
[friend activity notifications](#friend-activity-notifications--2026-11-09).
Migration `045-friend-activity.sql` adds the storage, and
`src/server/friend-activity.ts` the setting and the notifications.

- **Setting:** `friend_activity_follow` holds one row per member and
  followed friend. The `activity-notifications` action, with the friend's
  user ID as `target` and `enabled`, turns it on only for an accepted
  friend, else answering 404 "Friend not found.", and responds
  `{"activityNotifications": true}` or `false`. The profile screen's
  `profile.activity_notifications` reports the viewer's own setting, so the
  friend's reads never show it. A trigger on `friendship` deletes both
  members' rows when the friendship ends, by unfriending, a block, or
  account deletion, in the same transaction.
- **Profile:** on an accepted friend's profile, a bell beside Watch together
  is a toggle named "Activity notifications", outlined when off and filled
  when on. While a tap saves, the bell shows the new choice and ignores
  taps, and a failure restores the saved one with its message. A save shows
  "You’ll be notified about Maya Chen’s activity." or "You won’t be notified
  about Maya Chen’s activity." beneath the actions until the next one. The
  web's is in `src/components/profile-view.tsx`; the
  [iPhone guide](../ios/README.md) describes the app's.
- **Trigger:** each new action calls `notifyFriendActivity` in its
  transaction: a new or changed watch status, a new or restored review,
  Recommend or Want to watch turned on, a top 10 addition or move to a new
  rank, a title comment, or a post. Edits, unchanged statuses, shifted top 10
  titles, replies, and withdrawals don't. Each follower who can
  still read the friend's entries gets a `friend_activity` notification
  naming the entry in `entry_id`, with `email_pending` from their activity
  email setting.
- **Combined cards:** when the follower has an unread friend activity
  notification about any entry in the new entry's
  [combined card](title-feed.md#combined-title-actions), including the same
  entry, and its `created_at` is within the last 24 hours, as a card's
  actions are, that `created_at` moves to the new action's time instead of a
  new notification. An entry that acts again later, such as a show's next
  status days on, notifies again. It keeps its place in the bell, which lists by arrival, so
  an alert already delivered still opens it. `cardEntries` in
  `src/server/feed.ts` reads a card's entries with the feed's own grouping.
- **Visibility:** `bell_notification` shows one while its entry is
  active, the recipient can read the friend's entries, neither has blocked
  the other, and the recipient hasn't reported the entry. A withdrawn entry
  hides it, and taking the action again brings it back.
- **Wording:** the bell and activity email name the card's current actions,
  in the feed's author-line words from `actionsPhrase` in `src/shared.ts`,
  then the title (or with the title in place of "it" for a top 10 entry),
  such as "Theo Park finished and reviewed Harbor Lights.", "Theo Park
  recommends and added Harbor Lights to their top 10 at #3.", "Theo Park
  moved Harbor Lights to #1 in their top 10.", "Theo Park is caught up on
  Harbor Lights.", "Theo Park commented on Harbor Lights.", or "Theo Park
  posted.". Selecting one opens its entry, which opens the card it is in.
- **Push:** the `friendActivity` push setting, on by default, decides between
  an alert and a badge-only update. The push waits two minutes, so the
  actions of one card in that time send one alert, and an update to a
  notification whose alert already went sends nothing. The alert has no
  category and threads by its entry. The extension's
  [single notification read](data-and-access.md#single-notification-read)
  adds `activity`, such as "finished and reviewed Harbor Lights", and the
  excerpt of a title comment or post.
- **Older iPhone builds:** builds that predate the kind decode it as
  `unknown` and show its `message` in the bell and as the push body, so the
  minimum build stays as it is.

`tests/app/friend-activity.test.ts` covers the setting, the trigger,
combining, visibility, and the lifecycle, `tests/app/push-delivery.test.ts`
and `tests/app/notification-email.test.ts` the push and email, and
`tests/browser/notifications.spec.ts` the web toggle.

### Mentions

[Issue #666](https://github.com/jubishop/screenr/issues/666) notifies a
friend mentioned with `@`, under the
[mentions decision](product-brief.md#mentions--2026-11-12); see
[mentions](title-feed.md#mentions) for the composers and the text.
Migration `049-mentions.sql` adds the `mention` kind and the `push_mention`
setting, and `notifyMentions` in `src/server/mentions.ts` creates the
notifications in the write's transaction.

- **Trigger:** saving a reply, title comment, post, or review notifies each
  friend it mentions, other than its writer, so a self-mention notifies no
  one. A reply's notification names it in `comment_id` and an entry's in
  `entry_id`, with `email_pending` from the recipient's activity email
  setting.
- **One notification:** a reply's comment or reply notification covers the
  people it already notifies, the entry's owner and the person it answers,
  so a mention sends them nothing more. An entry notifies each friend once:
  a review edit notifies only the friends it newly mentions, and mentioning
  someone again brings back their earlier notification without a new push,
  or notifies them anew once the
  [retention](#notification-retention--2026-11-01) cleanup has deleted it.
  A friend who follows the writer's
  [activity](#friend-activity) and is mentioned in their new entry gets only
  the mention notification.
- **Visibility:** `bell_notification` shows one under its reply's or
  entry's own rules, while the item still mentions the recipient and they
  haven't reported it. Removing the item, an edit or withdrawal that drops
  the mention, a block, or lost access hides it, and each queues a
  [badge-only update](#badge-only-updates) for the counts it lowers.
- **Wording:** the bell and activity email say where the friend mentioned
  the member: "Maya Chen mentioned you in a reply about Harbor Lights.",
  "… in a comment about Harbor Lights.", "… in a review of Harbor Lights.",
  or "… in a post.". Selecting one opens the reply or entry, as a comment
  notification does.
- **Push:** the `mention` push setting, called Mentions in the app and on by
  default, decides between an alert and a badge-only update. The alert goes
  at once, has no category, and threads by its entry. The extension's
  [single notification read](data-and-access.md#single-notification-read)
  adds `activity`, such as "mentioned you in a reply about Harbor Lights",
  and the excerpt of the mentioning text.
- **Older iPhone builds:** builds that predate the kind decode it as
  `unknown` and show its `message` in the bell and as the push body, so the
  minimum build stays as it is.

`tests/app/mentions.test.ts` covers the trigger, deduplication, and
visibility, `tests/app/push-delivery.test.ts` and
`tests/app/notification-email.test.ts` the push and email, and
`tests/browser/mentions.spec.ts` the bell.

### New recommendations

[Issue #940](https://github.com/jubishop/screenr/issues/940) tells a member
that their own AI agent [recommended titles](for-you.md) to them. Migration
`065-recommendation-notifications.sql` adds the `recommendation` kind, the
`push_recommendation` setting, and the `bell_notification` view, and
`addRecommendations` in `src/server/recommendations.ts` creates the
notification in the write's transaction.

- **One per batch:** each `recommendation` row names the notification that
  told of it in `notification_id`. Those added while the member's last such
  notification is unread join it and move its `created_at` to now, however
  long ago it came, so one request or several in a row make one bell entry.
  It keeps its place in the bell, as friend activity does. One that no longer
  shows isn't joined; the next titles start another. A title already waiting
  and a changed reason notify no one.
- **No sender:** the agent isn't a member, so `notification.actor_id` is null
  for this kind and no other. The bell names "Your agent", with a sparkle in
  place of an avatar. Since iPhone builds and the member API promise an actor
  for every notification, `bell_notification` gives the member's own ID, and
  the member API's `actor` is the member.
- **Visibility:** it shows while any of its recommendations is waiting.
  Dismissing or withdrawing the last one hides it, which queues a
  [badge-only update](#badge-only-updates) if it was unread and advances the
  change mark by which remembered screens answer 304.
- **Wording:** one waiting title is named, as in "Your agent recommended
  Harbor Lights.", and more are counted, as in "Your agent recommended 4
  titles.". Only those still waiting count. The bell, push, and email all open
  the For you tab, `/search?tab=for-you`.
- **Read by the tab:** the `open-recommendations` action, which clients run
  when the tab shows a new title, marks the unread notification read in its
  transaction, with a [badge-only update](#badge-only-updates)
  ([decision](#notification-read-state--2026-09-11)). A batch opened within
  its two minutes therefore sends no alert, and neither does one that arrives
  while the tab is open and visible. Clients run it only while the member can
  see the page, so a background tab, a locked phone, or an app in the
  background reads nothing until the member returns. Its `through` names the
  last title shown, so one that arrived since the page's read stays new. If it
  had joined the notification, it gets another, with an alert of its own
  unless the tab shows it within two minutes, so an unread notification never
  tells of a title the member has seen. iPhone builds from before 2026-12-22
  send no `through`, which marks everything added before the action read. The
  client then reads the screen again, whose count the bell takes, and an open
  bell panel or sheet whose page has another count reads again too, all before
  the next poll.
- **Push:** the `recommendation` push setting, on by default and called
  Recommendations from your agent in the app, decides between an alert and a
  badge-only update. The push waits two minutes, so titles added in that time
  send one alert, and joining a notification whose alert already went sends
  nothing. The alert has no category or thread. The app shows it as an
  ordinary alert with the bell's sentence, since no one sent a message.
- **Older iPhone builds:** builds that predate the kind decode it as
  `unknown`. They show its `message` in the bell, and their push shows it as
  a message from "Your agent". Those that also predate the For you tab, such
  as the App Store's 1.0 (10), open Find a title on Suggestions, so the
  minimum build stays as it is. They require `actor` and `actorId` in every
  notification, and one null would fail their whole list.

`tests/app/recommendation-notifications.test.ts` covers joining, opening the
tab, the push and its setting, dismissal and withdrawal, email, the member
API, and the fields older builds require.
`tests/browser/for-you.spec.ts` covers the web bell, and `ForYouModelTests`
and `NotificationsModelTests` the app's.

### Our picks

[Issue #1000](https://github.com/jubishop/screenr/issues/1000) tells a member
that a friend saved a title to [watch with them](watch-together.md#our-picks).
Migration `067-our-picks.sql` adds the `pick` kind and the `push_pick`
setting, and `changePick` in `src/server/picks.ts` creates the notification in
the save's transaction.

- **Trigger:** a new pick notifies the other friend once. Saving a title the
  pair already has changes nothing and notifies no one, whoever added it.
  Saving it again after a removal is a new pick, which notifies again.
- **Visibility:** the notification names its pick in `pick_id` and is deleted
  with it, so removing the pick, marking it watched together, or ending the
  friendship takes it out of the bell and cancels a push or email that hasn't
  gone. If it was unread, that queues a
  [badge-only update](#badge-only-updates). A suspension hides it while it
  lasts. Removing a pick and marking it watched notify no one about the pick.
- **Wording:** "Maya Chen saved Harbor Lights to watch with you." Selecting it
  opens the title page. It never says who else either friend saved the title
  with.
- **Push:** the `pick` push setting, on by default, decides between an alert
  and a badge-only update. The alert goes at once and has no category or
  thread. The
  [single notification read](data-and-access.md#single-notification-read)
  gives `activity` as "saved Harbor Lights to watch with you".
- **Older iPhone builds:** builds that predate the kind decode it as `unknown`
  and show its `message` in the bell and as the push body, so the minimum
  build stays as it is. They have no control for the setting until
  [issue #1001](https://github.com/jubishop/screenr/issues/1001) adds it.
- **Rollback:** the release before migration 067 shows the notification with a
  comment's sentence and pushes it as a badge-only update.

`tests/app/picks.test.ts` covers the bell, push, and email.

### Bounded reads

Each screen read counts the member's unread notifications, and the open panel
reads a page every three seconds. Visibility depends on current friendships,
blocks, and comments, so it is checked on every read, and read notifications
stay for a year ([retention](#notification-retention--2026-11-01)). Each read
therefore checks only the notifications it shows or counts
([issue #375](https://github.com/jubishop/screenr/issues/375)).
`src/server/notifications.ts` walks the member's notifications newest first
through the `notification_recipient` index and checks each one's visibility
on its own, in a lateral subquery whose `LIMIT` keeps PostgreSQL from
flattening the check into joins over the whole history. A page stops after
31 visible notifications and the bulk-read boundary after the newest one.
The unread count, `unreadCount` in `src/server/push.ts`, which the bell,
screens, and badge pushes share, reads only unread notifications through
`notification_unread` (migration `039-notification-unread.sql`) and stops at
100 visible ones ([cap](#unread-count-capped-at-100--2026-11-09)), since
visible unread ones stay until read. It also walks the hidden unread ones,
which stay unread; the [retention](#notification-retention--2026-11-01)
cleanup deletes those more than a year old, so a count reads at most 100
visible notifications, a year of hidden ones, and any a suspension hides
([issue #839](https://github.com/jubishop/screenr/issues/839)). In a
[synthetic one-year circle](development-workflow.md#synthetic-circles) with
985 notifications, a page read 945 shared buffers instead of 8,455 and took
about 3 ms instead of 34 ms; a reader with 802 unread took about 20 to 25 ms
per exact count.
`tests/app/notifications.test.ts` fails if a page, the boundary, or the unread
count reads more notifications than it needs, or if the cleanup leaves a
hidden unread notification more than a year old for the count to walk.

Any write to `notification`, even a `DELETE` of no rows, advances the
[change mark](data-and-access.md#write-lock-and-refresh-behavior) by which
remembered feed and profile screens answer 304. The worker's
[retention](#notification-retention--2026-11-01) cleanup, about once a
minute, therefore deletes only after checking that some notification is due
([issue #582](https://github.com/jubishop/screenr/issues/582)), and
`tests/app/retention.test.ts` fails if a cleanup with nothing due advances
the mark. The check scans the table: one scan a minute costs less than a
`created_at` index would add to every insert and read mark. Unless a read
notification is due, it also checks the visibility of each unread
notification more than a year old, each on its own as a page does, until it
finds a hidden one; with 5,000 such notifications all visible, the check
took about 75 ms on a development Mac.

### Activity email

Members enable **Email me about new activity** in Account. The setting is off
by default. Only events created while it is on enter the email queue. After
the first pending event is 10 minutes old, the existing worker groups pending
events into one job. It sends only events still unread and accessible, using
the member's verified email address. Turning the setting off cancels queued
and unqueued activity emails; turning it back on does not send an old backlog.
While a change saves, the checkbox shows the new choice and ignores further
changes; a failed save restores the saved setting and shows the error.

Activity jobs store notification references, with message text generated from
current data immediately before each send. Each job keeps its original event
membership during retries. Identical retries reuse a provider idempotency key;
changes in visible content use a new key. As with any ambiguous network failure,
provider acceptance cannot always be determined locally. The worker
prioritizes sign-in codes. It builds each activity email under the write lock,
so access, preference, and read changes are ordered with that check, then
holds the job for a minute and calls Resend with no lock held
([decision](#activity-email-sends-without-the-write-lock--2026-11-01),
[issue #359](https://github.com/jubishop/screenr/issues/359)). A pass
first checks, without the lock, whether an activity email could be due: an
unsent activity job, or a pending notification at least ten minutes old for a
member who gets activity email. An idle worker, passing every second, then
leaves the lock alone
([issue #375](https://github.com/jubishop/screenr/issues/375)). Migration
`036-email-send-generation.sql` gives each job a generation. Every block bumps
the generation of all pending activity jobs, since a block also hides comments
in mutual friends' conversations, and an opt-out bumps that member's. A send
that fails after its job's generation changed is stale: the job expires at
once, is never retried, and its failure log adds `stale`. Other changes during
a send, such as reading a notification or unfriending, don't stop it; a retry
checks them again. A send that never records its result, as when the worker
stops abruptly, is retried once its hold ends.
Activity jobs expire after 24 hours, or at once when Resend rejects them
permanently; their notifications remain in the app.
The current worker and Resend configuration need no new service or credentials.

### Push notifications

The server stores each member's iPhone push devices and per-kind push
settings for friend requests, acceptances, comments, replies, friend
activity, new recommendations, mentions, and [Our picks](#our-picks). Every
kind is on by default, and
the settings are separate from activity email. The account screen payload
includes them, and the `push-settings` action saves them; see
[push devices and settings](data-and-access.md#push-devices-and-settings).
Signing out deletes that session's devices. The worker sends each new
notification to the member's devices as it is created, or about two minutes
later for [friend activity](#friend-activity) and
[new recommendations](#new-recommendations). The iPhone app asks
for permission after a new member joins or when a member first opens the
bell, registers its device on each launch, removes it while notifications are
off in iOS Settings, and opens a tapped notification's item and marks it
read; see
[iPhone push notifications](../ios/README.md#push-notifications).

### Push delivery

The worker sends pushes directly to APNs
([APNs delivery](ios-app.md#in-house-apns-delivery-from-the-worker--2026-10-13),
[issue #240](https://github.com/jubishop/screenr/issues/240)).
`src/server/apns.ts` holds the APNs client, and `src/server/push.ts` holds
the jobs and their delivery.

- **Jobs:** migration `029-push-jobs.sql` adds `push_job`. A trigger on
  `notification` queues one job per device of the recipient when the bell
  receives a notification, in the same transaction, due at once, or two
  minutes later for [friend activity](#friend-activity) and
  [new recommendations](#new-recommendations). Deleting the device or the
  notification deletes its jobs.
- **When it sends:** a separate loop in `screenr-worker` claims due jobs about
  once a second and sends up to 50 at a time. It sends a notification's push
  only while the notification is visible to the device's current member under
  the bell's rules and still unread, and while the device's session is live.
  Otherwise it deletes the job without sending. A phone that another member
  has since signed in to therefore never receives the first member's
  notification. The push is an alert when that member allows the
  notification's kind; for a kind they turned off, it is a
  [badge-only update](#badge-only-updates) with the new count.
- **Environments:** each device goes to its own APNs host:
  `api.sandbox.push.apple.com` for `sandbox` devices and `api.push.apple.com`
  for `production` devices. The worker keeps one HTTP/2 connection per host
  and replaces it after GOAWAY, a connection failure, a request that gets no
  answer in 10 seconds, or 15 idle minutes.
- **Signing:** each request carries an ES256 provider token that
  `src/server/apple-jwt.ts` signs with the APNs key from `APNS_PRIVATE_KEY`.
  It names `APNS_KEY_ID` and is issued by `APPLE_TEAM_ID`. The worker reuses
  a token for 50 minutes, inside APNs' limits of one new token per 20 minutes
  and none older than an hour.
- **Stale tokens:** APNs status 410, or 400 with `BadDeviceToken` or
  `DeviceTokenNotForTopic`, deletes the device and its jobs. The app
  registers again on its next launch.
- **Retries:** status 429 or 5xx, a 403 `ExpiredProviderToken`, a stream
  that ends without a status, a connection failure, or a timeout retries the
  job after 2, 4, 8, and up to 60 seconds.
  Any other rejection drops the push. Jobs that are not sent within 24 hours
  expire, and the worker deletes them. Each failure is logged as
  [`push delivery failed`](deployment.md#failure-logs).
- **Without settings:** with none of `APPLE_TEAM_ID`, `APNS_KEY_ID`, and
  `APNS_PRIVATE_KEY`, as in development and CI, the worker prints
  `push delivery off` once and sends nothing; its push loop only deletes
  expired jobs. Incomplete settings or an unreadable key log the same event
  as a failure.

Each alert has this payload. The notification ID is a string, as in the API,
and the app's Notification Service Extension uses it to
[fetch the notification](data-and-access.md#single-notification-read) and
build the visible alert
([push content](ios-app.md#the-extension-fetches-push-content--2026-10-13)):

```json
{
  "aps": {
    "alert": { "body": "New activity on Screenr" },
    "badge": 3,
    "sound": "default",
    "mutable-content": 1,
    "category": "COMMENT",
    "thread-id": "0b6f7a52-6c1e-4f0e-9a51-3d2f4c8e1a77"
  },
  "notificationId": "42"
}
```

- **Badge:** the member's unread count when the push is sent, the same count
  as the bell's, so at most 100
  ([cap](#unread-count-capped-at-100--2026-11-09)).
- **Sound:** every alert plays the phone's default notification sound, the
  user's choice on 2026-10-13. Badge-only updates are silent.
- **Category:** the app registers the categories and their
  [actions](ios-app.md#notification-actions--2026-10-13):

  | Kind | `category` | Actions |
  | --- | --- | --- |
  | `friend_request` | `FRIEND_REQUEST` | Accept and Decline |
  | `comment`, `reply` | `COMMENT` | Reply, with a text field |
  | `friend_accepted`, `friend_activity`, `mention`, `recommendation`, `pick` | none | none |

  The actions run in the background without opening the app, after the
  member unlocks the phone. Accept and Decline send
  `respond-friend-request`, which marks the request read as the bell's
  buttons do. Reply reads the
  [single notification](data-and-access.md#single-notification-read), posts
  `comment` with its `thread` as the `conversation` and its `comment` as
  `replyTo`, never marked as a spoiler, and then sends `read-notification`.
  The server queues the usual [badge-only update](#badge-only-updates) for
  each count these change. See
  [iPhone push notifications](../ios/README.md#push-notifications).

- **Thread:** comments, replies, friend activity, and mentions use their
  entry's ID as the `thread-id`, the `thread` of the single-notification
  read, so the phone groups them by conversation. Friendship,
  recommendation, and pick notifications have no `thread-id`.
- **Headers:** `apns-push-type: alert`, `apns-priority: 10`, the device's
  bundle ID as `apns-topic`, and an `apns-expiration` 24 hours after the job
  was queued. The notification ID is also the `apns-collapse-id`, so a
  retried alert replaces the first rather than showing twice, and it becomes
  the delivered notification's request identifier on the phone.

On the phone, the app's Notification Service Extension
([issue #244](https://github.com/jubishop/screenr/issues/244)) reads the
notification with the app's session before iOS shows the alert, and shows it
as a Communication Notification from the actor: their photo as the avatar,
their name, and a body that leads with the action and ends with the excerpt.
[New recommendations](#new-recommendations) have no actor to show, so theirs
is an ordinary alert.

| Kind | Body |
| --- | --- |
| `comment` | "Commented on your post about Harbor Lights: Wait until season 2." |
| `reply` | "Replied to your comment about Harbor Lights: Did you see the end?" |
| Spoiler comment or reply | "Replied to your comment about Harbor Lights. Contains spoilers." |
| `friend_request` | "Sent you a friend request." |
| `friend_accepted` | "Became your friend." |
| `friend_activity` | "Finished and reviewed Harbor Lights." |
| `friend_activity`, a title comment or post | "Commented on Harbor Lights: A gorgeous score." |
| `mention` | "Mentioned you in a reply about Harbor Lights: Maya, you'd love this." |
| `recommendation` | "Your agent recommended 4 titles." |

A post without a title drops "about …". The alert keeps the payload's
generic "New activity on Screenr" when the payload has no notification ID,
the read answers `{ "visible": false }` or fails, or iOS's time for the
extension, about 30 seconds, runs out before the read finishes. A photo
that does not load in time leaves only the avatar out. The category, thread,
and notification ID stay, so taps and grouping work either way. See
[push content](../ios/README.md#push-content).

#### Badge-only updates

Every change to a member's unread count reaches their devices
([unread badge](ios-app.md#unread-badge-kept-in-sync--2026-10-13),
[issue #241](https://github.com/jubishop/screenr/issues/241),
[issue #277](https://github.com/jubishop/screenr/issues/277)). A new
notification's own push carries the new count, as an alert or, for a kind
the member turned off, as a badge-only update. Any other change queues a
badge-only update with `queueBadgePush(userId, client?)`, which queues one
for each of the member's devices. Call it with the transaction client that
makes the change, so the job commits with the change and the worker counts
after it. These actions queue one on every client, the web and the app
alike:

- `read-notification` queues an update only when the notification was
  unread, so selecting one read earlier sends nothing.
- `read-notifications` queues one only when it marks at least one
  notification read.
- `respond-friend-request`, and the `relationship` action's `accept`,
  `remove`, `block`, and `unblock` from the People page or a profile, change
  what two people see from each other: the request, acceptances, and
  comments, which keep their read state when access returns. The friendship
  also decides whether others still see the replies either one sent them on
  the other's entries. Each of these actions queues an update for every
  member whose count it changed, the two people or those reply recipients,
  and none for a count that stayed the same, as when accepting an unread
  request restores one earlier comment.
- `remove-comment` on a reply, and the owner's removal of a reported one,
  queue an update for each member whose count its notifications lowered:
  the entry's owner, the person it answered, and those it mentioned. A
  member whose notification a block, lost access, or their own report had
  already hidden gets none. Removing a discussion post or a standalone
  top-level comment keeps its replies and their notifications, so it sends
  an update only to those its [mentions](#mentions) notified, and removing a
  reply again sends nothing.
- `review` and `remove-review` queue an update for each member whose unread
  mention notification an edit or the withdrawal hides.
- `open-recommendations` queues one only when it marks a notification read
  and starts no other for titles the tab didn't show.
- `dismiss-recommendation`, and the member API's withdrawal of a
  recommendation, queue one when it was the last waiting one of an unread
  notification.
- `pick` with `remove` or `watched` queues one for whichever of the two
  friends had the pick's notification unread.
- `delete-account` erases the member's notifications to others and the
  replies on their entries with their notifications
  ([account deletion](data-and-access.md#account-deletion)). It queues an
  update for every other member whose count that lowers. Demo circle
  seeding erases the previous circle the same way.
- A friend `request` sends only its alert, and a failed action rolls back
  and queues nothing.

`trackRelationshipBadges(client, a, b)` finds those members for a
friendship or block change, `trackErasureBadges(client, ids)` for erased
accounts, and `trackBadges(client, members)` serves any other change that
hides or restores notifications. Call either inside the
transaction before the change: it counts the unread notifications of the
members who have a device, and the function it returns, called after the
change, counts again and queues an update for each count that changed. It
leaves out notifications the change creates, such as an acceptance, because
their own pushes carry the count.

The update's payload is only `{"aps": {"badge": 2}}`, sent with
`apns-push-type: alert`, which Apple specifies for badge updates, and
`apns-priority: 5`, which lets the phone defer it to save power. It has no
collapse ID, sends regardless of the per-kind settings, and is skipped for a
device that already has an update waiting for its first attempt. The count
is read when the update is sent. Queuing locks the waiting update until the
change commits, and the worker skips locked jobs and counts in a statement
after it claims them, so the count includes the change. An update another
transaction holds, as when the worker is claiming it, doesn't stand in: the
device gets a new one
([issue #583](https://github.com/jubishop/screenr/issues/583)).
