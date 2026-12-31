---
status: current
---

# Product brief

Screenr is a social app for TV and movies, centered on people you know.
Privacy and a close circle of known people are core product constraints.
The [privacy boundary](#privacy-and-the-known-people-circle--2026-09-07)
applies to every feature.

## Confirmed requirements

- Screenr's interface is a [native iPhone app](#native-iphone-app--2026-10-13)
  with every member feature, and there is
  [no web app](#iphone-only-without-a-web-app--2026-12-27). screenr.club is
  [a website](website.md) with a landing page and documentation, beside the API.
- Use the [selected application stack](application-stack.md).
- Host Screenr on a VPS and operate its core services ourselves.
  Use Resend to deliver login codes and enabled email alerts.
- Launch is invite-only, starting with the user and a small group of friends.
  Each member can invite people they know.
- Screenr is a non-commercial experiment for now, with no ads or paid features.
- After sign-in, a new member
  [agrees to the terms and confirms being 18 or older](#terms-of-use-and-adults-only--2026-11-09).
  Setup then requires only a display name and username. A profile
  photo and adding titles are optional. Completing signup automatically makes
  the new member and the invitation creator accepted friends.
- Support Google sign-in, Sign in with Apple, and one-time email codes, with
  invitation access required for every method and no separate Screenr
  password.
- Friendships require a request and acceptance, except for the automatic
  friendship created by invited signup. One-way following is not supported.
- People can find friends through shareable profile links, exact-username
  search, accepted friend lists on profiles, People suggestions with named
  mutual friends, and a friend-request action on commenters in mutual friends'
  threads.
- Profiles require sign-in. People who are not accepted friends see a
  display name, username, photo, friend-request button, and the person's
  accepted friends, subject to blocking.
- Watch activity, ratings, reviews, and recommendations are visible to their
  owner and the owner's current accepted friends. Title suggestions can
  use only the explicitly allowed
  [anonymous second-degree signals](title-suggestions.md#anonymous-friends-of-friends-explanations--2026-09-07)
  outside that audience. A member's
  [profile top 10](profile-top-ten.md#visible-to-every-signed-in-member--2026-10-12)
  is visible to every signed-in member.
- Users can see what their friends are watching or recommend.
- Each movie or show has a standalone page with one unified feed below
  the title details. The [title-feed decisions](title-feed.md) define its
  presentation and audience. Friends, profile, and title feeds show the
  same underlying entries and support viewing and replying inline.
- Use The Movie Database (TMDB) as the movie and TV catalog source.
- Show US viewing options on movie and TV title pages under Subs and Free.
  Group duplicate service variants within each section, following the
  [title availability decisions](title-availability.md).
- On title pages and title cards, show whether a movie is in US theaters and
  upcoming US theatrical, digital, and TV premiere dates, following the
  [release status decisions](title-availability.md#release-status-on-title-pages-and-cards--2026-10-16).
- On title pages, but [not title cards](interface-design.md#less-text-on-title-cards--2026-12-26),
  show TMDB's user score as a percentage beside the TMDB logo when at least 20
  members have rated the title, following the
  [TMDB user score decision](title-catalog.md#tmdb-user-score--2026-10-30).
- On title pages, show a [cast and crew row](cast-and-crew.md) of photos,
  names, and roles. Each person opens a page of their movies and shows.
- Let members save their streaming services. On Find a title, mark matches
  in search results and suggestions, and offer an optional My services filter.
  Include free options automatically unless the member
  [turns them off](#optional-free-services--2026-12-04). Keep all titles
  available when the filter is off.
- The friends feed automatically includes watch-status changes and ratings,
  alongside reviews, recommendations, and discussion posts. The
  [shared feed rules](title-feed.md) define item identity, visibility,
  and ordering by recent visible activity.
- Notifications cover friend requests and acceptances, comments on the
  user's posts or reviews, replies to their comments,
  [mentions](#mentions--2026-11-12), titles a friend
  [saves to watch with them](watch-together.md#our-picks--2026-12-23), and
  their own agent's
  [For you recommendations](for-you.md#a-count-and-one-notification-per-batch).
  Friends' watch updates, ratings, and recommendations appear in the feed
  without alerts, except from friends the member chose to
  [follow closely](notifications.md#friend-activity-notifications--2026-11-09).
- Deliver activity notifications through an in-app inbox,
  [iPhone push](ios-app.md#push-every-notification-immediately--2026-10-13),
  and opt-in email alerts.
- Judge initial success through usage telemetry: repeat use, choosing titles
  through friends' recommendations, and sustained conversations. Do not use
  user surveys to assess this.
- TV watch progress is tracked for each show as a whole, using simple statuses.
- Movies and shows support Want to watch, Watching, Finished, Stopped
  watching, and a private [Not interested](#not-interested--2026-12-07). TV
  also supports a manually selected Caught up status.
- Each tracked title has one current status and an optional last-finished
  date. A diary of separate viewings is outside the initial release.
- Provide a Watch together link on an accepted friend's profile. It opens
  a dedicated page comparing the viewer's and friend's Want to watch choices
  to help them decide what to watch together. Start with a two-person
  interface and preserve implementation flexibility for more participants.
- In Watch together, prioritize shared titles carried by a streaming service
  saved by either participant. Retain the other shared titles in a separate
  section below, following the [streaming service decision](watch-together.md#streaming-services-from-either-participant--2026-09-10).
- Each member's profile links to Want to watch, Watching, and Recommends
  pages listing all of their titles in each status, with an optional My
  services filter, following the
  [Want to watch page](#want-to-watch-page--2026-10-16) and
  [Watching and Recommends pages](#watching-and-recommends-pages--2026-12-04)
  decisions.
- Want to watch pages and Watch together switch between At home and In
  theaters. In theaters lists Want to watch movies in US theaters now,
  following the [Want to watch](#in-theaters-on-want-to-watch-pages--2026-10-16)
  and [Watch together](watch-together.md#at-home-and-in-theaters-modes--2026-10-16)
  decisions.
- Users can make their own recommendations.
- Recommend and Want to watch are mutually exclusive for each person and
  title. Selecting either removes the other. Restoring an action reuses its
  original entry and replies, following the [action lifecycle](title-feed.md#exclusive-recommend-and-want-to-watch--2026-09-09).
- A dedicated Friends recommend view shows titles recommended by direct
  friends, who recommends each title, and an Add to Want to watch action.
- Friends recommend sorts by recommending friends, weighting
  [top 10 Recommends](profile-top-ten.md#friends-recommend-uses-the-weights--2026-10-12)
  by rank, then the most recent recommendation. It has a Movies/TV filter and
  hides Finished titles by default, with a switch to show them.
- Each member can pin a ranked top 10 of their Recommends to their profile,
  following the [profile top 10 decisions](profile-top-ten.md).
- Users can contribute to discussion threads about any show.
- TV discussion posts can optionally identify a season or episode. The
  label is visible before revealing spoilers; reviews, ratings, and watch
  tracking remain at show level.
- Discussion posts can also have no movie or show attached. Reviews and
  Recommend actions always belong to a specific title.
- Users can add their own reviews and comments.
- Discussions support replies to individual comments, grouped beneath the
  direct comment with one additional level of nesting and the addressed
  person shown. A direct comment replies to the feed item itself; a nested
  reply appears indented beneath that comment.
- [Open comment fields on demand](title-feed.md#open-comment-fields-on-demand--2026-09-07)
  through Comment, Reply, or Start a conversation. Use a consistent text-entry
  form for new comments and replies across feeds.
- Post and review authors can remove comments from conversations they host.
  Replies remain under a Comment removed placeholder when their parent
  comment is removed.
- Members can report posts, reviews, comments, and profiles. The owner, alerted
  by email and Pushover, reviews reports with a command run from their Mac, and
  can remove the content, suspend its author, or dismiss the report, following
  the [moderation decision](#reports-review-and-suspension--2026-11-09) and its
  implementation: [content reports](data-and-access.md#content-reports) and
  [member suspension](data-and-access.md#member-suspension).
- Ratings use whole stars from 1 to 5. Ratings and written review text are
  independently optional: users can provide either or both.
- Each person has one editable review and rating per movie or show. Separate
  discussion posts can start new conversations about the same title.
- Distinct contributions to a title have their own top-level items and
  replies in the [unified title feed](title-feed.md). A later review does
  not share the earlier recommendation's replies.
- Freeform title comments are independent entries, separate from reviews,
  recommendations, and watch activity. A person can write multiple comments
  about a title without changing any structured entry. New top-level
  comments are created on title pages; replies can be added in every feed
  where the entry is visible. The
  [standalone comment implementation](title-feed.md#standalone-title-comments)
  covers creation under issue #8.
- Authors can [delete standalone comments](title-feed.md#deleting-standalone-comments-preserves-replies--2026-09-07).
  Preserve eligible replies under Comment removed and hide entries with no
  visible replies.
- Authors can mark reviews, posts, and comments as containing spoilers.
  Marked text stays hidden until the reader chooses to reveal it and is
  excluded from notification previews. A flag on a post or review covers
  its entire comment thread.
- Posts, reviews, and discussion threads are visible to their author and the
  author's direct friends. Only that group can comment.
- Participants can see comments on a mutual friend's content, subject to
  blocking. Friends of friends become visible as fellow commenters; this
  does not grant access to their own posts, reviews, or threads.
- Ending a friendship immediately removes both users' access to each other's
  existing posts, reviews, and threads.
- Unfriending also automatically hides each person's existing comments on
  content owned by the other person.
- Accepting a new friendship restores comments hidden by the earlier
  unfriending.
- Blocking ends any friendship, prevents new friend requests between the
  pair, and hides their content from each other, including comments on
  mutual friends' posts.
- Global discovery and global publishing are outside the product's scope.
- Keep every feature within the
  [privacy boundary](#privacy-and-the-known-people-circle--2026-09-07), which
  also covers counts, rankings, previews, and links.
- A change to what Screenr collects, who can see it, which services receive
  it, or how long it is kept updates the
  [public privacy policy](#public-privacy-policy--2026-10-13) and its
  effective date in the same change.
- Support contrast, Dynamic Type, unclipped text, and tap target size, but
  [not screen readers](#no-screen-reader-support--2026-10-27).

## Accepted decisions

### Core experience — 2026-09-04

**Decision:** Help users discover what to watch through people they know,
and participate through discussions, reviews, comments, and recommendations.

**Why:** The user emphasized existing social connections and contributing to
conversations. This refines the earlier proposed focus on recommendations
from "people I trust."

### Product social scope — 2026-09-04

**Decision:** Center Screenr on direct friends, with friends of friends
visible through conversations on a mutual friend's content. Global discovery
and globally published recommendations are explicitly out of scope.

**Why:** Other apps already cover global discovery. Screenr is about the
user's personal social circle and one layer deeper. The content audience
rules below define how that second layer becomes visible.

This supersedes the initial proposal for optional global discovery and
global visibility controls, including the later suggestion to defer them.
They are not planned future features.

**Updated — 2026-10-12:** The
[profile top 10](profile-top-ten.md#visible-to-every-signed-in-member--2026-10-12)
is a narrow exception: any signed-in, unblocked member can see a person's
ranked list on their profile. It adds no browsing, searching, or app-wide
ranking of lists, and the Recommend entries behind it stay friends-only.

### Privacy and the known-people circle — 2026-09-07

**Decision:** Screenr is oriented around privacy and a close circle of
people the user knows. Knowing someone through a mutual friend does not
grant access to that person's activity. Friends of friends can interact in
comments on content owned by a friend they share, subject to the existing
audience and blocking rules. Their presence in that discussion does not
expose their own recommendations, watch choices, reviews, posts, or threads.

Outside the explicit connection routes below, do not surface identifiable
second-degree people or attribute activity to them merely because a mutual
friendship exists. Do not use
shared participation, counts, rankings, previews, or links to bypass the
content audience. Existing deliberate connection routes, such as exact
username search and shared profile links, expose only the already agreed
minimal profile; they do not grant access to activity.

**People discovery update — 2026-09-08:** The accepted profile friend lists
and [People suggestions](#finding-and-adding-friends--2026-09-04) are explicit
connection routes. People suggestions may identify friends of friends and
name their mutual friends, using accepted friendships and respecting blocks.
This supersedes the earlier prohibition on named second-degree discovery
for these routes only. It does not expose private activity or change title
suggestion explanations.

**Reactions update — 2026-12-30:** People who can see how many reacted to a
shared friend's post, or to a comment on it, also see
[who reacted](interface-design.md#who-reacted--2026-12-30), friends of friends
included, as they see who comments there. It exposes none of their other
activity.

**Explicit activity exception:** Find a title can use the
[anonymous second-degree counts and ranking signals](title-suggestions.md)
agreed for issue #39. These signals never name the people, show their
mutual-friend connections, or link to their activity, though a member who
invites sock puppets can single out the one person behind a count, a risk
the owner
[accepted](title-suggestions.md#minimum-friends-of-friends-per-signal--2026-10-12).
This exception does
not permit named second-degree discovery or establish an exception for
other features. Aggregation is a limited disclosure, not evidence that
private activity is public.

**Profile top 10 exception — 2026-10-12:** A member's
[profile top 10](profile-top-ten.md#visible-to-every-signed-in-member--2026-10-12)
is visible to every signed-in member they have not blocked. The owner
chooses each listed title. The exception covers only the list's ranks and
titles, not the Recommend entries, their discussions, or other activity.

**Why:** The user explicitly emphasized privacy and known personal circles,
and limited encounters with friends of friends to comments on a shared
friend's content. The user retained anonymous suggestion signals and
selected a 3:1 weighting after this boundary was raised.

**Tradeoff:** Broader social discovery and named second-degree explanations
of title activity are excluded. People discovery and anonymous title
suggestion signals have separate, limited scopes; neither expands the
audience for private activity.

### Public privacy policy — 2026-10-13

**Decision:** The public privacy policy at
[`/privacy`](https://screenr.club/privacy) is the member-facing statement of
Screenr's data practices. It is served signed out, like the credits page, and
the app's terms agreement and Settings link to it. The owner approved its
wording on 2026-10-13. A change to what Screenr collects, who can see it, which
services receive it, or how long it is kept must update the policy and its
effective date in the same change. `src/app/(documents)/privacy/page.tsx` holds
the text. The change also checks the
[App Privacy label](running-screenr.md#app-privacy-label) (added on 2026-12-22).

- **Effective date:** the Pacific day the policy's text last changed in the
  pull request. That date stands when the change deploys within two days of
  it, so it can precede the policy going live by up to two days. Only a change
  that would deploy later needs a date step before merging, which sets the
  current Pacific day. The owner chose this on 2026-12-27, replacing the
  2026-12-21 rule that used the day the change deploys: the author could only
  guess that day, and each wrong guess cost an edit, a CI run, and a review.
  Rejected: having the release fill the date in, which needs release code and
  a different check than the hash of the policy's exact text. The
  [terms of use](#terms-of-use-and-adults-only--2026-11-09) don't follow this
  rule, since their date is also the version every member agrees to.
- **Operator:** the policy names Justin Bishop as the person who runs
  Screenr, with `screenr@jubishop.com` as the contact.
- **Account deletion:** until members could
  [delete their own account](#account-deletion--2026-10-13), the policy said
  deletion was coming soon and asked them to email `screenr@jubishop.com`.
  [Issue #236](https://github.com/jubishop/screenr/issues/236) and
  [issue #237](https://github.com/jubishop/screenr/issues/237) replaced that
  with the website's and the iPhone app's deletion steps as each shipped;
  email still works.
- **Usage telemetry:** the policy describes the
  [usage measurement](usage-telemetry.md), although that decision added no
  notice inside the app.
- **Terms and adults only:** with the
  [terms of use](#terms-of-use-and-adults-only--2026-11-09), the policy
  replaced its under-13 section with Screenr being for adults, and lists the
  terms agreement it records
  ([issue #558](https://github.com/jubishop/screenr/issues/558)).

**Why:** Publishing Google sign-in to production needs a privacy policy link
on the Google Auth Platform Branding page. TestFlight external testing and
the App Store listing need a privacy policy URL too
([issue #263](https://github.com/jubishop/screenr/issues/263)).

### Terms of use and adults only — 2026-11-09

**Decision:** Screenr is for adults and publishes terms of use:

- **Terms:** a public page at `/terms`, served signed out like `/privacy`,
  says Screenr has zero tolerance for objectionable content and abusive
  members.
- **Agreement:** new members agree to the terms during signup on the web and
  in the iPhone app, and confirm in the same step that they are 18 or older.
  Existing members agree once, on their next visit. Screenr records when each
  member agreed.
- **Minimum age:** 18. The terms, the privacy policy, and the App Store age
  rating say so. Where the law requires it, the iPhone app checks the age
  category through Apple's
  [Declared Age Range API](https://developer.apple.com/support/age-assurance/)
  and refuses minors.
- **Invitations:** the invitation page shows a permanent line beside the
  Create button, such as "Only invite people 18 or older", and the join page
  says Screenr is for people 18 or older. Creating a link shows no dialog.

**Why:** Apple's guideline 1.2 rejections commonly require that members agree
to terms with zero tolerance for objectionable content. Utah, Louisiana, and
Texas require App Store apps to check each account's age category, and a
minor needs a parent's consent before each significant update. Apple says an
18+ app must still make the check, but refusing minors avoids the recurring
consent flow. The user accepted the recommendations for the terms and the
minimum age. The user proposed the invitation warning and chose the inline
line over a dialog. No lawyer has reviewed this; Apple directs developers to
legal counsel for compliance questions.

**Rejected alternatives:**

- A "By continuing, you agree" notice without a tap to agree, which Apple
  sometimes rejects as not being agreement.
- A minimum age of 13, which keeps the parental-consent flow for each
  significant update.
- A confirmation dialog each time, or only the first time, a member creates
  an invitation link.

**Implementation note:** [Terms agreement](data-and-access.md#terms-agreement)
([issue #558](https://github.com/jubishop/screenr/issues/558)) covers the
page, the agreement and its record, and the invitation and join lines. The
agreement's version is the terms' effective date, so a new effective date asks
every member to agree again.

### Screenr pages on Artisanal Software — 2026-12-16

**Decision:** artisanalsoftware.com/screenr describes the app and how to use
it, as PodHaven's pages there do: a homepage, feature pages, and guides.
Screenr's privacy policy, terms of use,
support page, and [member API](member-api.md) reference stay on
screenr.club. This replaces the same day's plan to move those pages to
artisanalsoftware.com.

**Why:** The owner's rule: artisanalsoftware.com only points to Screenr,
with high-level marketing and details about the app. Anything that must stay
in step with how Screenr works, such as policies and API docs, lives on
screenr.club and in this repository, where a change can't miss it.

### Mutual friendships — 2026-09-04

**Decision:** A friendship exists only after one user requests it and the
other accepts. Pending requests do not establish friendships. The
[automatic inviter friendship](#automatic-inviter-friendship--2026-09-07)
is the signup exception. Screenr does not support one-way following.

Friends of friends are reached through two accepted friendships. The direct
friend and friend-of-friend groups exclude the user themselves.

**Why:** The user requires both people to agree to the friendship. Accepted
friendships therefore define the social circle and its next layer.

### Content audiences and comment visibility — 2026-09-04

**Decision:** A post, review, or discussion thread is visible only to its
author and that author's direct, accepted friends. Only those people can
comment. Every eligible participant can see all comments from the author and
the author's current friends, including people who are not their own direct
friends, subject to the blocking rules below. The unfriending rules also
apply to historical comments.

Friends of friends are visible through comments on a mutual friend's
content. They do not get direct access to each other's own posts, reviews,
or threads without becoming friends.

**Why:** All participants are friends of the original author. Any two
participants are therefore direct friends or friends of friends through that
author. This preserves complete conversations within the personal-circle
boundary without an exception for more distant people.

For example, Alice is friends with Ben and Cam, who are not friends with
each other. Ben and Cam can both read Alice's thread and all its comments,
and contribute there. That does not give Ben access to Cam's own posts.

This replaces the previously accepted friends-of-friends default audience
and per-item Friends-only option. The audience for these content types is
now fixed to the author and direct friends.

### Access after unfriending — 2026-09-04

**Decision:** Access follows current accepted friendships. When a friendship
ends, both users immediately lose access to each other's existing posts,
reviews, and discussion threads. Past participation does not preserve access.

**Why:** The user accepted this rule so that Friends-only access stays
consistent for older content after a friendship ends.

### Existing comments after unfriending — 2026-09-04

**Decision:** When a friendship ends, automatically hide each person's
existing comments on posts, reviews, and threads owned by the other person.
Those comments are hidden from the content's author and its remaining
audience. Unfriending hides the comments; it does not delete them.

**Why:** The user accepted this rule to keep visible commenters within the
content author's current friend circle.

### Comments after restoring a friendship — 2026-09-04

**Decision:** If the two users later request and accept a new friendship,
comments hidden because of the earlier unfriending become visible again.

**Why:** The user accepted this rule so that comment visibility follows the
current friendship, just like access to posts.

### Blocking — 2026-09-04

**Decision:** Blocking ends any friendship between the two people and
prevents new friend requests between them while the block is active. Each
person's content is hidden from the other, including comments on posts,
reviews, and threads owned by mutual friends.

Other eligible participants in those mutual friends' conversations can
still see both people's comments. Blocking is therefore an explicit
exception to participants seeing the same conversation. Ending a friendship
also applies the existing unfriending rules to comments on the pair's own
content.

**Why:** The user accepted blocking that also applies within shared
conversations, while preserving those comments for other participants.

### Launch platform — 2026-09-04

**Decision:** Launch as a mobile-friendly web app that people can use from
their phones or computers through a browser.

**Why:** The user accepted this approach so that friends can join through a
link across different devices. Bringing a whole friend group into the app
is central to its purpose.

**Superseded — 2026-12-27:** Screenr is
[iPhone only](#iphone-only-without-a-web-app--2026-12-27), without the web app,
its home-screen installation, or its offline page.

**Updated — 2026-10-12:** Screenr is installable to the home screen
through a web manifest and app icons. It has no offline mode. When a page
cannot load because the device is offline, show a plain "You're
offline" page instead of a browser error, using a minimal service worker that
caches only that page. The user chose this because feeds, comments, and
catalog data are live, and stale offline content would mislead.
[Issue #145](https://github.com/jubishop/screenr/issues/145) tracks the
work. Rejected alternatives: staying a regular website without installation,
and caching recent feeds and titles for offline reading.

The app icon is a deep green (`#163c34`) rounded square with a heavy cream
lowercase "s" and the wordmark's lime dot at its lower right. Keep an SVG
source in the repository and generate the PNG sizes for the browser tab, the
iOS home screen, and Android, including a maskable version that keeps the
mark inside the safe zone. The user chose this over a lime dot alone and over
a green "s" on cream.

**Implementation note:**
[Issue #145](https://github.com/jubishop/screenr/issues/145) added the manifest,
icons, and offline page, which are [archived](archive/installation.md). The
website and the iPhone app still use [the icon](website.md#app-icons).

### Native iPhone app — 2026-10-13

**Decision:** Screenr will add a native iPhone app written in Swift and SwiftUI,
alongside the web app. It will cover every member feature, including joining
through an invitation. The [native iPhone app plan](ios-app.md) records its
accepted decisions and open questions. The
[iPhone-only decision](#iphone-only-without-a-web-app--2026-12-27) later removed
the web app.

**Why:** The user proposed the app. They named two things it should
deliver: real push notifications, and touch drag reordering of the top 10.

### iPhone only, without a web app — 2026-12-27

**Decision:** Remove the web app, so the iPhone app is Screenr's only
interface. screenr.club keeps a landing page, its documentation, the API, and
invitation links, with nothing to sign in to
([issue #1127](https://github.com/jubishop/screenr/issues/1127)).

- **Landing page:** one screen with the introduction, the App Store button,
  and links to the documentation. Feature pages and guides stay on
  [artisanalsoftware.com](#screenr-pages-on-artisanal-software--2026-12-16).
- **Reports:** the owner handles them through a command that an agent runs,
  which must work before the website's review page goes
  ([issue #1126](https://github.com/jubishop/screenr/issues/1126)).
- **Server:** a plain Node server then replaces Next.js and React, as a
  separate step ([issue #1128](https://github.com/jubishop/screenr/issues/1128)).

**Why:** The user wants to "simplify this product substantially", and "anyone
who wants to use the first party interface just needs an iPhone." No member
used only the website in any of the eight weeks through 2026-12-27.

**Tradeoff:** Someone without an iPhone can't join or open a shared link, and
a person whose sign-in fails in the app can't join on the web instead.

**Rejected alternatives:**

- The full Artisanal Software page on both sites, which would keep the same
  text in two repositories, or moving every Screenr page there to
  screenr.club.
- An owner-only reports screen in the iPhone app, or keeping the review page
  as the one signed-in web page.
- Keeping Next.js, or replacing it in the same change as the removal.

**Supersedes:** the [launch platform](#launch-platform--2026-09-04) decision,
interface parity with the web in the
[system look](ios-app.md#system-look-with-screenr-colors-and-logo--2026-10-13)
decision, the website's review page in the
[moderation decision](#reports-review-and-suspension--2026-11-09), and Next.js
in the
[core stack decision](application-stack.md#core-stack-decision--2026-09-05).

**Implementation:** issue #1128 replaced Next.js with the
[plain Node server](application-stack.md#plain-node-server--2026-12-27), and
issue #1127 replaced the web app with [the website](website.md), which also covers invitation and member links opened
without the app. The web app's own decisions are
[archived](archive/web-interface.md).

### TestFlight only — 2026-12-04

**Reversed — 2026-12-06:** Screenr returns to the
[App Store listing decision](ios-app.md#app-store-listing--2026-11-09) because
most of the work for App Store review and a public launch is already done.
The removal issues ([issue #739](https://github.com/jubishop/screenr/issues/739)
and its sub-issues [#733](https://github.com/jubishop/screenr/issues/733)–[#738](https://github.com/jubishop/screenr/issues/738))
were closed as not planned before any removal landed, and
[#251](https://github.com/jubishop/screenr/issues/251) and the remaining App
Store and compliance issues were reopened. The rest of this section records
the temporary 2026-12-04 decision.

**Decision:** Screenr never goes to the App Store. The iPhone app ships only
through TestFlight's external group and its public link, for the owner and
their friends. What was built only for an App Store listing is removed, on
the web and in the iPhone app
([issue #739](https://github.com/jubishop/screenr/issues/739)):

- **Moderation:** content reports, the owner's review page, its email and
  Pushover alerts, and member suspension
  ([#737](https://github.com/jubishop/screenr/issues/737)).
- **Filtering:** the blocked-word filter
  ([#733](https://github.com/jubishop/screenr/issues/733)).
- **Blocking:** Block, Unblock, and everything they hide
  ([#738](https://github.com/jubishop/screenr/issues/738)). The demo
  circle's separation from real members stays.
- **Terms and age:** the terms of use, the 18+ agreement and its record, the
  invitation and join pages' 18+ lines, and the iPhone app's Declared Age
  Range check ([#734](https://github.com/jubishop/screenr/issues/734)).
- **In-app account deletion:** Delete account on both clients, with its
  fresh sign-in and Sign in with Apple token revocation. A member who wants
  their account erased emails the owner, who erases it with an operator
  command that uses the same erasure
  ([#735](https://github.com/jubishop/screenr/issues/735)).
- **App Store listing:** the listing text, screenshots, upload tooling, and
  the rest of the App Store milestone
  ([#736](https://github.com/jubishop/screenr/issues/736)).

**What stays:** the
[demo circle](ios-app.md#isolated-demo-circle-for-apple-review--2026-10-13),
since Beta App Review signs in there to approve each new external version;
Sign in with Apple, which Beta App Review requires beside Google sign-in;
the privacy policy; the public TestFlight link and `bin/testflight`'s
tester flags; and author comment removal and unfriending.

**Why:** The user said: "I've decided I'm never going to try and publish
this to the App Store. It's going to be test flight only." Screenr is "just
between me and my friends", so it needs no moderation, word filter,
reporting, or blocking. The user kept the demo circle after learning that
Beta App Review signs in there, and chose to remove in-app deletion.

**Tradeoff:** Beta App Review applies the App Store guidelines to external
builds. It approved 1.0 (2) on 2026-11-04 without reports, a filter, or
terms, but a version without blocking or in-app deletion could be rejected
under guideline 1.2 or 5.1.1(v). Friends keep the last approved build until
it expires after 90 days.

**Rejected alternatives:**

- Removing the demo circle too, which would leave Beta App Review no way in.
- Internal TestFlight testing, which skips Beta App Review but needs an App
  Store Connect team account for each friend, and stops invitation links
  from installing the app.
- Keeping in-app deletion, with or without Apple token revocation.

**Supersedes:** the
[App Store listing decision](ios-app.md#app-store-listing--2026-11-09), the
[moderation decision](#reports-review-and-suspension--2026-11-09), the
[terms decision](#terms-of-use-and-adults-only--2026-11-09), the
[blocking](#blocking--2026-09-04) and
[nested replies beneath a blocked author](#nested-replies-beneath-a-blocked-author--2026-09-07)
decisions, and the in-app part of the
[account deletion decision](#account-deletion--2026-10-13).

### Interface design — 2026-10-12

The [interface design decisions](interface-design.md) define the layout and
presentation changes accepted after the 2026-10-12 design review.

### No screen-reader support — 2026-10-27

**Decision:** Screenr does not support VoiceOver or other screen readers, in the
iPhone app or on the web. Code, tests, tooling, guidance, and docs that exist
only for screen readers are removed. Screen-reader behavior that native controls
and semantic HTML provide for free may remain, but nothing tests it or keeps it
working. Other accessibility stays: contrast, Dynamic Type, text clipping, tap
target size, and, while there was a web app, its keyboard focus. Accessible
names and roles that tests use to find controls also stay, as test hooks.
[Issue #337](https://github.com/jubishop/screenr/issues/337) tracks the removal.

**Why:** The user said: "its too much work for this hobby app."

**Supersedes:** the VoiceOver requirement in the iPhone app's accessibility
rule, and the screen-reader reasons behind the interface design decisions.

### No release gate — 2026-10-12

**Decision:** Screenr rolls out continuously. There is no first-release
scope, feature gate, or step-function launch moment. The user invites people
whenever they choose, and features ship as their issues are completed, in
whatever order the user prioritizes.

**Why:** The user said: "ill invite people when i want" and "we will just
roll out constantly all the time, theres no specific gate or step-function
moment." This closes
[issue #164](https://github.com/jubishop/screenr/issues/164), which asked
which features must ship before a wider invite, and removes the open
first-release scope question.

### Invite-only launch — 2026-09-04

**Decision:** Make the first release invite-only, starting with the user
and a small group of friends. Each member can invite people they know.
Invitations provide access to join the app; friendships still require the
existing request-and-acceptance process except for the
[automatic inviter friendship](#automatic-inviter-friendship--2026-09-07).

**Why:** The user accepted starting with overlapping friend circles to test
the core experience.

### Group-chat invitations — 2026-09-05

**Decision:** Support reusable invitation links so multiple people can join
Screenr through the same link shared in a group chat. A single-use-only
invitation model does not meet this requirement. Joining still follows the
existing sign-in rules. The later
[automatic inviter friendship decision](#automatic-inviter-friendship--2026-09-07)
replaces the original rule that joining created no friendships.

**Why:** The user wants to share one invitation in a group chat and have
everyone who follows it be able to use it.

Link usage, revocation, and expiration follow the controls below.

### Invitation controls — 2026-09-05

**Decision:** When creating an invitation link, its creator can set how
many times it may be used, from 1 to 12. The default is 1 use, and 12 is the
application-wide maximum per link. A use means a completed new-account
signup. Clicks, link previews, and existing members signing in do not
consume uses.

The creator can see how many uses each of their links has had and how many
uses remain. For each link, they can also see the display names and
usernames of members who signed up through it, subject to the existing
blocking rules. They can revoke any of their links at any time to prevent
further use. Links expire 30 days after creation, even if uses remain.
Revoked, expired, or exhausted links cannot authorize new signups.

**Why:** The user proposed this model to support group-chat invitations
while giving the creator control over each link's use and visibility into
its remaining capacity.

The user accepted showing who joined so creators can track group
invitations. The original reason also included finding those people to send
friend requests afterward; invited signup now creates that friendship.

The user specified the default, maximum, and signup-based counting rule.
The reason for choosing the exact values 1 and 12 was not stated.

### Active invitation list — 2026-09-07

**Decision:** Show a shareable link on every active invitation, including
after returning to the invitation page. Remove revoked, expired, and fully
used invitations from this view. Keep their stored signup records.

**Why:** In issue #4, the user requested access to still-active links without
an ever-growing list of old links. Active cards retain signup counts and the
existing visibility rules for members who joined.

The user accepted the 30-day expiration to give group-chat members time to
join while preventing old invitation links from remaining active indefinitely.

### First-time setup — 2026-09-04

**Decision:** After sign-in, require only a display name and username before
entering the app. Adding a profile photo and a few titles are optional and can
be skipped. The optional friend request to the inviter is superseded by the
[automatic inviter friendship](#automatic-inviter-friendship--2026-09-07).

**Why:** The user accepted keeping setup short so people can get started
quickly.

### Profile photos — 2026-10-12

**Decision:** Members can add an optional profile photo during setup or later
on Account, and can replace or remove it there.

- **Upload:** the browser crops the image to a square and resizes it to a
  512×512 JPEG of at most 200 KB before sending, so the server needs no image
  library. When no 512-pixel JPEG of a photo is small enough to send, the
  browser uses 384 or 256 pixels instead.
- **Google photo:** a member with Google sign-in can choose "Use my Google
  photo". Screenr fetches that picture once at 512 pixels and stores its own
  copy; it never links to Google's image servers.
- **Storage and access:** the server checks the file type and size and stores
  photos in Screenr's data directory, which backups cover. Photos are served
  only to signed-in members who can see that profile.

Photos replace initials in the shared
[avatar component](interface-design.md#avatars-wherever-a-person-appears--2026-10-12).
[Issue #104](https://github.com/jubishop/screenr/issues/104) tracks the work.

**Why:** The user chose uploads plus a one-time copy of the Google photo.
Copying keeps members' browsers from contacting Google whenever an avatar
appears.

**Rejected alternatives:** Uploads only, and Google photos only, which would
leave email-code members with initials.

**Updated — 2026-10-12:** When photos ship, run a one-time backfill. For each
existing member who has no profile photo and has a Google sign-in, copy
their Google picture into Screenr's storage using the same 512-pixel copy.
Read the picture from the stored Google profile image, or from the linked
Google account's stored ID token when the account was linked after an
email-code signup. Members without Google, or whose picture cannot be
fetched, keep their initials, and the failure is logged. The backfill runs
once, can be retried safely, and never replaces a photo a member has chosen.
The user requested this backfill.

The same rule applies going forward. When a member without a photo signs up
with Google or links Google, copy their Google picture automatically. Never
replace a photo the member chose. Once a member removes their photo, record
that choice and do not add a Google picture again unless they choose "Use my
Google photo". The user chose automatic copies for new members over limiting
them to the one-time backfill.

**Implementation note:** PostgreSQL stores the photos, under Screenr's data
directory `/var/lib/screenr/postgres`, so the existing encrypted backups
cover them. Uploads stay under 60 KB to pass the proxy's 64 KB request limit,
within the 200 KB maximum. Safari's JPEG of a detailed iPhone photo exceeded
60 KB at every quality the first version tried, so the browser now lowers the
quality further and then tries the smaller sizes, which replace the fixed 512
pixels for those photos ([issue #204](https://github.com/jubishop/screenr/issues/204)).
The worker ran the backfill once after deployment, finishing on 2026-10-12.
[Profile photos](data-and-access.md#profile-photos) describes storage,
access, caching, and the Google copies.

### Display name editing — 2026-09-07

**Decision:** Members can change their display name on their own profile
page (`/people/<username>`). An owner-only **Edit display name** button beside
the name opens an inline field with **Save** and **Cancel**. Start the field
with the current name; Cancel discards the edit without saving.
The current display name appears throughout Screenr, including on older
posts and comments. Do not show a name-change history. This change only
supports editing the display name; it leaves the @username and profile link
unchanged. The later Account editing decision below adds username changes.
Implementation is tracked in [issue #38](https://github.com/jubishop/screenr/issues/38).

**Why:** The user wants to edit their display name from their profile while
keeping the option to support username changes later. Inline editing keeps
the control beside the name and avoids a separate settings page.

**Tradeoff:** Older contributions show the current display name instead of
preserving the name used when they were created.

This supersedes the earlier account-page placement and permanent-username
warning requested in issue #38. Signup already lets members choose both
names and requires no change for this issue.

### Account profile editing — 2026-09-07

**Decision:** Members can change both their display name and @username on
`/account`, as requested in [issue #59](https://github.com/jubishop/screenr/issues/59).
The existing display-name editor on the member's profile remains available.
This extends the earlier profile-only placement and username-editing deferral.

**Why:** The user wants to manage both names from Account.

**Implementation:** Account has an inline **Edit profile** form with **Save**
and **Cancel**. It uses the signup rules: display names contain 1–60 characters;
usernames contain 3–24 letters, numbers, or underscores, are stored in lowercase,
and must be unique. Both fields save together; a validation error leaves both
stored values unchanged. Friendships and existing contributions stay attached
to the same member and show the current names.

Profile links and exact-username search use the current username. Changing it
changes the profile URL; this implementation does not retain old-name redirects
or reservations. The editor explains the link change before saving.

### Account deletion — 2026-10-13

**Decision:** Members can delete their account from Account on the web and
from You → Settings in the iPhone app.

**Confirming identity:** deletion first re-verifies the member, with an email
code or a fresh sign-in.

**What is erased:** deletion is immediate and permanent, with no grace
period. It removes:

- The person, with their sessions and push devices.
- Their profile and photo.
- Their friendships, invitations, and blocks.
- Their recommendations, watch statuses, reviews, and top 10.
- Their reactions and notifications.
- Their usage telemetry rows.

**Posts and comments:** these are erased following the existing
[author removal](#comment-removal-by-the-conversations-author--2026-09-04)
behavior:

- A post or review is removed together with its whole conversation.
- A comment that has replies becomes a "Comment removed" placeholder, so the
  replies remain.

**Sign in with Apple:** for an account linked to Sign in with Apple, deletion
also revokes its Apple tokens, as Apple requires.

**Why:** The user accepted the recommendation. App Store
[guideline 5.1.1(v)](https://developer.apple.com/app-store/review/guidelines/#data-collection-and-storage)
requires in-app account deletion once the
[iPhone app](ios-app.md) supports signup.

**Rejected alternatives:**

- A 30-day deactivation before erasure.
- Deferring the rules to a separate decision.

**Implementation:** [account deletion](data-and-access.md#account-deletion)
and [backups](deployment.md#account-deletion-and-backups).

**Updated — 2026-10-13:** After
[issue #236](https://github.com/jubishop/screenr/issues/236) shipped, the
owner reviewed its choices
([issue #280](https://github.com/jubishop/screenr/issues/280)):

- **Standalone comments:** a standalone title comment is removed with its
  whole conversation, like a post, as #236 built. The owner first chose to
  keep its replies under "Comment removed". Its replies' audience is the
  author's friends, and deletion erases those friendships, so the replies
  would have no audience, or would need one with no owner. Learning this, the
  owner chose removal.
- **Entries:** Recommend, Want to watch, and watch status entries are also
  erased together with their replies, as built. Only the member's comments
  on other members' entries keep a "Comment removed" placeholder when they
  have replies.
- **Invitations:** deletion erases the member's invitations, with the
  signup records of people who joined through them. Approved as built.
- **Code request limits:** the hashed, day-long records that limit sign-in
  code requests stay after deletion. Approved as built.
- **Backups:** document how deletion relates to restores instead of tracking
  deleted accounts. Each deletion leaves a journal line naming only the user
  ID, and the
  [restore runbook](restore-and-patching.md#repeat-account-deletions) uses
  those lines to erase the accounts again after a restore.

### Unfinished signups — 2026-11-09

**Decision:** The worker erases each account that has no profile and no live
session 30 days after it was created, through the same erasure as account
deletion, and the privacy policy states the window
([#605](https://github.com/jubishop/screenr/issues/605)).

**Why:** The owner accepted the recommendation. Signing in stores the email
address before setup creates the profile, and only the person's own deletion
erased an account that never finished setup, so the address stayed
indefinitely and the privacy policy didn't say so.

**Rejected alternative:** keeping unfinished signups indefinitely.

**Implementation:** [unfinished signups](data-and-access.md#unfinished-signups).

### Automatic inviter friendship — 2026-09-07

**Decision:** When a new member completes signup through a member's invitation,
automatically create an accepted friendship with that invitation's creator.
Neither person needs to send or accept a separate request. This applies to
each completed signup through a reusable link. Administrative invitations
without a creator cannot add an inviter friendship.

**Why:** In [issue #40](https://github.com/jubishop/screenr/issues/40), the user
requested that each invited new member automatically have their first friend.

This supersedes the earlier invitation and setup rules that required an
optional, separate request to the inviter. Other friendships still require
request and acceptance. Existing members signing in or revisiting setup do
not create or restore friendships; normal unfriending and blocking still apply.

### Sign-in methods — 2026-09-05

**Decision:** Support Google sign-in and a one-time code sent to the user's
email address. Both methods follow the existing invite-only access rules.
Users do not create a separate Screenr password.

**Why:** The user accepted using an existing Google account or an email code
so people can choose either route without a separate Screenr password.

Use the [selected authentication library](application-stack.md#authentication-library-decision--2026-09-05)
for this sign-in experience. Use the Resend relay selected below. The dedicated
Google project and callback URLs are recorded in the
[provider configuration](running-screenr.md#provider-configuration).

**Updated — 2026-10-12:** Limit login-code emails to 3 per address per 15
minutes and 10 per address per day, and to 40 across all of Screenr per day.
That leaves room in the shared Resend free allowance of 100 emails a day for
activity emails and other applications. When a limit is reached, show "Too
many codes requested. Try again later, or continue with Google." Add no
separate per-address lockout: these caps and the existing five attempts per
code keep guessing negligible. The user chose these limits for
[issue #106](https://github.com/jubishop/screenr/issues/106) over looser
paid-plan limits.

**Updated — 2026-11-09:** Keep the cap of 40 code emails a day and split it:
30 for addresses that already have an account and 10 for new addresses, which
only invitation signups reach, with at most 3 sends to new addresses per IP a
day. The per-address limits stay. One invitation link could otherwise send
codes to 40 throwaway addresses and stop email-code sign-in for every member
for a day. The per-IP budget covers only new addresses, since mobile carriers
put many members behind one IP. An account that has not finished setup
counts as a new address, a detail settled while implementing: otherwise an
invitation holder could turn throwaway addresses into accounts that draw on
the members' 30. The user chose this for
[issue #575](https://github.com/jubishop/screenr/issues/575); rejected:
splitting without a per-IP limit, and keeping the single cap.
[How the budgets apply](running-screenr.md#provider-configuration) is in the
running guide.

**Updated — 2026-12-03:** Lower each address's limit to 5 codes a day, from
10, for every address, member or new. Under the members' budget of 30,
requests for three members' addresses could stop email-code sign-in for every
member without Google or Apple linked for a day; it now takes six. The
3-per-15-minutes limit and the budgets of 30 and 10 stay. The user chose this
for [issue #608](https://github.com/jubishop/screenr/issues/608); rejected: a
per-IP daily budget for members' codes, alone or with the lower limit, letting
a signed-in device request codes outside the shared budget, and a larger
Resend plan. A suspended member's codes draw on the new addresses' budget, a
detail settled in the issue's decision pass, so a suspended member can't spend
members' codes, while the code still sends and sign-in shows the suspension.
Refusing to send would hide the suspension message, and exempting suspended
addresses from both budgets would break the cap of 40.

### One account across sign-in methods — 2026-09-05

**Decision:** Google sign-in and email-code sign-in for the same email
address lead to one Screenr account. Switching methods preserves the
person's friendships, reviews, and history. Verify ownership before linking
the identities, with additional verification when needed; a matching email
address alone is not sufficient proof.

**Why:** The user accepted keeping one social identity and its history
when a person changes sign-in methods.

### TV watch tracking — 2026-09-04

**Decision:** Track TV shows as a whole in the first release, using simple
watch statuses. Individual season or episode progress tracking is outside
the initial release's scope.

**Why:** The user accepted this approach to keep updates quick while giving
friends useful context about what someone is watching.

This decision concerns watch progress; it does not set the scope of review
or discussion topics.

### Watch statuses — 2026-09-04

**Decision:** Support Want to watch, Watching, Finished, and Stopped watching
for both movies and TV shows. TV shows also support Caught up. Users select
Caught up manually to say they are waiting for more episodes; it does not
require tracking individual episodes.

**Why:** The user accepted this status set, including a way to distinguish
watching a show from waiting for more episodes.

**Updated — 2026-10-12:** Want to watch is one of the statuses. Each person
has at most one current status per title: Want to watch, Watching, Caught up
(TV only), Finished, or Stopped watching. Moving from Want to watch to
another status switches Want to watch off under its
[existing lifecycle](title-feed.md#want-to-watch-uses-the-same-item-lifecycle--2026-09-06),
keeping its entry and discussion. Recommend remains a separate action that
[conflicts only with Want to watch](title-feed.md#exclusive-recommend-and-want-to-watch--2026-09-09),
so a person can be Watching, Caught up, Finished, or Stopped watching and
also Recommend the title. Choosing Want to watch still switches Recommend
off. The user chose this for
[issue #100](https://github.com/jubishop/screenr/issues/100) over making
Recommend clear every status.

### Not interested — 2026-12-07

**Decision:** Add Not interested to the watch statuses for movies and TV, so
each person has at most one current status per title: Want to watch,
Watching, Caught up (TV only), Finished, Stopped watching, or Not interested.
The watch status menus on title pages and feed entries offer it. Find a title
suggestion tiles stay
[action-free](title-suggestions.md#suggestion-tile-actions--2026-09-07).

- **Private:** Only the person who chose it sees it. It creates or updates no
  feed entry and appears in no title-page friend line, profile page, or
  notification. It is never a suggestion source or signal for anyone else.
- **Recommend:** Not interested and Recommend are mutually exclusive.
  Choosing Not interested switches Recommend off, asking first for a top 10
  title as Want to watch does, and choosing Recommend clears Not interested.
- **Leaving another status:** Moving from Want to watch switches it off under
  its existing lifecycle. Moving from Watching, Caught up, Finished, or
  Stopped watching follows the progress entry's removal rule, as clearing the
  status does.
- **Discovery:** Not interested titles stay out of Find a title suggestions,
  as any current status does, and out of Friends recommend, with no switch to
  show them. Clearing the status brings them back.
- **Feeds:** Friends' feed entries and discussions about the title stay in
  the viewer's feeds unchanged.

[Issue #749](https://github.com/jubishop/screenr/issues/749) tracks the web
and server, and [#750](https://github.com/jubishop/screenr/issues/750) the
iPhone app.

**Why:** The user asked for a Not interested option beside Want to watch and
the other statuses, and accepted the recommended answers: keep it private so
friends never see a negative signal about their picks, make it exclusive
with Recommend because the two contradict each other, and keep feeds a
complete record of friends' activity.

**Rejected alternatives:** A feed entry friends can see; hiding or
collapsing friends' feed entries about the title; a switch that shows the
titles in Friends recommend; and a one-tap Not interested on each suggestion
tile, which the user declined in favor of keeping tiles action-free.

### Watch history at launch — 2026-09-04

**Decision:** Keep one current status per tracked title and an optional date
when the user last finished it. Users can move a title back to Watching for
a rewatch. A diary with separate entries for every viewing is outside the
initial release.

**Why:** The user accepted this limited watch-history scope for the first
release, including a way to reflect a rewatch through the current status.

### Watch together — 2026-09-07

The [Watch together decisions](watch-together.md) define the profile entry
point, shared-title inclusion, newest-shared-first order, title-type filter,
and use of existing title pages for choice changes.
Since 2026-12-23 they also cover
[Our picks](watch-together.md#our-picks--2026-12-23), titles saved to watch
with one friend.

### Want to watch page — 2026-10-16

**Decision:** Add a Want to watch link to profiles. It opens a dedicated
page listing the profile owner's current Want to watch titles. The page
lists only titles the viewer can watch now: a subscription offer from one
of the viewer's saved streaming services, or any free or ad-supported US
option, as the [My services filter](#saved-streaming-services-and-discovery--2026-09-10)
counts them. Rental and purchase offers never count. Titles whose
availability cannot be checked appear in a separate Availability unknown
section below the list, as in Watch together. Order titles by when they
became Want to watch, newest first, with an All, Movies, and TV filter.

The link appears on the viewer's own profile and on accepted friends'
profiles. A friend's page uses the viewer's services, not the owner's.
The existing friendship and blocking rules apply.

**Why:** The user wants a clean view of the titles they want to watch, to
decide what to watch next. They chose the profile over Find a title, and
friends' profiles as well as their own, without giving further reasons.
They accepted counting free options, as the My services filter and Watch
together do, a separate page so the profile stays short, and newest-first
order with a title-type filter, as in Watch together.

**Rejected alternatives:** A third tab on Find a title. A fifth navigation
item. A collapsed or open section on the profile itself. Saved
subscriptions only, without free options. Oldest-first and alphabetical
order.

[Want to watch pages](want-to-watch.md) describes the implementation from
[issue #313](https://github.com/jubishop/screenr/issues/313).

**Updated — 2026-12-04:** The page lists all of the owner's Want to watch
titles, with an optional My services filter, under the
[Watching and Recommends pages decision](#watching-and-recommends-pages--2026-12-04).
That supersedes listing only titles the viewer can watch now.

### In theaters on Want to watch pages — 2026-10-16

**Decision:** Every Want to watch page, on the viewer's own profile and on
accepted friends' profiles, switches between At home and In theaters, with
At home selected by default. At home is the page described above. In
theaters lists the profile owner's current Want to watch movies that are in
US theaters now, following the
[In theaters decision](title-availability.md#in-theaters-from-a-recent-us-theatrical-date--2026-10-16).
The viewer's streaming services do not affect it. It shows no showtimes,
theater locations, or ticket links, as in
[Watch together](watch-together.md#at-home-and-in-theaters-modes--2026-10-16).

**Why:** The user wants to see the movies they want to watch that are in
theaters now. They chose the switch on every Want to watch page, matching
Watch together. Friends can already see each other's Want to watch
choices, so the In theaters view reveals nothing new.

**Rejected alternatives:** The switch on the viewer's own page only. A
separate In theaters section on the viewer's own profile, chosen earlier
the same day before the Want to watch page was decided; this decision
supersedes it. A Find a title tab. A home feed strip.

[Unknown release data](watch-together.md#unknown-release-data-in-in-theaters--2026-10-16)
and the [mode in the URL](watch-together.md#the-selected-mode-stays-in-the-url--2026-10-16)
follow the Watch together decisions.

**At home leaves out theater-only movies — 2026-12-19:** At home, here and
on [Watch together](watch-together.md#at-home-and-in-theaters-modes--2026-10-16),
leaves out a movie that is in US theaters now and has no US streaming, free,
ad-supported, rental, or purchase offer. A movie in theaters that can
already be streamed, rented, or bought stays in At home and also appears in
In theaters. This narrows the
[every-title listing](#watching-and-recommends-pages--2026-12-04) for At
home only. The user found Behemoth!, in theaters with no home offer, on
their At home page. They rejected leaving out every movie in theaters,
whose 44-day window often overlaps a movie's digital release, and leaving
out unreleased titles as well, which would then appear in neither mode.
[Issue #907](https://github.com/jubishop/screenr/issues/907) tracks the
change.

[In theaters](want-to-watch.md#in-theaters) describes the implementation from
[issue #311](https://github.com/jubishop/screenr/issues/311).
[Issue #312](https://github.com/jubishop/screenr/issues/312) brought it to
the [iPhone app](want-to-watch.md#iphone-app).

### Watching and Recommends pages — 2026-12-04

**Decision:** Add Watching and Recommends links to profiles, beside Want to
watch. Each opens a page listing the profile owner's current Watching or
Recommend titles. These two pages and the
[Want to watch page](#want-to-watch-page--2026-10-16) list all of the
owner's titles, marking the viewer's matching services, with an optional
**My services** filter that narrows the list to titles on the viewer's saved
services or free options, as the
[Find a title filter](#saved-streaming-services-and-discovery--2026-09-10)
counts them. The filter is off by default, as on Find a title.

**Why:** The user wants Watching and Recommends links in addition to Want
to watch. They chose listing every title with a My services filter, and
chose the same for the Want to watch page so all three pages match.

**Rejected alternatives:** Listing only titles the viewer can watch now, as
the Want to watch page did. Listing every title without a filter.

**Caught up — 2026-12-05:** The Watching page also lists the owner's Caught
up shows among the Watching titles, each marked Caught up on its card. The
user accepted this because both statuses mean the person is still following
the show. They rejected listing only Watching titles, and listing Caught up
shows in a separate section.

**Link layout — 2026-12-05:** The three links stack as full-width rows in
the Want to watch link's place, below the top 10 and above Friends, in the
order Want to watch, Watching, Recommends, each styled like today's Want to
watch link. The user chose this over one compact row of three links, which
would add no height.

**Link tiles — 2026-12-23:** The three links become one row of equal tiles,
each an icon above its name, in the same place and order, on the web and in
the iPhone app. They take the form of the
[title page header's tiles](interface-design.md#title-page-header--2026-12-23),
with the icons the app already uses for Want to watch, Watching, and
Recommend. Where a name doesn't fit its tile, they stack as full-width rows.
This supersedes the stacked rows above. The user found the stack crowded; with
Friends below, it reads as four similar rows and pushes activity down, and the
tiles take about half its height. The user accepted that they look like the
title page's action tiles, though these open lists.

[Watching and Recommends](want-to-watch.md#watching-and-recommends)
describes the implementation from
[issue #742](https://github.com/jubishop/screenr/issues/742).
[Issue #743](https://github.com/jubishop/screenr/issues/743) brought it to
the [iPhone app](want-to-watch.md#iphone-app).

### Ratings and written reviews — 2026-09-04

**Decision:** Support optional whole-star ratings from 1 to 5 and optional
written review text. A user can leave a rating without text, write a review
without a rating, or provide both.

**Why:** The user accepted a format that supports both quick ratings and
more detailed written opinions.

### Recommendations — 2026-09-04

**Decision:** Provide an explicit Recommend action, separate from the star
rating. A user can recommend a title to their friends without rating it or
writing a review. Ratings do not automatically become recommendations.

**Why:** The user accepted this approach so that recommending a title is a
deliberate choice, independent of a rating or written opinion.

### Find a title suggestion scope — 2026-09-07

The [Find a title suggestion decisions](title-suggestions.md) define the
initial actions, recommendation priority, lower weight for friends of
friends, and explanations beneath title images for issue #39. Second-degree
explanations use anonymous counts, with a 3:1 direct-friend weighting.

### Friends recommend view — 2026-09-04

**Decision:** Provide a dedicated "Friends recommend" view showing titles
the user's direct friends recommend, who recommends each title, and an
"Add to Want to watch" action. Apply the existing friendship and blocking
rules. This view keeps recommendations accessible after they have passed
through the activity feed.

**Why:** The user accepted a dedicated place to find friends' recommendations
that remains useful beyond the activity feed.

### Recommendation ordering and filters — 2026-09-04

**Decision:** Sort the Friends recommend view by how many of the user's
current direct friends recommend each title, highest count first. Break ties
using the most recent recommendation from those friends, newest first.
Apply the existing blocking rules to these counts and dates.

Provide a Movies/TV filter. Hide titles the user has marked Finished by
default, with a switch to show them.

**Why:** The user accepted the proposed ordering and filters; no additional
rationale was given.

**Updated — 2026-10-12:** The view sorts by the sum of recommending
friends' weights instead of a plain count. A Recommend outside the top 10
counts 1, and a
[top 10 Recommend](profile-top-ten.md#friends-recommend-uses-the-weights--2026-10-12)
counts 1.5 at #10, up to 1.95 at #1. Each recommender's rank appears beside
their name, top 10 recommenders first. The tie-break and filters are
unchanged.

**Updated — 2026-12-07:** Always hide titles the user marked
[Not interested](#not-interested--2026-12-07); the switch shows only Finished
titles.

### Profile top 10 — 2026-10-12

The [profile top 10 decisions](profile-top-ten.md) define a ranked,
member-visible list of up to 10 Recommends on each profile and its
rank-based weight in Find a title and Friends recommend, for issue #99.

### One editable review per title — 2026-09-04

**Decision:** Each person can have one review and one rating per movie or
show, and can edit them as their opinion changes. Rating and review text
remain independently optional. Users can create separate discussion posts
to start new conversations about the same title.

**Why:** The user accepted one review that can evolve over time, with
separate discussion posts for new thoughts and conversations.

**Updated — 2026-09-06:** The
[review edit decision](title-feed.md#review-edits-update-and-move-the-existing-item--2026-09-06)
defines how edits update and reorder that review's existing feed item.

### Shared conversation per person and title — 2026-09-04

**Superseded — 2026-09-06:** The
[separate contribution decision](title-feed.md#separate-items-for-later-contributions--2026-09-06)
replaces the rule that all of one person's activity on a title shares one
conversation. See that decision for the reason and tradeoff.

### Standalone movie and show pages — 2026-09-04

**Decision:** Give each movie or show its own standalone page. Show the
title details first. A show's page also includes discussions labelled for
its seasons or episodes. People views and title views use the same content.

**Updated — 2026-09-06:** The [unified title feed](title-feed.md) replaces
the presentation as separate conversations below a title. That document
owns the new layout and top-level item audience rules. A friend's reply
on an otherwise inaccessible item does not grant access to that item.

**Why:** The user wants to browse content through both people and movies or
shows, with all friends' conversations about a title available together.

### Conversation ordering on title pages — 2026-09-04

**Updated — 2026-09-06:** The
[title-feed ordering decision](title-feed.md#order-items-by-recent-visible-activity--2026-09-06)
carries forward ordering by recent visible activity for individual
top-level items. It owns the current rule and its tradeoff.

### Spoiler flags — 2026-09-04

**Decision:** Provide a simple "Contains spoilers" flag that authors can
apply to reviews, posts, and comments. Marked text stays hidden until the
reader chooses to reveal it. Do not include that text in notification
previews.

**Why:** The user accepted explicit reader control over revealing text
that its author has marked as containing spoilers.

### Spoilers in comment threads — 2026-09-04

**Decision:** A spoiler flag on a post or review covers its entire comment
thread. Revealing it opens the whole conversation for an eligible reader,
subject to the existing access and blocking rules. Reply text stays out of
notification previews. On an unmarked post or review, commenters can still
mark individual comments as containing spoilers.

**Why:** The user accepted a single reveal action for conversations whose
original post or review is marked as containing spoilers.

### Replies to comments — 2026-09-04

**Decision:** Support replies to individual comments. Display one level of
replies beneath each top-level comment. Replies to those replies remain in
the same group rather than adding more nesting. Show whom each reply
addresses.

**Why:** The user accepted grouped replies that keep conversations easy to
follow on a phone.

**Clarified — 2026-09-07:** A feed item, such as a recommendation, has direct
comments. Each direct comment can have a group of nested replies beneath it.
Use indentation and a graphical connection to show that the nested replies
address that comment. The maximum depth is one additional level beneath a
direct comment. This refines the unified feed's previous flat presentation
of all replies beneath the feed item.

**Why:** The user wants to distinguish a reply to the recommendation itself
from a reply to an individual comment in its discussion. The additional
indentation makes the relationship visible.

[Issue #32](https://github.com/jubishop/screenr/issues/32) tracks this nested
layout, composer placement, unavailable-parent handling, and the
[updated feed preview](title-feed.md#preview-three-replies-and-expand-inline--2026-09-06).

### Reply composer placement — 2026-09-07

**Decision:** Selecting Reply on a comment opens the nested reply composer
directly beneath that comment. Label it Replying to @name and provide a
Cancel action. Keep a separate general reply composer at the bottom of the
discussion for direct comments on the feed item itself.

**Why:** The user accepted this placement so that people can see where
their reply will go while writing it.

### Nested replies beneath a blocked author — 2026-09-07

**Decision:** When blocking hides a direct comment's author, retain nested
replies that the reader can otherwise access beneath a Comment unavailable
placeholder. Do not show the blocked author's name or comment text. Apply
the existing access rules to each remaining reply and its addressed-person
label. The placeholder preserves grouping; it does not grant access to a
hidden parent comment or to the feed item itself.

**Why:** The user accepted preserving the readable parts of the conversation
and their grouping. Hiding the entire nested group would also hide replies
from people the reader can still see.

### Incoming replies in an open conversation — 2026-09-05

**Decision:** When other people add comments or replies to an open
conversation, show a "New replies" button. Load them when the reader selects
it, preserving their reading position. A person's own reply appears
immediately after successful posting.

Existing access, blocking, and spoiler rules still apply. Enforcing access
changes must not depend on the reader selecting "New replies". The update
transport and timing remain implementation choices.

**Why:** The user accepted this behavior to keep the conversation from
shifting while someone reads or composes a reply.

**Updated — 2026-09-06:** The
[title-feed update rule](title-feed.md#load-incoming-activity-without-moving-the-reader--2026-09-06)
extends this behavior to incoming activity and item reordering in the
unified title feed.

### Comment removal by the conversation's author — 2026-09-04

**Decision:** Let the author of a post or review remove comments from its
conversation. When a removed comment has replies, keep those replies under
a "Comment removed" placeholder. The remaining replies continue to follow
the existing access, blocking, and spoiler rules.

**Why:** The user accepted giving the author control over their conversation
while preserving the remaining replies.

### Administrator moderation deferred — 2026-09-04

**Decision:** Defer administrator reporting and moderation for now. The
proposed Report action, private administrator review queue, administrator
content removal, and account suspensions are outside the initial release.

**Scope interpretation:** This applies to the administrator workflow just
proposed. The previously accepted author comment-removal, unfriending, and
blocking controls remain in scope.

**Why:** The user asked to skip moderation for now; no further rationale
was stated.

**Revisited — 2026-10-13:** The user chose to keep deferring moderation and
to distribute the iPhone app through TestFlight only for now. The
[App Store milestone](https://github.com/jubishop/screenr/issues/251) stays
blocked, because App Store
[guideline 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content)
requires a report action and prompt responses. Revisit after the TestFlight
release. Rejected for now: a minimal Report action that emails the owner, with
operator scripts for removal, and an in-app administrator review queue. No
reason was given.

**Superseded — 2026-11-09:** The user ended the deferral to list the iPhone
app on the App Store. The
[moderation decision](#reports-review-and-suspension--2026-11-09) replaces
this one.

### Reports, review, and suspension — 2026-11-09

**Decision:** Screenr adds administrator moderation for the
[App Store listing](ios-app.md#app-store-listing--2026-11-09), on the web and
in the iPhone app, under
[full parity](ios-app.md#full-parity-including-signup--2026-10-13):

- **Reports:** members can report posts, reviews, comments, and profiles,
  which cover the display name and photo. Each of these is content another
  member wrote or chose, which App Store
  [guideline 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content)
  requires a way to report.
- **Owner review:** reports go to an owner-only review page on the website.
  Each new report sends the owner an email and a Pushover alert, so the
  owner can act within the 24 hours Apple expects.
- **Actions:** from the review page, the owner can remove the reported
  content, suspend its author, or dismiss the report.
- **Suspension:** suspending a member ends all their sessions, refuses their
  sign-in on both clients, hides their posts, reviews, comments, and profile
  from everyone, and stops their email address from signing up again. Their
  data stays intact, and the owner can lift the suspension.
- **Filtering:** the server refuses posts, reviews, comments, and display
  names that contain a word from a blocked-word list kept in the repository,
  with a plain message on both clients. Profile photos rely on reporting and
  removal.

**Implementation:** [Issue #555](https://github.com/jubishop/screenr/issues/555)
added reports, the owner's review page with Remove and Dismiss, and the
email and Pushover alerts; see
[content reports](data-and-access.md#content-reports).
[Issue #556](https://github.com/jubishop/screenr/issues/556) added Suspend
and Lift; see [member suspension](data-and-access.md#member-suspension).
[Issue #557](https://github.com/jubishop/screenr/issues/557) added the
blocked-word filter; see [blocked words](data-and-access.md#blocked-words).

**Changed — 2026-12-27:** A command, which an agent runs from the owner's Mac,
replaces the review page, since the page goes with the web app. It lists open
reports and suspended members and has the same actions. The owner reads each
report's details on a private page on their Mac, deleted within a day, and
picks each action, while the agent sees only IDs, kinds, reasons, times, and
states. That keeps members' words out of model input, which the privacy policy
doesn't disclose, and keeps text a member wrote from steering an agent. The
alerts name the command. The website's page stayed until the web app's removal
deleted it.

The user chose the command because guideline 1.2 needs timely action on
reports, so a replacement must work before the page goes, and the iPhone app
has no counterpart. Rejected: an owner-only iPhone screen, which would add a
screen, its tests, and an app release for something rarely used, and keeping
one signed-in web page, which would keep web sign-in and sessions alive.
[Issue #1126](https://github.com/jubishop/screenr/issues/1126) added it; see
[the reports command](data-and-access.md#the-reports-command).

**Why:** The user wants Screenr on the App Store ("first we have to get it
released in the app store", 2026-11-08), and guideline 1.2 requires
reporting, filtering, blocking, and timely action on reports. Blocking
already exists. The user chose the review page with an email and a Pushover
alert for each report. The user accepted the recommendations for suspension
and the blocked-word filter.

**Rejected alternatives:**

- Ejecting a member by deleting their account. That can't be undone, and any
  member could invite the same email address again.
- Screening profile photos with Apple's SensitiveContentAnalysis. It runs
  only for people who turned on Sensitive Content Warning, and the web has
  no equivalent.
- No filter beyond the invite-only circle, which risks a guideline 1.2
  rejection.

### Discussions without an attached title — 2026-09-04

**Decision:** Let users start discussion posts without attaching a movie or
show. Reviews and Recommend actions still belong to a specific title. All
discussion posts follow the existing author-and-direct-friends audience
rules, whether or not they have a title attached.

**Why:** The user accepted general discussions so that friends can ask for
suggestions, such as "Any good comedies for tonight?"

**Updated — 2026-10-12:** Create title-less posts from a compact Start a
conversation button on the Your circle heading row, which opens the same
composer as title pages. Posts created there have no title. They appear in
the friends feed for the author's current friends and on the author's
profile, under the usual audience rules; title pages show only posts about
that title. A title-less post's permalink and notification links open the
friends feed at that post (`/?item=<id>`), because it has no title page. The
user chose this for [issue #103](https://github.com/jubishop/screenr/issues/103)
over a single composer with an optional title picker.

**Implementation note:** [Discussion posts without a title](title-feed.md#discussion-posts-without-a-title)
describes the shipped behavior.

### Season and episode discussion labels — 2026-09-04

**Decision:** Let TV discussion posts optionally identify a season or
episode, using a label such as "Season 2, Episode 4." Show that label before
the reader reveals spoiler content. For TV, reviews, ratings, and watch
tracking remain at show level.

**Why:** The user accepted these labels so friends can tell what part of a
show a conversation covers before revealing spoilers.

**Updated — 2026-10-12:** On a TV title page, the discussion post composer
offers optional Season and Episode pickers filled from TMDB's season and
episode lists. The label reads "Season 2" or "Season 2, Episode 4"; episode
names may appear in the picker but not in the label. Labels apply only to TV
discussion posts, not replies, reviews, or statuses. When TMDB's season data
is unavailable, the post can still be created without a label. The user chose
TMDB pickers for [issue #103](https://github.com/jubishop/screenr/issues/103)
over free text, for consistent labels.

**Implementation note:** [Season and episode labels](title-feed.md#season-and-episode-labels)
describes the shipped behavior. The pickers leave out TMDB's Specials
(season 0), which has no "Season N" label.

### Mentions — 2026-11-12

**Decision:** Members can mention friends with `@` and titles with `#`
everywhere they write: title comments, replies, posts without a title, and
reviews, on the web and in the iPhone app. Typing either symbol opens
suggestions that narrow as the member types. Text becomes a mention only
when picked from the suggestions, so "my #1 show" stays plain.

- **Friends:** `@` suggests the writer's friends who can read the
  conversation. On the writer's own content that is all their friends; in a
  friend's conversation it is only those who are also that friend's friends.
  A mention shows the friend's display name and opens their profile. It
  notifies them through the bell, activity email, and iPhone push under a
  new Mentions push setting that starts on. A comment or reply that already
  notifies that person sends one notification, not two.
- **Titles:** `#` suggests only titles the writer has interacted with:
  given any watch status, including Want to watch, rated or reviewed,
  recommended, put in their top 10, or commented or posted about. They are
  listed most recent first, with no catalog search while typing. A mention
  shows the title's name and opens its page. The mentioned title's page also
  shows a compact mentioned-in card, such as "Maya mentioned Severance in a
  post", with a short excerpt, which opens the original where it lives, so
  each discussion stays in one place.

**Why:** The user wants to mention friends and the titles they've interacted
with while writing. The user accepted each recommendation offered during the
interview, except that a title mention also appears on the mentioned title's
page instead of being only a link; no further reason was given for that
choice.

**Rejected:** mentions only in comments and replies, or everywhere except
reviews; suggesting all friends, or also people in the thread who aren't the
writer's friends; mentions that notify no one, or push under the existing
comment and reply settings; `+` or `!` for titles; catalog titles after the
writer's own; title mentions that are only links; and showing the whole
entry on the mentioned title's page with one shared discussion, whether for
every mention or only top-level ones.

[Issue #666](https://github.com/jubishop/screenr/issues/666) tracks friend
mentions, and [issue #667](https://github.com/jubishop/screenr/issues/667)
tracks title mentions and their cards.

**Implementation:** issue #666 built friend mentions and issue #667 title
mentions; see [mentions](title-feed.md#mentions) for the composers,
storage, and text, [mentioned-in cards](title-feed.md#mentioned-in-cards)
for the cards on a mentioned title's page, and
[mention notifications](notifications.md#mentions) for the bell, email, and
push.

### Finding and adding friends — 2026-09-04

**Decision:** At launch, support shareable profile links, exact-username
search, and a friend-request action on people commenting in mutual friends'
threads. Each route uses the existing request-and-acceptance process and
respects blocking. Opening a profile link does not establish a friendship.

**Why:** The user accepted these ways to connect with people they know and
people they encounter in mutual friends' conversations, within the agreed
mutual-friendship model.

**Update — 2026-09-07:** [Issue #36](https://github.com/jubishop/screenr/issues/36)
adds access to any user's accepted friends from their profile to help with
friend discovery. Friend lists require sign-in and link to each person's
profile. Pending requests stay private. Blocking hides the blocked profile
and filters blocked people from other profiles' lists in either direction.
The list and its count include only people visible to the viewer.

**Update — 2026-09-08:** [Issue #63](https://github.com/jubishop/screenr/issues/63)
adds **People you may know** to `/people`, with each suggested person's
display name, username, profile link, named mutual friends, and a friend-request
action. This makes it easier to find people the viewer may want to add.
It is an explicit exception to the earlier restriction on named
second-degree discovery; it does not grant access to their private activity.

Suggestions require two current accepted friendships. Exclude the viewer,
existing friends, and pending requests in either direction. Blocks in either
direction exclude a candidate or a mutual-friend path. List each candidate
once with all eligible mutual friends. Use the existing request-and-acceptance
process; no friendship is created by viewing a suggestion.

### Profile visibility before friendship — 2026-09-04

**Decision:** Require sign-in before showing a profile, including through
shared profile links. Signed-in users who are not accepted friends see
the person's display name, username, photo, and friend-request button,
subject to the existing blocking rules. The 2026-09-07 friend-discovery
update above adds accepted friend lists to this profile information.

Watch activity, ratings, reviews, and recommendations are visible to their
owner and the owner's current accepted friends. Viewing a profile or having
a pending friend request does not grant access to that content.

**Clarified — 2026-09-07:** The
[anonymous suggestion-count decision](title-suggestions.md#anonymous-friends-of-friends-explanations--2026-09-07)
defines a limited exception for aggregate second-degree activity in Find a
title. It does not expand profile or activity-entry access.

**Updated — 2026-10-12:** Signed-in members who are not friends also see
the person's
[profile top 10](profile-top-ten.md#visible-to-every-signed-in-member--2026-10-12).
Its Recommend entries and all other activity stay friends-only.

**Why:** The user accepted a minimal profile for finding friends while
keeping viewing activity and opinions within accepted friendships.

### Friends feed — 2026-09-04

**Decision:** Automatically include watch-status changes and ratings in the
friends feed, alongside reviews, recommendations, and discussion posts.
Apply the existing content audience and blocking rules.

**Updated — 2026-09-06:** The [shared feed decisions](title-feed.md) define
interactive entries, recent-visible-activity ordering, and inline replies
across the friends, title, and profile feeds. Recommend and Want to watch
have separate entries and reply groups, replacing aggregation of all of a
person's title activity. This does not change the earlier grouping rule
for other future features: changes saved together by one person for a
title form one update, such as finishing and rating a movie together.
Implementing those features is outside issue #5.

**Updated — 2026-11-08:** The
[combined title actions decision](title-feed.md#combine-one-persons-close-together-title-actions--2026-11-08)
applies this grouping rule: one person's structured entries for a title
whose actions fall within 24 hours show as one card.

**Why:** The user initially accepted automatic activity updates. The newer
decisions make each contribution independently discussable in every feed.

### Notifications — 2026-09-04

The [notification decisions](notifications.md) define the alert triggers,
in-app and opt-in email delivery, the bell panel, explicit read state, and
grouped activity email timing.

### First-release success and measurement — 2026-09-05

**Decision:** Judge the first release by whether the initial group keeps
returning, chooses things to watch through friends' recommendations, and
keeps conversations going. Determine relative success by looking directly
at usage telemetry. Do not assess this through user surveys.

**Why:** The user agreed with these success criteria but finds surveys
annoying and prefers observing usage directly. This replaces the proposed
plan to ask the group about its experience after a few weeks.

Event definitions, recommendation attribution, and reporting tools remain
open. Measurement must distinguish observed app actions from
inferences about recommendation influence or viewing outside the app.

### Initial usage measures — 2026-09-05

**Decision:** Start with three usage measures:

- Members who return each week.
- Titles saved from friends' recommendations and subsequently marked
  Watching, Caught up, or Finished.
- Conversations involving at least two people, including repeat
  participation.

**Why:** The user accepted these measures for the agreed success criteria
of repeat use, choosing titles through friends, and sustained conversation.

**Updated — 2026-10-12:** The [usage telemetry decisions](usage-telemetry.md)
define storage, measure definitions, attribution, and reporting.

### Movie and TV catalog source — 2026-09-05

**Decision:** Use The Movie Database (TMDB) for the movie and TV catalog,
including title search, details, images, and season or episode metadata.

**Why:** The user accepted one service covering the movie and TV entities
Screenr needs. See TMDB's [search and details guide](https://developer.themoviedb.org/docs/search-and-query-for-details)
and [supported detail entities](https://developer.themoviedb.org/docs/append-to-response).

**Service conditions:** TMDB's developer API is free for non-commercial use
with attribution. Commercial use requires a commercial license. TMDB defines
a commercial project by whether its primary purpose is to create revenue
for its owner. Its attribution rules require an approved logo and notice in
an About or Credits section. See the [TMDB FAQ](https://developer.themoviedb.org/docs/faq),
checked on 2026-09-05.

### At-home title availability — 2026-09-07

The [title availability decisions](title-availability.md) define the
accepted US scope, TMDB data source, cache behavior, and title-page display
for [issue #7](https://github.com/jubishop/screenr/issues/7). The
[2026-09-08 scope decision](title-availability.md#subscription-and-free-viewing-only--2026-09-08)
defines Subs and Free as the two sections, combines both free offer types,
and excludes rental and purchase offers. The
[service grouping decision](title-availability.md#group-services-within-each-viewing-category--2026-09-08)
deduplicates services within each section. The
[current implementation](title-availability.md#current-implementation) uses
a complete US provider registry, introduced in
[issue #62](https://github.com/jubishop/screenr/issues/62). The
[service-name-only decision](title-availability.md#service-names-only-in-the-ui--2026-09-10)
supersedes its reseller notes as part of issue #93.

### Saved streaming services and discovery — 2026-09-10

**Decision:** Let each member save their streaming services. On Find a title,
mark titles that match those services and provide an optional **My services**
filter for both catalog results and circle suggestions. Leave the filter off
by default so every otherwise eligible title remains available. Preserve
catalog order and the accepted social ranking within the selected results.
Include reported free and ad-supported US options automatically, even if
the member has not selected those services. The filter therefore means a
saved service or a free option, matching Watch together's access rule.
The [Watch together service decision](watch-together.md#streaming-services-from-either-participant--2026-09-10)
defines how a pair's services affect their shared choices.
Implementation is tracked in [issue #93](https://github.com/jubishop/screenr/issues/93).

**Why:** The user accepted marking matches and offering an optional filter,
so members can still find any title to discuss or save. The user also
accepted including free options automatically in the filter.

**Tradeoff:** Saving services does not automatically hide other titles from
Find a title. Members choose when to narrow the results.

**Updated — 2026-12-23:** The text under My services says what the list
shows now: "Showing all titles." while it is off, and while it is on,
"Showing only titles that are free or on your saved services.", or "Showing
only titles on your saved services." when free services don't count. The
user said the earlier text made no sense: it read the same on or off and
never said that the switch filters anything. They rejected removing the
text, and also saying that other free services aren't counted.

The [optional free services decision](#optional-free-services--2026-12-04)
lets a member stop counting free options automatically. The
[upcoming shows decision](title-availability.md#upcoming-shows-count-on-their-networks-service--2026-12-07)
counts a show that has not premiered on its network's service.

### Optional free services — 2026-12-04

**Decision:** Add a saved, private setting to the member's streaming
services that turns off counting free and ad-supported options
automatically. It applies everywhere free options count toward what the
viewer can watch: Find a title's My services filter, Want to watch pages,
and Watch together. With it off, a service the member saved still counts
whether its offer for a title is a subscription or free, so a member can
keep an ad-free library service such as Kanopy while dropping Tubi.
Title pages keep showing their Free section.

**Why:** The user doesn't want ads. They chose one saved setting over a
toggle on Find a title alone, and chose to keep saved free services
counting.

**Rejected alternatives:** A switch beside My services that affects only
Find a title. Dropping every free offer, including saved services'.

Implementation is tracked in [issue #731](https://github.com/jubishop/screenr/issues/731).

### Streaming service selection level — 2026-09-10

**Decision:** Members select service names, using the existing
[service identity boundary](title-availability.md#service-identity-boundary--2026-09-08).
Do not ask for specific subscription plans or reseller channels. A selected
service also matches its grouped channels. Keep notes naming the service
carrying a title, such as "On AMC+" or "Free on Tubi". Show only the broad
service identity throughout the UI, following the
[service-name-only decision](title-availability.md#service-names-only-in-the-ui--2026-09-10).
Do not show specific plans or reseller routes on any page.

**Why:** The user accepted service-level selection consistent with the
existing title-page grouping, then clarified that service notes should
remain visible using the broader identities everywhere. This supersedes
the initial proposal to retain channel notes alongside matches.

**Tradeoff:** A match identifies a service, not a verified entitlement for
the member's specific subscription plan or purchase route.

### Member API — 2026-12-16

**Decision:** Members can use a personal API key to read and write, through
a versioned API with pagination and date filters, everything they can in the
apps apart from account control. [Member API](member-api.md) holds the
decisions.

**Why:** It is the owner's request.

### For you recommendations — 2026-12-21

**Decision:** A member's own AI agent can recommend titles to them through the
[member API](member-api.md), shown in a For you tab in Find a title. The agent
may recommend any title, including ones nobody in the member's circle has
marked, and only the member sees them.
[For you recommendations](for-you.md) holds the decisions.

**Why:** It is the owner's request. It publishes nothing and surfaces no
people, so [global discovery](#product-social-scope--2026-09-04) stays out of
scope.

### Non-commercial scope — 2026-09-05

**Decision:** Treat Screenr as a non-commercial experiment for now, focused
on usefulness to the user's circle, with no ads or paid features. Plan to
use TMDB's developer API for this scope and meet its attribution requirements.
Revisit the TMDB license if the project's purpose changes to generating
revenue.

**Why:** The user accepted establishing whether people keep using Screenr
before choosing a business model.

### Hetzner and self-hosted services — 2026-09-05

**Decision:** Use a Hetzner VPS and operate Screenr's core application,
database, authentication, background work, and usage telemetry ourselves.
Build the required application functionality using suitable software
components rather than making managed application, database, or
authentication services the default.

**Why:** The user prefers to provide the software ourselves and use Hetzner
for the underlying VPS. This replaces the proposed managed-services approach.

**Updated — 2026-12-21:** The VPS is now Synteq's, as the
[hosting layout](application-stack.md#initial-hosting-layout--2026-09-05)
records. Screenr still operates everything on it itself.

The existing TMDB catalog and Google sign-in choices remain in place.
The [application stack](application-stack.md) and
[initial single-server layout](application-stack.md#initial-hosting-layout--2026-09-05)
are selected. Initially use the existing shared VPS; the
[deployment guide](deployment.md) records the deployment and backup setup.
The outbound email delivery boundary is defined below.

### External email relay — 2026-09-05

**Decision:** Use an external email relay for outbound delivery while
self-hosting Screenr's core services. Screenr owns the login-code and
notification logic, including when to send email and what it contains.
Use Resend under the relay-provider decision below.

**Why:** The user accepted using a relay to handle email delivery without
operating our own mail server. This is an explicit exception to the
self-hosting preference, alongside the existing catalog and Google sign-in
integrations.

### Email relay provider — 2026-09-05

**Decision:** Reuse the existing Resend account on its free plan for
Screenr's login codes and, when implemented, enabled email alerts.

**Why:** The user accepted reusing the existing service while avoiding new
costs. If its limits become a problem, decide how to proceed at that time.

Implemented in [#92](https://github.com/jubishop/screenr/issues/92): the
email worker sends opt-in [activity email](notifications.md#activity-email)
through the same Resend account.

Configure a verified sender domain for Screenr. Keep sending credentials
private and use only the permissions required to send email. The application
must handle delivery errors and provider limits without silently upgrading
the account or losing queued messages.

### First development milestone — 2026-09-05

**Decision:** Build the first working milestone around this complete
experience: two invited people sign in and become accepted friends; one
finds and recommends a movie or show; the other sees it in the friends feed
and on the standalone title page, saves it to Want to watch, and replies in
the shared conversation. Unfriending and blocking enforce the previously
agreed access rules.

**Why:** The user accepted this milestone so Screenr's core experience can
be tried early. The remaining agreed features follow in later development
milestones before the first release; this does not reduce the release scope.

**Updated — 2026-10-12:** There is no separate first-release gate; see
[No release gate](#no-release-gate--2026-10-12).

[GitHub issue #1](https://github.com/jubishop/screenr/issues/1) owns the
implementation work and acceptance criteria.

### First milestone includes live deployment — 2026-09-05

**Decision:** Include a live Hetzner deployment in the first development
milestone, alongside the repeatable local setup and automated checks.

**Why:** The user confirmed that issue #1 should include live deployment.
No further reason was stated.

Use the existing shared VPS under the revised
[hosting decision](application-stack.md#initial-hosting-layout--2026-09-05),
which also records the user's preference to avoid new costs until measured
limits require a decision. The public hostname is selected below; use the
Resend relay selected above.

The [release workflow](development-workflow.md#main-branch-delivery)
requires a pull request for production code, deploys each validated push to
`main`, and allows nonfunctional changes to skip deployment.

### Public hostname — 2026-09-06

**Decision:** Move the live application to `screenr.club`.

**Why:** In [issue #9](https://github.com/jubishop/screenr/issues/9), the user
requested the move and confirmed that they had registered the domain with
Cloudflare. This supersedes the 2026-09-05 choice of `screenr.jubishop.com`.

The move kept the existing VPS and preserves old shared links through the
[old hostname redirect](deployment.md#old-hostname-redirect). It finished when
issue #9 closed on 2026-09-07; the completed
[cutover procedure](archive/domain-cutover.md) is archived.

## Open decisions

None. Deployment configuration and the backup schedule were chosen during
implementation and are recorded in the [deployment guide](deployment.md).
Backup retention follows the accepted
[backup storage decision](deployment.md#backup-storage-warning).
