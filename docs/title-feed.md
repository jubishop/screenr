---
status: current
---

# Unified title feed

This document owns the confirmed product decisions for the unified movie
and TV title feed and its shared entries in the friends and profile feeds.
[Issue #5](https://github.com/jubishop/screenr/issues/5) tracks the original
implementation and acceptance criteria.
[Issue #32](https://github.com/jubishop/screenr/issues/32) tracks the nested
reply layout and preview refinement accepted on 2026-09-07.
Unanswered choices are listed separately below;
the implementation details below describe the current storage and interface.

## Accepted decisions

### One feed beneath each title — 2026-09-06

**Decision:** Show one feed beneath the title details. Mix discussion
comments with inline reviews, recommendations, and other agreed activity
items that people can reply to. The
[reply grouping clarification](product-brief.md#replies-to-comments--2026-09-04)
of 2026-09-07 refines the original flat reply layout: direct comments appear
beneath the feed item, and replies to individual comments are grouped one
additional level beneath those comments. Replies within that nested group
stay at the same depth, with the addressed person shown.

Show the viewer's own top-level items and those of their current accepted
friends, subject to blocking. People who are not the viewer's friends can
appear as replies under an eligible item, not as top-level items.

**Why:** The user wants to read the conversation about a title at a glance
instead of opening separate conversations around each person's activity.
This replaces the separate-conversation presentation in the product brief.
The decisions below define the existing action types and update behavior;
future entry types remain separate work.

**Updated — 2026-11-12:** A title page also shows a compact mentioned-in
card for each post, comment, reply, or review elsewhere that mentions the
title with `#`, under the
[mentions decision](product-brief.md#mentions--2026-11-12).
[Issue #667](https://github.com/jubishop/screenr/issues/667) built it; see
[mentioned-in cards](#mentioned-in-cards).

### The top-level author determines the audience — 2026-09-06

**Decision:** Each top-level item and its replies are accessible only to
that item's author and the author's current accepted friends, subject to
blocking. Only those people can reply. Each participant can see replies
from the author and the author's current friends, even if those people
are not the participant's own friends. Apply the existing unfriending,
friendship restoration, and blocking rules to that group.

A reply does not grant the reply author's other friends access to the
top-level item. Do not promote a reply into a top-level item or show it
outside its eligible parent merely because its author is the viewer's friend.

For example, Alice is the viewer's friend. Ben is Alice's friend but not
the viewer's friend. The viewer sees Alice's review and Ben's replies to
it, and can reply there. The viewer does not see Ben's own reviews or
top-level comments. The viewer's reply does not expose Alice's review to
the viewer's other friends.

**Why:** The user accepted this boundary to match the friends-only
top-level feed and preserve the existing content privacy rules. The
tradeoff is that each person sees a different selection of the title's
conversation.

The [privacy and known-people boundary](product-brief.md#privacy-and-the-known-people-circle--2026-09-07)
also governs discovery outside this feed. Seeing someone in a shared
friend's discussion does not grant access to that person's other activity.

### Separate items for later contributions — 2026-09-06

**Decision:** A later, distinct contribution creates its own top-level
item with its own replies. For example, Alice's Monday recommendation and
Friday review appear as two items in the same title feed. Replies stay
attached to the item they address. Ordinary discussion comments are also
independent top-level items unless explicitly written as replies.

This replaces the shared conversation for all of one person's activity
on a title. The later decisions below define review edits and the
separate Recommend and Want to watch items. Combinations involving future
activity types remain deferred.

**Why:** The user accepted keeping the context of each discussion clear.
The tradeoff is that one person can have several items in a title's feed.

**Updated — 2026-11-08:** One person's structured entries for a title
whose actions fall within 24 hours now show as one
[combined card](#combine-one-persons-close-together-title-actions--2026-11-08).
Contributions further apart still get their own items.

### Freeform comments are independent entries — 2026-09-06

**Decision:** A person can write a freeform top-level comment about a
movie or show. Each comment is its own feed entry, separate from
structured entries such as reviews, recommendations, Want to watch, or
Watched activity. Writing a freeform comment does not require creating
or changing any structured entry. A person can contribute multiple
independent comments about the same title.

These comments appear in the same unified feed and follow its top-level
author audience and one-level reply rules. They are distinct from replies
written beneath another entry.

**Why:** The user explicitly wants someone to be able to post a thought
about a show independently of their structured activity. The user noted
that this capability is not implemented yet. It is deferred from issue #5
under the delivery-scope decision below.

Implemented in [#8](https://github.com/jubishop/screenr/issues/8); see
[standalone title comments](#standalone-title-comments).

### Deleting standalone comments preserves replies — 2026-09-07

**Decision:** Authors can delete their own standalone top-level comments.
Erase the starting text and retain eligible replies under **Comment removed**.
Hide the entry from a reader when it has no remaining visible, nonremoved
replies. Apply this rule in the title, friends, and author-profile feeds.
Current access, blocking, and spoiler rules continue to apply.
Discussions that remain visible stay open for new replies. An entry with
no visible replies stays unavailable and cannot be revived by posting to it.

**Why:** The user accepted preserving other people's contributions while
following the existing comment-removal behavior.

**Tradeoff:** A discussion with visible replies remains available after its
starting text is deleted. Deleting the whole discussion was rejected.
The user also accepted keeping visible discussions open so participants can
continue talking; closing them to new replies was rejected.

### Open comment fields on demand — 2026-09-07

**Decision:** Keep text-entry fields hidden until the reader chooses
**Comment**, **Reply**, or **Start a conversation**. Use the same form layout
for a new title comment, a direct comment on a feed item, and a reply to an
individual comment. The form includes the text field, spoiler checkbox,
and the appropriate posting action.

**Why:** In [issue #56](https://github.com/jubishop/screenr/issues/56), the user
requested tighter content displays and a consistent writing experience.

**Updated — 2026-11-09:** A successful post clears its draft and closes its
form, as Cancel does, on the web and in the iPhone app. On the web, focus
returns to the action that opened the form; on iPhone, the keyboard goes away
with it. A failed post keeps the form open with its draft and error. A post
whose text the reader changed while it saved keeps the newer text, and its
form stays open. **Why:** As
[issue #640](https://github.com/jubishop/screenr/issues/640) found, a form left
open after every post undid the tighter layout that issue #56 asked for.

### Review edits update and move the existing item — 2026-09-06

**Decision:** Editing a review updates its existing feed item in place
and preserves its replies. Show an Edited label. Use the review's most
recent edit date to move that item up in the chronological feed. Do not
create a separate feed item for the edit.

**Why:** The user accepted updating the original item and explicitly
requires its newer edit date to move it up in the feed. This replaces
the proposed ordering by original posting date for edited reviews.
Existing replies may refer to an earlier version of the review.

Implemented in [#101](https://github.com/jubishop/screenr/issues/101); see
[reviews](#reviews).

### Order items by recent visible activity — 2026-09-06

**Decision:** Order top-level title-feed items by their most recent
activity visible to the reader, newest first. A new visible reply moves
its top-level item up in the feed. Review edits also move the existing
item up, as specified above. Activity hidden by access or blocking rules
does not affect that reader's ordering.

**Why:** The user accepted this behavior to keep active discussions easy
to find. It carries forward the earlier title-page ordering rule, applied
to the unified feed's top-level items. An older item with a new reply can
appear above a newly posted item.

### Preview three replies and expand inline — 2026-09-06

**Updated decision — 2026-09-07:** Initially show the latest three direct
comments that the reader is allowed to see beneath each top-level item.
If there are fewer, show all of them. Nested replies do not consume those
three places. Each direct comment has a View N replies control when it has
eligible nested replies; keep those replies collapsed until expanded.

Display the direct comments oldest to newest. Provide Show earlier comments
to expand the remaining eligible direct comments inline in the same feed.
Access and blocking rules apply before selecting the preview or calculating
each nested reply count. Spoiler rules still apply after expansion.

This replaces the previous preview of the latest three replies of any kind.

**Why:** The user accepted keeping the phone feed easy to scan while
allowing the full discussion to be read without leaving the title page.
The tradeoff is an extra tap to see earlier context. The user accepted
collapsed nested groups to keep the feed compact while preserving each
reply's parent context.

### Open title-related links in the unified feed — 2026-09-06

**Decision:** Permalinks to title-related content from the friends feed,
profiles, and notifications open the corresponding item inside that
title's unified feed. Scroll to the target item and expand the target
reply when necessary, including when it is outside the initial preview.
Opening a link does not reveal spoiler text; the reader must still
choose to reveal it. Access and blocking rules apply to the destination.

**Why:** The user accepted making the title page the common place to
read and join a title's discussion. This replaces opening a separate
conversation page as the normal destination for title-related content.

**Clarified — 2026-09-06:** This link behavior does not make the title
page the only place to read or reply. The shared interactive-feed decision
below requires reading and replying directly from friends and profile
feeds as well. A title-related permalink can still open its target on
the title page.

**Updated — 2026-09-07:** Feed entries show **Copy link to discussion**.
Activating this control copies the full item URL to the clipboard and keeps
the current page open. Opening the copied URL still follows the permalink
rules above. In [issue #19](https://github.com/jubishop/screenr/issues/19),
the user requested this change because the discussion is already available
inline and the link is useful for sharing it with other people.

**Updated — 2026-10-12:** The control is now a
[link icon button](interface-design.md#copy-link-as-an-icon-button--2026-10-12)
with the same accessible name and behavior.

**Updated — 2026-12-23:** The control moves into each entry's
[More actions menu](interface-design.md#three-actions-under-each-post--2026-12-23)
with the same name and behavior.

**Comment links — 2026-09-07:** Remove the upper-right arrow link from each
comment. Keep **Copy link to discussion** on the parent feed entry. In
[issue #41](https://github.com/jubishop/screenr/issues/41), the user said the
discussion-level copy control is sufficient. Existing reply URLs and
notification destinations still follow the permalink rules above.

### Withdrawing a recommendation preserves its discussion — 2026-09-06

**Decision:** If a person removes a recommendation that already has
replies, keep its feed item and discussion visible to the eligible
audience. Clearly label it as removed, for example, Alice removed her
recommendation. It no longer counts as an active recommendation, including
in Friends recommend. The existing audience, blocking, and spoiler rules
still apply to the retained item and replies.

**Why:** The user accepted preserving the conversation without suggesting
that the author still recommends the title. The removal visibility and
ordering decision below applies to the retained item.

### Recommending again reuses the same item — 2026-09-06

**Decision:** If a person recommends a title again after withdrawing the
recommendation, reactivate the same recommendation item. Preserve its
replies and move it up using the new recommendation date. Keep one
recommendation item per person per title. Repeated toggles do not create
duplicate recommendation discussions.

**Why:** The user accepted keeping the discussion together when a
recommendation is restored while making the renewed recommendation visible
as recent activity.

### Want to watch uses the same item lifecycle — 2026-09-06

**Decision:** Recommend and Want to watch each have their own item per
person per title. Removing either action preserves any discussion and
marks the action as removed. Adding the action again reuses its existing
item, keeps the replies, and moves the item up using the new activation
date. Recommend and Want to watch do not share a reply group.

**Why:** The user accepted applying the same behavior to both actions.
This keeps each action's discussion together while keeping distinct
structured actions separate.

### One progress entry per person and title — 2026-10-12

**Decision:** Watching, Caught up, Finished, and Stopped watching share one
progress entry per person per title, separate from the Want to watch and
Recommend entries. Each status change updates that entry in place, keeps its
replies and reactions, and moves it up using the change date, like a
[review edit](#review-edits-update-and-move-the-existing-item--2026-09-06).
The entry reads, for example, "Theo Park is watching" or "Theo Park finished
· Oct 12", using the optional last-finished date when one is set.

**Updated — 2026-11-08:** Every feed entry shows one date, its time, so a
Finished entry reads "Theo Park finished · 2h" without the last-finished
date. The date stays stored and editable in the person's status control.
See [combined title actions](#combine-one-persons-close-together-title-actions--2026-11-08);
[issue #543](https://github.com/jubishop/screenr/issues/543) made the
change on the web and iPhone.

When the person clears their status or moves back to Want to watch, the
progress entry follows the
[removal rule](#removing-an-action-does-not-move-it-up--2026-09-06): it is
hidden from readers without visible replies, otherwise marked as no longer
current, and the removal does not move it up. Choosing a progress status
again reuses the entry and its replies.

**Why:** The user chose one updating entry so a show's progress does not
create a new feed entry for every change, while each change still surfaces
in friends' feeds. Implementation is tracked in
[issue #100](https://github.com/jubishop/screenr/issues/100).

**Rejected alternatives:** A new entry for every status change, and feed
entries only for Finished.

### Exclusive Recommend and Want to watch — 2026-09-09

**Decision:** A person can have only one of Recommend and Want to watch
active for a title. Selecting either action automatically removes the other.
Enforce this in the interface and database. Selecting the active action
removes it without restoring the other action automatically.

Removing an action, either directly or by switching, retains its original
entry and discussion. Selecting it again restores that entry with its replies
and a new activation date. Each action keeps its own reply group and the
existing visibility rules for withdrawn entries.

**Why:** The user required exclusive choices and asked that switching or
removing and restoring an action not abandon its comments in
[issue #78](https://github.com/jubishop/screenr/issues/78).

**Migration behavior:** `008-exclusive-title-actions.sql` keeps the most
recently activated action when both are active. Exact timestamp ties keep
Recommend. This is the deterministic repair rule used by the implementation;
it does not infer a more precise history than the stored dates provide.
The migration preserves both entries, replies, reactions, and original dates.
Database constraints reject conflicting legacy flags and active feed items.
The synchronization trigger deactivates the old action before activating the
new one. Application writes save both flags in one transaction, and the
existing UI refresh updates both controls after the save.
Since [#131](https://github.com/jubishop/screenr/issues/131), action writes
withdraw the old action themselves and the trigger is gone; see
[migration and rollback compatibility](#migration-and-rollback-compatibility).

The preceding application release can still read the migrated data and remove
an active action. Its attempt to activate the other action while one is active
will fail the new constraint. If rolling back the application, remove the
active action before selecting the other. Keep the migration in place to
preserve the exclusivity rule and all discussions.

### Removing an action does not move it up — 2026-09-06

**Decision:** When Recommend or Want to watch is removed, hide its item
from a reader who has no visible replies beneath it. If replies remain
visible to that reader, retain the item and mark the action as removed.
The removal itself does not move the item up in the feed. A later visible
reply or reactivation still moves it up under the existing ordering rules.
Hiding an item is not deletion; reactivation reuses it and its replies.

**Why:** The user accepted removing empty activity from the feed while
preserving discussions. Visibility is evaluated for each reader so hidden
replies do not cause otherwise empty removed items to appear.

### Preserve existing discussions during migration — 2026-09-06

**Decision:** Keep each existing conversation's replies together under
an Earlier discussion item in the unified feed. Preserve its original
owner and audience. New activity uses the separate structured items
defined above. Do not guess whether an old reply belongs to Recommend or
Want to watch, duplicate it across those items, or promote it to an
independent comment owned by its reply author.

**Why:** The current data attaches replies to a shared person-and-title
conversation, without identifying the structured action they concern.
The user accepted preserving those discussions intact instead of
guessing how to redistribute their replies.

### Load incoming activity without moving the reader — 2026-09-06

**Decision:** While someone reads the title feed, hold other people's
incoming activity behind a New activity button before inserting items or
reordering them. Selecting the button updates the feed while preserving
the reading position and any reply draft. The reader's own actions and
replies appear immediately after successful saving.

Access changes and action-removed labels apply immediately. Waiting to
load new activity must not preserve revoked access or show a withdrawn
recommendation as active. Spoiler restrictions also continue to apply.

**Why:** The user accepted extending the existing manual new-reply
loading behavior to the unified feed, so incoming activity does not
disrupt reading or composition.

### Standalone comment creation is a follow-up — 2026-09-06

**Decision:** Keep creation of freeform top-level title comments out of
the change for issue #5. Track that capability in a separate follow-up
issue, [#8](https://github.com/jubishop/screenr/issues/8). The unified feed
must accommodate those future independent entries, but the current change
does not add their composer or creation behavior. Reviews, ratings, and
additional watch statuses are also later feature work; this issue defines
their agreed feed behavior without requiring their implementation.

**Why:** The user wants to keep the current pull request's scope small
and explicitly requested a follow-up issue for standalone comments.

Implemented in [#8](https://github.com/jubishop/screenr/issues/8).

### Read and reply in friends and profile feeds too — 2026-09-06

**Decision:** The friends feed and profile pages also show interactive
feed entries. People can view discussions and reply directly there, as
well as on title pages. These views use the same underlying entries and
reply groups; replies and changes are not separate copies for each view.

This is in scope for issue #5. It replaces the proposed restriction to
summary cards that require opening a title page to read and reply.
Standalone freeform comment creation remains deferred to #8.

**Why:** The user explicitly wants the stories in friends and profile
feeds to be viewable and commentable there, rather than having to leave
those feeds for the discussion.

### Feed filters and consistent interaction — 2026-09-06

**Decision:** Use the same entries and reply groups with these filters:

| View | Top-level entries |
| --- | --- |
| Friends feed | The viewer's own entries and current friends' entries across titles. |
| Title page | The viewer's own entries and current friends' entries for that title. |
| Profile page | Entries authored by the profile owner, subject to the viewer's access. |

Replies by the profile owner on other people's entries stay attached to
those original entries; they are not promoted into top-level profile
entries. The same activity ordering, direct-comment preview, inline
expansion, and New activity behavior apply in all three views. Reading,
replying, and viewing updates operate on the same stored discussion.

**Why:** The user confirmed profiles should show their owner's entries
and wants the same interactive discussions available wherever they appear.

**Updated — 2026-10-12:** Title pages show the same entries in a
[compact presentation](interface-design.md#compact-entries-on-title-pages--2026-10-12)
without the details that the title header already provides.

### Create top-level comments on titles; reply in every feed — 2026-09-06

**Decision:** In follow-up #8, new standalone top-level comments are
created on the relevant title page. These comments appear under the feed
filters above. People can add replies wherever an eligible entry is
visible, including the friends feed and profile pages. Those pages do not
get a standalone top-level comment composer as part of #8.

**Why:** The user explicitly requested replies in every feed and said
new top-level title comments make sense on the title page. Posting directly
to a friend's profile was mentioned only as a possible later feature.

### Page feed and profile histories — 2026-11-01

**Decision:** The Circle feed and profile screens stop sending all
history. Each sends a page of the newest entries, with **Show older** to
read further back, on the web and in the iPhone app. A link to an entry
outside the loaded page fetches that entry on its own, so permalinks and
notifications still open their target. This supersedes the small-circle,
unpaginated read model described under
[Shared feed implementation](#shared-feed-implementation).

**Why:** The user chose to page now, before the circle accumulates months
of activity, over keeping full histories and revisiting in 2027. A
repository review measured a
[synthetic one-year, 15-member circle](development-workflow.md#synthetic-circles): an
8.7 MB feed, about 2 s for an unchanged poll, and a page load past the web
server's memory limit
([issue #373](https://github.com/jubishop/screenr/issues/373)).

**Rejected:** keeping full histories, with only cheaper unchanged polls,
until production grows.

### Combine one person's close-together title actions — 2026-11-08

**Decision:** When one person's structured entries for a title land close
together, the feed shows them as one combined entry, such as "finished and
reviewed". The stored entries stay as they are: each status, review,
Recommend, and Want to watch entry keeps its own
[lifecycle](#one-progress-entry-per-person-and-title--2026-10-12), replies,
and reactions. The server's shared feed read groups them into one card, so
the web and iPhone app, paging, links, and counts all see the same cards.
An entry whose later activity moves it away from the others, such as a
review edited days later, shows on its own again.

Every structured action can combine: each watch status (watching, caught
up, finished, and stopped watching), reviews and ratings, Recommend, and
Want to watch. Only active entries combine; a withdrawn entry kept for its
replies shows on its own. Standalone title comments and posts stay
[independent entries](#freeform-comments-are-independent-entries--2026-09-06).

Entries are close together when their own action times, such as a status
change, a review save or edit, or a Recommend, fall within 24 hours. Reply
activity never counts, so every reader sees the same grouping. An entry
joins the card of the person's newest entry for the title when its action
time is within 24 hours before that newest one. A card holds at most one
status, one review, and one Recommend or Want to watch.

One entry holds each card's discussion. Entries combine only when at most
one of them has any stored replies or reactions; that entry's discussion
and reactions show on the card, and new replies and reactions go to it, so
the others stay empty and the card holds together. When none has any, the
review holds the discussion, then the status, then Recommend or Want to
watch. When two entries already have discussion, they show as separate
entries. Links to any entry in a card open the card.

The card's author line names its actions in a fixed order, status first,
then the review, then Recommend or Want to watch, joined like a sentence.
The card shows one date for the whole card, the newest action's time, and
no date inline for any one action. Every feed entry, combined or not,
follows this one-date rule, so the last-finished date no longer appears in
feeds; it stays stored and editable in the person's status control. The
date uses the shared
[activity time format](interface-design.md#relative-activity-times-and-release-years--2026-10-12),
relative today and only the date before today. Edited follows when the
card's review was edited:

- "Theo Park finished and reviewed · 2h"
- "Theo Park finished, reviewed, and recommends · 2h"
- "Theo Park is watching and recommends · 5m"
- "Theo Park rated and wants to watch · Nov 7 · Edited"

This builds the
[grouped-update rule](product-brief.md#friends-feed--2026-09-04) that was
deferred, and narrows
[separate items for later contributions](#separate-items-for-later-contributions--2026-09-06)
to contributions that are not close together.
[Issue #542](https://github.com/jubishop/screenr/issues/542) tracks the
server and web, and [issue #545](https://github.com/jubishop/screenr/issues/545)
the iPhone app.

**Why:** The user found the friends feed full of duplicate back-to-back
entries for one show, such as finishing it and then reviewing it right
away. The user accepted grouping at read time, which keeps each action's
one-entry lifecycle and needs no migration. The user accepted the 24-hour
window, which covers finishing at night and reviewing the next morning,
which in a small circle still lands back to back. On 2026-11-08, 7 of the
9 same-person, same-title pairs of current entries in production fell
within 24 hours, and 5 within the same minute. The user accepted letting
one entry hold the discussion, which keeps each reply under the action it
answered and keeps the card stable without merging threads. The user
chose one date per card, for single entries too, because an inline
finished date beside the card's time is clutter.

**Rejected:**

- Storing a combined entry that owns the replies and reactions, which
  conflicts with entries that keep their replies across changes and needs
  a migration.
- Combining entries only in the web and iPhone layouts, which leaves
  paging, links, and counts treating them separately.
- A one-hour window, a Pacific calendar day, and a one-week window.
- Merging every entry's replies and reactions into one thread, and
  combining only entries without discussion.
- Combining standalone title comments too, and combining only Finished,
  reviews, and Recommend.
- Listing actions in the order they happened, which reads oddly when the
  review came first, and naming only the discussion's entry with the other
  actions as tags.
- Keeping the last-finished date beside "finished", in combined cards or
  in single entries.

**Updated — 2026-11-09:** A
[top 10 entry](profile-top-ten.md#feed-entries-for-top-10-changes--2026-11-09)
is also a structured action that combines, such as "Theo Park recommends
and added it to their top 10 at #3".

## Existing rules that continue to apply

These rules come from the [product brief](product-brief.md). The feed
change does not grant a larger audience or introduce new moderation
powers:

- Enforce current friendship and blocking rules on server reads and writes,
  including direct links, reply targets, previews, and counts. Recheck access
  on an open page without waiting for the reader to load new activity.
- Apply the [spoiler rules](product-brief.md#spoiler-flags--2026-09-04)
  to each item and its reply group. Opening or expanding a discussion does
  not bypass a required spoiler reveal. Spoiler text stays out of previews.
- The top-level owner can remove replies in that discussion under the
  existing [author removal rule](product-brief.md#comment-removal-by-the-conversations-author--2026-09-04).
  Preserve replies to a removed comment and its placeholder. Access loss
  to a top-level item hides its whole group; it does not expose orphaned
  replies elsewhere in the feed.
- When blocking hides a parent comment, preserve eligible nested replies
  under the product brief's
  [unavailable-parent rule](product-brief.md#nested-replies-beneath-a-blocked-author--2026-09-07).
- Notifications retain their existing triggers and access restrictions.
  Where a notification already exists, its title-related target opens in
  the unified feed as specified above. This change does not require adding
  an unimplemented notification feature.

## Implementation boundaries

The product choices for #5 are resolved. Issue #5 owns its implementation
criteria. Routine implementation choices do not require another product
interview if they preserve these decisions:

- Preserve existing conversation links by resolving them to their migrated
  discussion on the title page when one exists. Where a conversation has
  no old discussion, resolve to its corresponding eligible action item or
  title feed. An unavailable target must not expose inaccessible content.
- Preserve old comment identities, authors, timestamps, spoiler and removal
  state, and addressed-person context. Keep them under the Earlier discussion
  item, using their stored reply groups for the clarified nested layout.
  Do not invent action history or create empty Earlier discussion items
  without old comments.
- Pagination, page sizes, stable ordering tie-breakers, and the update
  transport are implementation choices. Loading older items or expanding
  replies must preserve access filtering, the reading position, and drafts.
- Keep this change limited to existing Recommend and Want to watch actions,
  existing discussions, and the three interactive feed surfaces. New feature
  types remain separate work as noted above.

## Shared feed implementation

`src/server/feed.ts` reads each eligible action, progress entry, review,
standalone comment, or [post without a title](#discussion-posts-without-a-title)
and its replies in one PostgreSQL snapshot. The friends, title, and profile screens use this same
read path. Each statement reads the reader's access once, as the owners whose
entries they can read, each with the people who can read that owner's
entries, and everyone `screenr_hidden` hides from them, instead of calling
`screenr_can_read` and `screenr_blocked` for every entry, reply, and
reaction ([issue #373](https://github.com/jubishop/screenr/issues/373)).
`entryKinds` in the same file defines each kind of entry once: its table,
the column of a reply or reaction that names it, its item types and whether
each combines into cards, how removal erases it, and its fields. Feed reads,
replies, reactions, removal, notifications, and account deletion read those
facts from it, so a new kind adds one entry there beside its SQL migration
and its own feature's code
([issue #593](https://github.com/jubishop/screenr/issues/593)). Items sort by the latest eligible activity at millisecond precision,
then by item UUID for a stable tie. A removed or inaccessible direct comment
remains as parent context only while it has eligible nested replies. It does
not add activity or count as a live reply. Removed nested replies and empty
parent placeholders are omitted. A withdrawn action with only removed or
inaccessible replies is hidden; its stored item remains reusable.

An inaccessible parent returns no author ID, username, display name, text,
spoiler flag, or addressed-person label. Its ID and date preserve the group's
identity and chronological position. The browser shows **Comment unavailable**.
A removed accessible parent shows **Comment removed**. Each descendant and
addressed-person label still passes the current access checks. A placeholder
cannot be a reply target, and it never grants access to the feed item.

`src/components/feed.tsx` and `src/components/thread.tsx` supply the shared
interface. The iPhone app follows the same rules in its
[conversation components](../ios/README.md#conversations)
([issue #229](https://github.com/jubishop/screenr/issues/229)). The initial
preview contains the latest three eligible direct
comments. Nested replies do not consume preview places. Parent placeholders
supply context without counting as live comments. **Show earlier comments**
expands earlier groups inline. Each group's **View N replies** control expands
or collapses one indented level with a connecting border and reads **Hide N
replies** while the level is open. Direct comments and
nested replies each retain timestamp and comment-ID order; nested activity
does not move the direct parent within the discussion.

Selecting **Reply** opens and focuses a composer immediately below that
comment. **Replying to @name** identifies its destination. The entry's
**Comment** icon, on its action line, opens the **Add your reply** composer
beneath the discussion, which always posts directly to the feed item. Both
start closed. **Cancel**, or a successful post, closes the form and
returns focus to its opening button; a post whose draft the reader changed
while it saved leaves the form open with the newer text. Each destination keeps
its own local draft and spoiler flag. Cancel or switching targets retains that
destination's draft for later use on the same page. A target that becomes
unavailable loses its identity label and cannot accept a post; its unsent draft
remains available. A successful nested post expands its parent group.

Loading incoming replies retains the displayed preview, expanded groups, and
drafts so the reply being read stays in place. A fresh visit starts with the
three-comment preview and collapsed groups. The friends feed and profiles
read a page of their history at a time, as
[paged histories](#paged-histories) describes; a title page reads all of its
title's entries.

Open feeds use the existing three-second poll, focus refresh, and ten-second
refresh deadline. A failed refresh hides server content. Local drafts remain
in memory. Accepted item dates and reply IDs hold incoming activity until the
reader selects **New activity**. Current access, removal state, and spoiler
flags always come from the latest authorized snapshot. Own actions and replies
appear after saving. Updating the feed or expanding replies preserves the
visible reading anchor and the draft.

Item links use `/titles/<kind>/<tmdb-id>?item=<item-id>`. A targeted reply adds
`&reply=<comment-id>`. The server checks the title, item, and reply together;
the browser exposes earlier direct comments, expands the target's parent
group, and scrolls to an eligible target without revealing its spoilers. A
post without a title has no title page, so its links open the friends feed as
`/?item=<item-id>`, with the same reply parameter and checks. Old
`/conversations/<id>` links redirect to the preserved discussion,
an eligible action, the title feed, or a post on the friends feed. Inaccessible targets reveal no private
content. [Comment notifications](notifications.md#current-implementation),
added in [#92](https://github.com/jubishop/screenr/issues/92), open their exact
reply through these same title links.

### New activity

`src/feed-layout.ts` lays out the web's interactive feed from its latest
snapshot and the activity the reader has accepted: which entries and replies
show, in what order, and how many entries wait behind **New activity**. The
iPhone app's `FeedLayout` makes the same decisions
([issue #388](https://github.com/jubishop/screenr/issues/388)). Both run the
checked-in cases in `ios/ScreenrKit/SharedCases/feed-layout.json`, through
`tests/app/feed-layout.test.ts` and ScreenrKit's `SharedFeedLayoutTests`, so
a change to one that the other lacks fails a test
([shared cases](../ios/README.md#shared-cases)).

A [combined card](#combined-title-actions)'s activity is accepted under
each of its entries, so it stays the same card when another of its entries
comes to hold it.

On the web, an entry with nothing waiting keeps the object and
`visible_activity` the server sent, which equal the layout's own with every
reply accepted, so a large feed rebuilds only the entries whose activity
waits. Ties in visible activity break by entry ID in code-unit order, as the
server orders by UUID. On 2026-11-04, laying out a
[synthetic](development-workflow.md#synthetic-circles) 4,800-entry feed with
every activity accepted took 0.8 ms in Node 26 on an Apple M5 Pro, down from
4.9 ms when every entry rebuilt its replies and visible activity
([issue #376](https://github.com/jubishop/screenr/issues/376) measured that
work as most of `FeedView`'s render).

### Paged histories

The friends feed and profiles send their history a page at a time, on the
web and in the iPhone app
([decision](#page-feed-and-profile-histories--2026-11-01),
[issue #373](https://github.com/jubishop/screenr/issues/373)):

- **Windows:** a paged read names its window in the screen path, which the
  web keeps out of its address. `before=now` asks for the newest 50 entries,
  `since=<time>` for every entry placed at or after that time, and
  `before=<time>` for the 50 entries placed before that time with every
  newer one. Entries tied with a page's last entry come too.
  The response adds `since`, where the window it sent starts, and `older`,
  whether older entries remain. A read without a window, or with a time
  that does not parse, reads the newest page, so no read sends the whole
  history.
- **Polls keep the window:** each later read sends the `since` that the
  last response named, so new activity joins the list without pushing the
  oldest entry out. Windows and pages place each entry by its latest
  visible activity counting removed replies too, so removing a reply never
  moves an entry out of a window that holds it; the feed still orders
  entries by visible activity. An entry leaves only when it can no longer be
  seen, or when an access change hides the replies that placed it, until
  **Show older** reaches it again. A history without entries reads the
  newest page again.
- **Show older** sits beneath the entries while older ones remain and reads
  the window extended by the next page. The entries it adds show at once,
  without **New activity**: they are no newer than the old window's start,
  and every newer entry was already in that window. Other people's new
  activity still waits for **New activity**. On the web, Show older keeps
  keyboard focus while older entries remain; when it leaves with the last
  of them, focus moves to the first entry it added.
- **Links:** a link to an entry, `/?item=<id>` for a post without a title,
  sends that entry after the page's own entries even when it is older, so
  permalinks and notifications open their target. The window stays the
  page's own.
- **The read:** one statement places every readable entry by its latest
  visible activity, reading only entry times and reply authors, and then
  builds discussions, reactions, and the reader's own state for just the
  entries it sends. It places a
  [combined card](#combined-title-actions) once, through its holder.
- **iPhone builds before paging:** builds 1 and 2 read without a window
  and expected the whole history. On 2026-11-05 the server's minimum build
  became 3, the first that pages, so they get the required-update screen
  ([issue #502](https://github.com/jubishop/screenr/issues/502)).
  Production now requires a later build; the
  [minimum build](data-and-access.md#changes-that-app-builds-depend-on)
  gives the current one.
- **Unchanged polls** answer 304 from a change mark without building the
  screen, as the
  [refresh behavior](data-and-access.md#write-lock-and-refresh-behavior)
  describes.

At the one-year synthetic size, 15 members with 4,800 entries and 12,800
comments, which `npm run synthetic-circles`
[now builds](development-workflow.md#synthetic-circles), a page of the
friends feed is about 107 KB and builds in about 60 ms, where the whole
history was 8.1 MB and took 1.3 to 2 s. An unchanged poll takes about 1 ms,
where it took as long as a full read. One load of the friends feed peaked the
web process at 161 MB, against about 400 MB for the whole history and the
service's 384 MB limit.

Placing entries reads their replies through `comment_entry`, an index on the
entry each reply belongs to, and checks a card's discussion through each
entry's own index, so the read grows with the reader's circle rather than
every member's history
([issue #581](https://github.com/jubishop/screenr/issues/581)). It used to
scan every comment: on 2026-12-13, with ten synthetic one-year circles,
127,500 comments in all, and production's `work_mem` on an Apple-silicon Mac,
a friends-feed page took a median of 85 ms, spilling an 8 MB sort to disk,
and a profile page 28 ms. With the indexes they took 36 and 15 ms, close to
the 32 and 12 ms of a database holding one circle.

### Combined title actions

[Issue #542](https://github.com/jubishop/screenr/issues/542) shows one
person's close-together structured entries for a title as one card, under
the [decision](#combine-one-persons-close-together-title-actions--2026-11-08);
[issue #545](https://github.com/jubishop/screenr/issues/545) shows the cards
in the iPhone app. The stored entries are unchanged, so nothing migrates.

- **Grouping:** `src/server/feed.ts` groups the entries a reader can see
  before paging. A person's active progress entry, review, Recommend or Want
  to watch, and [top 10 entry](profile-top-ten.md#storage-and-actions) for a
  title can combine; standalone comments, posts, Earlier discussion items,
  and withdrawn entries never do. Newest first, each entry joins the first
  card whose newest entry's action time (`activity_at`) is at most 24 hours
  later, when at most one entry in the card would have a stored reply or
  reaction, removed or not. Otherwise it starts its own card, so a person's
  newest entry anchors a card, and entries that card leaves out can still
  combine with each other. The entry with discussion holds the card; without
  one, the review does, then the status, then Recommend or Want to watch,
  then top 10. Replies never change an action time, so every reader sees the
  same cards.
- **Response:** the holding entry stands for the card. Its `combined` field
  lists the card's other entries in the author line's order, each with its
  type, status, rating, text, spoiler flag, Edited flag, top 10 rank, and
  whether the title entered the top 10 within the card's actions; other
  entries send an empty list. The card's `activity_at` is its newest action,
  its `spoiler` flag also covers a spoiler-flagged review in it, its
  `recommended` and `want_to_watch` flags cover its other entries too, and
  those entries are left out of the list. Installed iPhone builds that
  ignore `combined` show the holding entry alone, ordered and covered like
  the card
  ([additive payloads](data-and-access.md#changes-that-app-builds-depend-on)).
  Shipped builds that predate `top_ten` decode it as `unknown` and show it
  as "shared an update", so no minimum-build raise is needed.
  ScreenrKit decodes `combined` and the top 10 fields as optional, like every
  new field, so later builds still read an older server.
- **Title page header:** the web and the iPhone app read the viewer's own
  Recommend from those flags and their review from `combined` when another
  entry holds the card. iPhone builds from before this change find no review
  inside such a card, so their header offered **Rate or review** with an
  empty form for it. Production therefore began requiring build 5, the
  first that reads cards, on 2026-11-09, and now requires a later one; the
  [minimum build](data-and-access.md#changes-that-app-builds-depend-on)
  gives the current one.
- **Paging:** a paged read places a card once, through its holder, by its
  newest action or the holder's replies, so it counts as one entry.
- **Links and writes:** `?item=` for any entry in a card opens the card on
  the title page and the friends feed, and so do old conversation links. A
  reply or reaction to any entry in a card goes to its holder, so the card
  keeps one discussion, while a lookup of an entry outside the card never
  reaches it. The title page friend line names a friend's action inside a
  card by the card, and the push extension's
  [notification read](data-and-access.md#single-notification-read) omits the
  excerpt of a reply in a card that a spoiler-flagged review covers.
- **Web:** `src/components/feed.tsx` names a card's actions in one author
  line, such as "finished, reviewed, and recommends" or "recommends and
  added it to their top 10 at #3", with no finished date, followed by the
  card's one time and Edited when its review was edited. The body shows the
  review's stars and text, whichever entry holds the card.
- **iPhone:** ScreenrKit's `EntryPresentation.swift` builds the same author
  line and takes the stars, text, and Edited from the card's review, and the
  app's `EntryView` shows them in the friends, title, and profile feeds. An
  entry without `combined`, from a server without cards, shows alone.
- **New activity:** `src/feed-layout.ts` and the iPhone `FeedLayout` accept a
  card's activity under each of its entries. When another entry comes to hold
  a card, such as a review joining an untouched Finished entry, the card keeps
  the place the reader accepted and waits behind **New activity** like a
  moved entry ([shared cases](../ios/README.md#shared-cases)). The web keeps
  the card in the same slot, so its reply drafts and other state stay.
- **Cost:** one sorted pass of window functions groups the entries, without
  joins, and checks discussion only for entries with another within 24 hours.
  On 2026-11-08, at the one-year synthetic size in
  [paged histories](#paged-histories), with production's `work_mem` on an
  Apple-silicon Mac, a friends-feed page took a median of 33 ms with
  grouping against 22 ms without it, and a title page's entries 5 ms against
  3 ms.

### Standalone title comments

Issue #8 adds standalone comments on movie and TV title pages. Issue #56
places the form behind **Start a conversation**, which
[stands alone above the feed](interface-design.md#start-a-conversation-from-the-section-heading--2026-10-12).
The form uses the same three-line text field, spoiler checkbox, **Cancel**,
and posting controls as replies.
Opening focuses the text field. Cancelling closes the form and preserves
its draft and spoiler flag for reopening on the same page. A successful post
clears the submitted draft and closes the form, unless the reader typed more
while it saved; that later typing remains, with the form open. Each saved
comment has its own item ID and reply group. It uses the same shared feed,
access checks, ordering, preview, expansion, and removal controls as other
entries. Friends and profile pages show eligible comments and inline replies;
they have no title comment composer. The friends feed's Start a conversation
creates a [post without a title](#discussion-posts-without-a-title) instead.
A profile includes only its owner's entries, not their replies on someone
else's entries.

Comments accept 1–2,000 characters after trimming outer whitespace. The
optional spoiler flag hides the comment and its discussion until the reader
reveals them. Reply-level spoiler flags still apply after that reveal. Failed
posting and refreshes preserve the local draft; text entered while a post is
saving remains available for the next comment. Creation does not change
Recommend or Want to watch. Editing standalone comments, reviews, and ratings
remain outside this feature. TV comments can carry a
[season or episode label](#season-and-episode-labels).

### Emoji reactions

Issue [#18](https://github.com/jubishop/screenr/issues/18) adds Like, Love,
Care, Haha, Wow, Sad, and Angry to existing feed entries and replies.
The same controls and counts appear in title, friends, and profile feeds.
Native emoji represent the seven named reactions.

The implementation uses one reaction per person per entry or reply. Choosing
another reaction replaces it; choosing the selected reaction removes it.
Counts and React follow an entry's watch status, or a reply's other actions,
on one line, and an entry's Comment follows them
([three actions](interface-design.md#three-actions-under-each-post--2026-12-23)).
The React button opens a labeled picker beneath that line that supports
touch and keyboard input. Count buttons show the reader's selected reaction
and also permit changing or removing it. A failed save shows an error and
allows retry.

Reaction reads and writes use the existing conversation audience. Counts
exclude people who are no longer friends with the entry owner and people
blocked by the reader. Reactions to a reply also require access between
the reacting person and the reply author. Restoring access restores stored
reactions. Removed standalone comments and replies show no reactions and
reject new ones. Unavailable parent placeholders also hide reactions and
reject reaction writes. Live replies in a removed or unavailable parent's
discussion still support reactions. Spoiler reactions stay behind the
corresponding reveal control.

These implementation defaults preserve the existing feed and notification
rules: reactions update through the current refresh path, do not change item
ordering, and do not send alerts. Reactions alone do not keep a withdrawn
action visible; reactivation restores its stored reactions.

### Watch progress entries

[Issue #100](https://github.com/jubishop/screenr/issues/100) adds watch
statuses. Each member has at most one current status per title. Want to watch
stays a `feed_item` action. Watching, Caught up, Finished, and Stopped
watching share one `watch_progress` row per person and title, which is that
person's progress entry in the shared read path. The row holds the status and
the optional last-finished date. Caught up needs a TV title; the database
checks the `tv:` title ID prefix.

`updateWatchStatus` in `src/server/title-actions.ts` saves each choice in one
transaction:

- Want to watch uses the existing action write. It records the usage save,
  withdraws Recommend, and withdraws the progress entry.
- A progress status withdraws Want to watch, which keeps its entry, replies,
  and date, and leaves Recommend unchanged. A new status, or a status chosen
  again after clearing, updates the progress entry in place with a new
  activity date. Choosing the current status changes nothing. Watching,
  Caught up, and Finished also mark the member's earlier usage saves of the
  title as [followed through](usage-telemetry.md#save-follow-through).
- Finished sets the last-finished date to the browser's local date, or the
  Pacific date when none is sent. Other progress statuses keep the date, as
  in a rewatch.
- Clearing withdraws Want to watch and the progress entry. A withdrawn entry
  keeps its activity date, replies, and reactions, follows the removal rule,
  and is reused by the next progress status. Withdrawing it erases its
  last-finished date, which exists only alongside a progress status, so a
  progress status chosen next starts with none until Finished sets one.
  This superseded the withdrawn entry keeping its date on 2026-12-11
  ([issue #789](https://github.com/jubishop/screenr/issues/789)): the owner
  found the date lingering in the status menu after Clear status and expects
  clearing to remove everything about the status.
- [Not interested](data-and-access.md#not-interested) withdraws Want to
  watch, the progress entry, and Recommend with its top 10 place, as
  clearing and turning Recommend off do, and stores the private status. It
  creates no entry or notification, marks no usage save as followed through,
  and returns no entry ID. Choosing it again changes nothing.
- Any other status, clearing, and turning Recommend or Want to watch on, the
  top 10 included, end Not interested.

`setFinishedDate` changes or clears the date without moving the entry, and
refuses when the member has no progress status. Dates are calendar dates from
1900 through today in the earliest time zone. The
`activity` action's Want to watch, which one-tap buttons such as Friends
recommend's send, also replaces a progress status; turning it off leaves a
progress status alone.

Entries read "is watching", "is caught up", "finished", or "stopped
watching", followed only by the entry's own time. The last-finished date
stays in the feed response but no feed entry shows it; it appears only in the
person's status control. A cleared entry kept for its replies reads
"removed their watch status". Replies and reactions use their
`watch_progress_id` columns, and comment notifications link to the entry.
A new or changed status, Want to watch included, notifies the friends who
turned on
[activity notifications](notifications.md#friend-activity-notifications--2026-11-09)
for the member; choosing the current status, clearing, and Not interested
notify no one. Each entry's `viewer_status` is the reader's own status for its
title, Not interested included, and `viewer_finished_on` the last-finished
date of the reader's own progress status for it, which the entry's status menu
starts from.

### Reviews

[Issue #101](https://github.com/jubishop/screenr/issues/101) adds star ratings
and written reviews. Each member has at most one `review` row per title, which
is that person's review entry in the shared read path. It holds an optional
whole-star rating from 1 to 5, optional text of 1–2,000 characters after
trimming outer whitespace, and a spoiler flag. A current review needs a
rating, text, or both; the database checks this.

The title header's **Rate or review** tile, which reads **Edit review** once a
review exists, opens a form beneath the header's actions. The form has five
star radio buttons with **Clear rating**, an optional text field, **Contains
spoilers**, **Cancel**, and **Save review**. Opening focuses the chosen star
or the first one. The form starts from the saved review, and
Cancel discards changes. Save stays unavailable without a rating or text, and
a failed save keeps the form and its draft with the error. While a save is
pending, the text is read-only and the stars, Clear rating, and Contains
spoilers keep focus but ignore changes, so the saved review is the one the
form showed ([issue #362](https://github.com/jubishop/screenr/issues/362)).

`saveReview` in `src/server/reviews.ts` creates the entry or updates it in
place. Changing the rating, text, or spoiler flag moves the entry up with a
new activity date and marks it **Edited**; saving the same review changes
nothing. Replies and reactions stay with the entry through edits.

**Remove review** asks for the
[in-page confirmation](interface-design.md#confirm-other-destructive-actions--2026-10-12)
"Remove your review? Its rating and text will be erased." `removeReview`
erases both and withdraws the entry under the
[removal rule](#removing-an-action-does-not-move-it-up--2026-09-06): it is
hidden from readers without visible replies, otherwise kept as "removed their
review", and the removal does not move it up. Like a deleted standalone
comment, a removed review shows no reactions and accepts none, while its
replies stay open under the original spoiler flag. Reviewing again reuses the
entry with its replies and stored reactions, marked Edited.

Entries read "reviewed" with text or "rated" with only stars, followed by the
stars and the text, in the full friends and profile entries and the compact
title page entries. The spoiler flag hides the text, reactions, and discussion
behind the spoiler control, but not the stars. A new review notifies the
friends who turned on
[activity notifications](notifications.md#friend-activity-notifications--2026-11-09)
for its author. A review or edit notifies each friend it newly
[mentions](#mentions); other edits notify no one. Comments on a review notify
its author like comments on other entries and open the review. Replies and
reactions use their
`review_id` columns. Each entry's `viewer_review` holds the reader's own
current rating, text, and spoiler flag for its title, or null, so a full
entry's Rate or review opens the same form, starting from the saved review
([More actions menu](interface-design.md#three-actions-under-each-post--2026-12-23)).

### Discussion posts without a title

[Issue #103](https://github.com/jubishop/screenr/issues/103) adds discussion
posts with no movie or show, following the
[accepted decision](product-brief.md#discussions-without-an-attached-title--2026-09-04).
`src/components/start-conversation.tsx` puts Start a conversation on the Your
circle heading row and alone above the title page's feed. Both open
the same composer: the text field, spoiler checkbox, **Cancel**, which keeps
the draft, and the posting action. On the friends feed the field is labeled
**Your post** and the button **Post**.

`createDiscussionPost` in `src/server/comments.ts` saves a `discussion_post`
row with 1–2,000 characters and the spoiler flag. It has no title and no
person/title conversation. The shared read path returns it as item type
`post` with empty title fields, so the friends feed and the author's profile
show it and title pages never do. It uses the same audience, blocking,
ordering, preview, replies, nested replies, reactions, host removal, and
spoiler rules as other entries. Deleting it erases the text, shows
**Post removed**, and keeps eligible replies; with no visible live reply it
disappears, like a deleted standalone comment.

A post entry shows the author line ("Theo Park posted") and its text, without
a poster, title, or title actions. Its copy link copies
`/?item=<item-id>`. That link, and comment notifications and emails about the
post, open the friends feed: the screen checks the item and reply against the
reader's feed, scrolls to an eligible target, expands a targeted reply's
group, and otherwise shows "This activity is unavailable." Replies use
`comment.discussion_post_id` without a `conversation_id`, and reactions use
`reaction.discussion_post_id`. The usage report counts post conversations
like other entries.

### Season and episode labels

Issue #103 also lets TV discussion posts name a season or episode, following
the [accepted decision](product-brief.md#season-and-episode-discussion-labels--2026-09-04).
On a TV title page the composer adds optional **Season** and **Episode**
pickers. Opening the composer loads TMDB's season list through the `seasons`
action, and choosing a season loads its episodes through `episodes`; see
[season and episode lists](title-catalog.md#season-and-episode-lists). The
Episode picker appears once a season is chosen, lists "Episode 4 · Name", and
offers **Whole season** for a season label. Cancel keeps the choices with the
draft, and posting clears them. When the season list cannot load, the composer
says so and the comment posts without a label. When an episode list cannot
load, the comment can still name the season. A list that failed loads again
when the composer reopens, and an episode list also when its season is
chosen again
([issue #362](https://github.com/jubishop/screenr/issues/362)).

`createTitleComment` accepts an optional season and episode, each a whole
number from 1 to 100,000. An episode needs its season, and labels need a TV
title. Columns `title_comment.season_number` and `episode_number` store them
with the same checks. The server does not ask TMDB again when saving. Entries
in all three feeds show the label as a small tag, "Season 2" or "Season 2,
Episode 4", above the text and outside the spoiler cover. Deleting the comment
keeps the label for its remaining discussion. Replies, reviews, statuses, and
posts without a title have no label.

### Mentions

[Issue #666](https://github.com/jubishop/screenr/issues/666) adds `@`
mentions of friends to title comments, replies, posts without a title, and
reviews, on the web and in the iPhone app, following the
[accepted decision](product-brief.md#mentions--2026-11-12), and
[issue #667](https://github.com/jubishop/screenr/issues/667) adds `#`
mentions of titles to the same composers, with
[mentioned-in cards](#mentioned-in-cards) on the mentioned title's page.
`src/server/mentions.ts` holds the suggestions and saving,
`src/server/mention-text.ts` the reads, `src/mention-drafts.ts` the web
composer's rules, and `src/components/mentions.tsx` its field and the
rendered text.

- **Suggestions:** the `mention-suggestions` read takes `q`, the text after
  the `@`, and `conversation`, the entry a reply goes to; the writer's own
  title comment, post, or review sends none. It answers
  `{"suggestions": [person, …]}`: the reader's friends who can read the
  conversation, which is every friend on their own content and, in a
  friend's conversation, only the friends that friend can also read. A block
  on either side leaves a person out. A friend matches when `q` starts any
  word of their display name or their username, ignoring case. The list is
  sorted by display name and holds at most eight. An entry the reader can't
  read answers 404, and a `q` over 60 characters matches no one.
- **Title suggestions:** the `title-mention-suggestions` read takes `q`, the
  text after the `#`, and answers `{"suggestions": [title, …]}`, each with
  `id`, `kind`, `name`, `poster_path`, and `release_date`: the titles the
  reader interacts with now, most recent first, at most eight, whose name
  has a word that `q` starts, ignoring case. A title counts while the reader
  has a watch status for it, Not interested included, a rating or review, a
  Recommend, or a top 10 place, or a title comment or reply about it that
  isn't removed; its time is the latest of them. A mention doesn't count,
  and the read never searches the catalog. A top 10 place from a list older
  than
  [top 10 entries](profile-top-ten.md#feed-entries-for-top-10-changes--2026-11-09)
  has no time, and its Recommend gives one. Not interested stays private:
  only the reader sees their suggestions, and a mention shows no status.
- **Composer:** typing `@` or `#` at the start of a word opens the list of
  friends or titles beneath the field; the query, after the later of the two
  that the caret follows, ends at a new line, a leading space, or 60
  characters, so "my #1 show" stays plain text unless a title is picked.
  The list asks the server once typing pauses for 150 ms and narrows an
  answer of fewer than eight as typing goes on without asking again.
  Rows show the photo, display name, and `@username`, or a title's name with
  its kind and year. Picking one replaces the symbol and query with the
  friend's display name or the title's name, without the symbol, and a
  space. A picked name edits as one unit: deleting into it removes the whole
  name, and typing or pasting inside it turns it back into plain text. On
  the web the field is a combobox: Up and Down move through the list, Enter
  or Tab picks, Escape closes it until the caret leaves that `@` or `#`, and
  a visually hidden status announces the count. The iPhone app's
  `MentionField` lists the friends or titles beneath its text field, and
  ScreenrKit's `MentionDraft` and `MentionPicker` hold the same rules. Text
  typed to look like a name never becomes a mention.
- **Writes:** `title-comment`, `discussion-post`, `comment`, and `review`
  accept an optional `mentions` list of
  `{"type": "member", "start", "length", "userId"}` and
  `{"type": "title", "start", "length", "titleId"}`, placed in `body` by
  UTF-16 code units, at most 50 and without overlaps, else 400 "Invalid
  mentions.". A mention of anyone the writer can't mention there, such as
  after a friendship ended while the composer was open, stays plain text, as
  does a title the writer doesn't interact with now. The saved text holds
  each kept friend's current display name, or the title's name, in place of
  what the composer sent, and trimming moves the places with it. The
  iPhone app sends `mentions` only when there are some.
- **Storage:** migration `049-mentions.sql` adds `mention`, one row per
  mention with its reply or entry, the friend's `member_id`, and the place
  of their name in the stored text. Migration `053-title-mentions.sql` adds
  `title_id`, so a row names a friend or a title, and `mentioned_at`, when
  the item first mentioned its target. Triggers delete an item's rows
  whenever its text changes, as on removal, a review's edit or withdrawal,
  or erasure, and a save then stores the new ones; a review edit or an
  erasure keeps each title it still mentions at its first time
  (`titleMentionTimes`). A review edit that changes only its mentions
  doesn't mark it edited or move it up. A mentioned title keeps its
  [catalog rows](title-catalog.md#catalog-retention).
- **Reads:** comments, entries, combined entries, and `viewer_review` carry
  `mentions`, each `{"type": "member", "start", "length", "userId",
  "username"}` or `{"type": "title", "start", "length", "titleId"}`, placed
  in the `body` the read returns. Each read puts the friend's current
  display name, or the title's current name, in place of the stored one, so
  a renamed friend shows their new name. A mention of someone the reader has
  blocked, or who blocked them, keeps the name as saved, as plain text, and
  is left out of `mentions`. Deleting an account takes the member's name out
  of every text that mentions them, with a space it would leave doubled, so
  it shows no name and no link, and keeps the text's other mentions; a text
  left empty keeps a single space, or none for a review with a rating
  ([account deletion](data-and-access.md#account-deletion)).
- **Rendering:** the web shows each mention as a link to the friend's
  profile or the title's page, and the app as an emphasized link that opens
  the profile or title page on the current tab. Reports keep the text with
  the names its reporter saw, titles' included, and lose a deleted member's
  name as the text does
  ([content reports](data-and-access.md#content-reports)).
- **Notifications:** a mention notifies the friend with the `mention` kind;
  see [mention notifications](notifications.md#mentions).
- **Older builds:** builds and the previous web release that ignore
  `mentions` show the stored text, which holds each name as of its save.
  Builds with friend mentions decode a title's as an unknown type and show
  its name as plain text. An iPhone build without mentions that edits a
  review sends none, and one with only friend mentions sends no title's, so
  the edit drops those mentions, their notifications, and their cards, and
  keeps the names as plain text.
- **Rollback:** the release before title mentions joined only friends' rows,
  so it showed a title's name as plain text, and a save it made dropped the
  item's title mentions. Its account erasure would have stored a title's row
  again with neither target, so migration 053 added the
  `mention_skip_untargeted` trigger, which skipped such a row. Once every
  retained release included 35b4f1d, the commit that added migration 053,
  migration `056-drop-untargeted-mention-skip.sql` dropped the trigger and
  its `screenr_skip_untargeted_mention()` function
  ([issue #780](https://github.com/jubishop/screenr/issues/780)). It changes
  no rows and keeps the `mention_screen_change` and `*_clear_mentions`
  triggers; the `mention_target` check now refuses a row with no target.
  `tests/app/legacy-trigger-migration.test.ts` covers the migration.

`tests/app/mentions.test.ts` covers the suggestions, saving, reads, blocks,
notifications, and the composer's rules, `tests/browser/mentions.spec.ts`
the web composer and links, and ScreenrKit's `MentionTests` the app's.
`tests/app/title-mentions.test.ts` and `tests/browser/title-mentions.spec.ts`
cover the same for titles, with the cards.

### Mentioned-in cards

A title page shows a compact card for each title comment, post, review, or
reply elsewhere that mentions the title with `#`
([issue #667](https://github.com/jubishop/screenr/issues/667)), such as
"Maya mentioned Severance in a post", "in a comment on Harbor Lights", "in a
reply about Harbor Lights", "in a reply to a post", or "in a review of
Harbor Lights", with a short excerpt. `src/server/mention-cards.ts` reads
them, and `src/components/mention-card.tsx` shows them on the web.

- **Payload:** the title screen sends the cards newest first in
  `mentionedIn`, apart from `conversations`, since iPhone builds before card
  support show any unknown entry type in `conversations` as an entry with
  React and Comment controls a card lacks; those builds ignore the new field.
  Each card has `id`, the item's entry or reply ID; `itemType`, `comment`,
  `post`, `review`, or `reply`; `entryId`, the entry the item is or is in;
  `titleId` and `titleName`, the title the item is about, or null for a post
  or a reply in one; the writer's `authorId`, `username`, `displayName`, and
  `photo`; `excerpt`; `spoiler`; and `mentionedAt`.
- **Who sees one:** one card per item and mentioned title. A title comment,
  post, or review shows while it is live and its owner is the reader or
  their friend. A reply shows while it is live, the reader can read its
  entry, and its writer is the reader or their friend who takes part in the
  entry's discussion, since title pages show only the reader's and their
  friends' writing. Blocks, unfriending, and suspensions apply as they do to
  feeds. An item the reader reported, or a reply on an entry they reported,
  has no card for them. An item about the title itself has no card, since
  its page already shows it.
- **Excerpt:** the item's text with mentions shown as names, as the reader
  sees them, cut to 160 characters at a word, as push excerpts are cut. A
  spoiler flag on the item, its entry, or a review in the card its entry
  holds covers the excerpt until the reader reveals it.
- **Place and time:** a card shows among the page's entries by
  `mentionedAt`, when the item first mentioned the title: a new item's
  writing, or the edit of a review that added the mention. A card shows
  after an entry of the same time. Other people's new cards wait behind
  **New activity** with the page's entries, and the reader's own show at
  once. `placeCards` in `src/feed-layout.ts` and the app's
  `MentionCardLayout` both run the card cases in
  `ios/ScreenrKit/SharedCases/feed-layout.json`.
- **Link:** where the item mentioned the title links to the item where it
  lives: its entry on its title page, or on the friends feed for a post
  without a title, at the reply for a reply. A card has no replies or
  reactions of its own.
- **Lifecycle:** removing or deleting the item, withdrawing a review, or
  editing the mention out of a review drops the item's mention rows and its
  card.

### Migration and rollback compatibility

The nested layout uses the existing `comment.root_id` and `addressed_id`
relationships. Direct comments have no root; replying to a nested reply reuses
its direct root and records the addressed author. The server rejects targets
from another item and inaccessible or removed targets. No schema change or
relationship backfill is needed for the nested layout. Existing comment IDs,
content, dates, authors, and stored grouping remain intact.

Migration `004-feed-items.sql` adds `feed_item` and `comment.feed_item_id`.
Existing comments remain on an **Earlier discussion** item with the original
conversation ID. The migration preserves every existing comment field and
creates no empty earlier discussion. Active Recommend and Want to watch flags
create separate items with the old shared activity date. That date is the only
available historical timestamp; the migration does not infer separate past
action dates.

The original `conversation` rows remain as the title-state and old-link record.
New action writes updated them in the same transaction. Until migration
`017-retire-legacy-triggers.sql`, database triggers also synchronized action
changes made by the previous app version. Old-version comments, which have no
action identity, attached to an earlier discussion; new-version comments
supply their item ID. A composite foreign key prevents a
reply from crossing between person/title conversations. This additive design
keeps the preceding release usable during activation or rollback, as required
by the [deployment procedure](deployment.md#build-and-activate-a-release).

Migration `005-title-comments.sql` adds `title_comment` without changing the
unique action keys or existing item IDs. The shared read path combines both
entry types before applying access checks. A reply references exactly one
action/legacy item or standalone comment; a composite foreign key keeps it
inside the correct person/title conversation. The title-state compatibility
record is created with inactive flags only when absent. Existing state and
activity dates are left intact.

The preceding unified-feed release can still read and write its existing
action discussions after this migration. It does not display standalone
entries or their replies. Those records remain stored and become visible
again with this release. Take
the normal pre-upgrade backup; no separate backfill or manual migration step
is needed.

Migration `006-reactions.sql` adds reaction storage with foreign keys to
existing items and replies and uniqueness constraints for each person and
target. It changes no existing content or identities. The preceding release
can still read and write its entries and replies; it ignores the reaction
table. The normal deployment migration and backup procedure applies.

Migration `006-remove-title-comments.sql` adds removal state to standalone
comments. Deletion erases the stored starting text, retains the original
spoiler flag and activity date, and preserves the reply group. The shared
feed hides a deleted entry when no live reply is visible to that reader.
The preceding release can still create and read entries after migration;
on rollback, it shows the stored **[removed]** marker and may display empty
deleted entries. Deleted text is not restored.

Migration `017-retire-legacy-triggers.sql` drops the `conversation_sync_actions`
and `comment_attach_item` triggers and their functions
([issue #131](https://github.com/jubishop/screenr/issues/131)). Feed items are
the only action model: action writes withdraw the other action's entry
themselves, and every reply names its entry. A reply without one fails the
existing one-entry constraint instead of attaching to an earlier discussion.
Action writes still create the `conversation` row that anchors items and old
links, but no longer update its `recommended`, `want_to_watch`, or
`activity_at` columns. Those columns kept their last values, unread, until
migration 020 dropped them. The migration changes no rows.

The removal shipped in two releases. The first made action writes independent
of the triggers while still saving the legacy flags; the release before it
relied on `conversation_sync_actions` to withdraw the other action when
switching. The migration ran only once that first release was the preceding
one, so activation and rollback never pair it with a release that needs the
triggers. On rollback, the preceding release saves the flags, which no longer
affect feed items. Take the normal pre-upgrade backup; no manual step is
needed.

Migration `018-watch-statuses.sql` adds `watch_progress`, reply and reaction
columns for it, one-target checks that include it, and its item ID in the
notification view. It changes no existing rows. The preceding release reads
only `feed_item` and `title_comment`, so it shows neither progress entries
nor their replies, and notifications for those replies open an unavailable
target. Its Want to watch write would leave a progress status current beside
it, so the `feed_item_withdraw_progress` trigger withdrew the progress entry
when Want to watch turned on. This release withdraws it itself, so migration
023 dropped the trigger once the preceding release did too. Statuses saved
before a rollback reappear with this release.

Migration `020-drop-legacy-conversation-columns.sql` drops the
`conversation_exclusive_actions` check and the `recommended`, `want_to_watch`,
and `activity_at` columns
([issue #190](https://github.com/jubishop/screenr/issues/190)). Each
`conversation` row keeps its `id`, `owner_id`, `title_id`, and `created_at`,
and the identity constraint that entries and replies reference. Feed items,
standalone comments, progress entries, replies, reactions, and notifications
are unchanged. Databases without the columns are left as they are. It shipped
once every retained release included aa8796a, the release that added
migration 017. Those releases create conversation rows without these columns
and never read them, so activation and rollback both work with the new
schema. A release before aa8796a saves the flags and can no longer run
against a migrated database. Take the normal pre-upgrade backup; no manual
step is needed.

Migration `022-reviews.sql` adds `review`, reply and reaction columns for it,
one-target checks that include it, and its item ID in the notification view.
It changes no existing rows and adds no trigger. The preceding release reads
only `feed_item`, `title_comment`, and `watch_progress`, so it shows neither
reviews nor their replies, and notifications for those replies open an
unavailable target. It writes no reviews, and its replies and reactions still
pass the new checks. Reviews saved before a rollback reappear with this
release.

Migration `023-drop-watch-status-guard.sql` drops the
`feed_item_withdraw_progress` trigger and its `screenr_withdraw_progress()`
function ([issue #195](https://github.com/jubishop/screenr/issues/195)). Only
the `comment_notify` and `friendship_notify` notification triggers remain. It
changes no rows, and databases without the trigger are left as they are. It
shipped once every retained release included ccbd432, the release that added
migration 018. Those releases withdraw the progress entry in the same
transaction that turns Want to watch on, so activation and rollback both keep
one current status. A release before ccbd432 could leave a progress status
current beside Want to watch against a migrated database. Take the normal
pre-upgrade backup; no manual step is needed.

Migration `024-discussion-posts.sql` adds `discussion_post`, reply and
reaction columns for it, one-target checks that include it, and a check that
only replies to a post have no conversation. It adds the nullable TV-only
`title_comment` label columns and teaches the comment notification trigger and
the notification view to find a post's owner. It changes no existing rows.
The preceding release reads only `feed_item`, `title_comment`,
`watch_progress`, and `review`, so it shows neither posts nor their replies and ignores
labels. Its title comments, replies, and reactions still save. A notification
about a post has no title, so the preceding release links it to the actor's
profile instead of the post. Posts and labels saved before a rollback reappear
with this release.

Migration `025-profile-top-ten.sql` adds the
[profile top 10](profile-top-ten.md#storage-and-actions) table and changes no
existing rows. The preceding release ignores the table, but its Recommend
withdrawals and switches to Want to watch would leave entries for titles the
owner no longer recommends. The `feed_item_leave_top_ten` trigger removed the
entry and closed the gap when a Recommend turned off. This release removes it
itself, so migration 026 dropped the trigger once the preceding release did
too. Lists saved before a rollback reappear with this release. Take the
normal pre-upgrade backup; no manual step is needed.

Migration `026-drop-top-ten-guard.sql` drops the `feed_item_leave_top_ten`
trigger and its `screenr_leave_top_ten()` function
([issue #198](https://github.com/jubishop/screenr/issues/198)). Only the
`comment_notify` and `friendship_notify` notification triggers remain. It
changes no rows, and databases without the trigger are left as they are. It
shipped once every retained release included 36f797a, the commit that added
migration 025. Those releases remove the top 10 entry and close its gap in
the same transaction that withdraws Recommend or switches to Want to watch,
so activation and rollback both keep every entry a current Recommend. A
release before 36f797a could leave an entry for a title its owner no longer
recommends against a migrated database. Take the normal pre-upgrade backup;
no manual step is needed.

Migration `046-top-ten-entries.sql` adds `top_ten_entry`, reply and reaction
columns for it, one-target checks that include it, a screen-change trigger,
and its entry ID in the notification view
([issue #649](https://github.com/jubishop/screenr/issues/649)). It changes no
existing rows and creates no entries for existing top 10 lists. The preceding
release ignores `top_ten_entry` and its replies, while its own replies and
reactions still pass the updated checks. Top 10 entries saved before a
rollback reappear with this release. Take the normal pre-upgrade backup; no
manual step is needed.

Migration `047-not-interested.sql` adds the owner-only `not_interested`
table, a screen-change trigger, and the triggers that end
[Not interested](data-and-access.md#not-interested) when the preceding
release turns on Want to watch, Recommend, or a progress status
([issue #749](https://github.com/jubishop/screenr/issues/749)). It changes no
existing rows. The preceding release ignores the table, so during a rollback
its readers see no status for those titles and its suggestions include them;
statuses still current reappear with this release.
`tests/app/not-interested-migration.test.ts` covers the migration. Take the
normal pre-upgrade backup; no manual step is needed.

Migration `054-erase-withdrawn-finished-dates.sql` erases the last-finished
date of each withdrawn progress entry, since a date exists only alongside a
progress status ([issue #789](https://github.com/jubishop/screenr/issues/789)),
and adds the `watch_progress_erase_finished_date` trigger, which erases the
date of any row written inactive. This release erases the date itself when it
withdraws an entry and saves a date only on a current one; the preceding
release does neither, so during a rollback the trigger keeps the rule.
Migration `057-drop-finished-date-erase.sql` drops the trigger once every
retained release includes this one. Erased dates are not restored.
`tests/app/finished-date-migration.test.ts` covers the migration. Take the
normal pre-upgrade backup; no manual step is needed.

Migration `055-drop-not-interested-guard.sql` drops the
`feed_item_end_not_interested` and `watch_progress_end_not_interested`
triggers and their `screenr_end_not_interested()` function
([issue #761](https://github.com/jubishop/screenr/issues/761)). It changes no
rows, keeps the `not_interested_screen_change` trigger, and leaves databases
without the guard as they are. It shipped once every retained release
included 46ac47e, the commit that added migration 047. Those releases delete
the Not interested row in the same transaction that turns on Want to watch,
Recommend, or a progress status, so activation and rollback both keep Not
interested exclusive. A release before 46ac47e could leave Not interested
beside another status against a migrated database.
`tests/app/legacy-trigger-migration.test.ts` covers the migration. Take the
normal pre-upgrade backup; no manual step is needed.

Migration `057-drop-finished-date-erase.sql` drops the
`watch_progress_erase_finished_date` trigger and its
`screenr_erase_finished_date()` function
([issue #790](https://github.com/jubishop/screenr/issues/790)). It changes no
rows, keeps the `watch_progress_screen_change` trigger, and leaves databases
without the trigger as they are. It shipped once every retained release
included e1d6903, the commit that added migration 054. Those releases erase
the last-finished date in the same statement that withdraws a progress entry
and save a date only on a current entry, so activation and rollback both keep
a date only alongside a progress status. A release before e1d6903 could leave
a date on a withdrawn entry against a migrated database.
`tests/app/legacy-trigger-migration.test.ts` covers the migration. Take the
normal pre-upgrade backup; no manual step is needed.

## Decisions deferred to future features

- How edits to freeform comments affect existing items. Standalone comments
  shipped in #8 without editing.
- Posting directly to a friend's profile, like a profile wall, is a future
  idea. It is not an accepted feature requirement or part of #5 or #8.
