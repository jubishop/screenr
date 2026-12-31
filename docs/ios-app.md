---
status: current
---

# Native iPhone app

Screenr will have a native iPhone app written in Swift and SwiftUI. It
targets iOS 27 only and uses that release's APIs freely; it does not support
earlier iOS versions. It keeps third-party dependencies to a minimum.
[PodHaven](https://github.com/jubishop/podhaven) is the model for its
architecture and guidance where they fit.

It has been Screenr's only interface since the web app's
[removal](product-brief.md#iphone-only-without-a-web-app--2026-12-27), which
these decisions from before it mention.

This page records the accepted decisions from the planning interview on
2026-10-13. [Issue #206](https://github.com/jubishop/screenr/issues/206) tracks
the implementation through its phase sub-issues.

## Starting constraints — 2026-10-13

The user set these constraints when they proposed the app:

- **Language and UI:** native, modern Swift with SwiftUI. Target iOS 27
  only, with no backward compatibility.
- **Dependencies:** limit third-party dependencies where reasonable and
  build features in house.
- **Push notifications:** Screenr's notifications become real push
  notifications on the iPhone.
- **Top 10:** drag reordering of the top 10, which the web app offers only
  on desktop, works natively on the phone.
- **Error reporting and logs:** set up Sentry plus logging and telemetry.
- **Model app:** mirror PodHaven's design and guidance where they fit.
- **No Xcode:** no SwiftUI preview code, and no need to open Xcode.
  Development uses the Simulator from the command line, and builds go to
  TestFlight through command-line tooling.

PodHaven requires `#Preview` coverage for every UI change. Screenr's app
diverges from it on purpose.

## Accepted decisions

### Full parity, including signup — 2026-10-13

**Decision:** The app covers every member feature of the web app:

- The four tabs: Your circle, Find a title, Friends, and Account.
- Title pages, with discussion.
- Notifications.
- Invitations.
- Profile photos.
- Settings.
- The top 10.

It also handles joining. An invitation link opens the app when it is
installed, and a new member completes sign-in and first-time setup inside
the app.

**Why:** The user chose this over keeping signup on the web. They did not
give a further reason. Bringing friend groups in through invitation links is
central to Screenr ([launch platform](product-brief.md#launch-platform--2026-09-04)).

**Rejected alternatives:**

- Native member features, with signup kept on the web.
- A read-mostly first version that sends some actions to the web.

**Consequence:** The server must accept an invitation token through the
API, not only through the `screenr-invite` browser cookie
([invitation tokens](data-and-access.md#invitation-tokens)). Invitation links
must also open the app as universal links.

**Implementation:** The app keeps an opened link's token in the Keychain until
setup succeeds. A code request answers the same whether or not the invitation
counts, so the app checks each link with `GET /api/auth/invitation`, which
answers only whether it is available, and shows a notice for one that is not.
Setup starts from `setup-details` and sends the token to `setup`, which makes
the new member the inviter's friend
([issue #228](https://github.com/jubishop/screenr/issues/228); see
[invitations and setup](../ios/README.md#invitations-and-setup)).

### Monorepo under `ios/` — 2026-10-13

**Decision:** The app lives in this repository under `ios/`. Its issues go in
`jubishop/screenr`, alongside the web app's.

**Why:** The user accepted the recommended layout. Screenr is one product,
so this gives it:

- One place for product decisions.
- One issue tracker, which `AGENTS.md` already requires.
- Server code that agents can read while building the client.
- Server and client changes that can share a change.

The repository is public, so GitHub's macOS runners for iOS CI cost
nothing.

**Rejected alternative:** A separate `screenr-ios` repository like
PodHaven. It would keep Swift tooling apart from Node tooling. The cost
would be product decisions held in another repository, cross-repository
issues, and two checkouts.

**Consequences:**

- iOS CI runs as a separate job on a macOS runner, filtered by path.
- `AGENTS.md` and `bin/check` gain iOS sections.

**Updated — 2026-10-14:** There is no iOS CI. iOS checks run locally before
each push; see
[local iOS checks](#local-ios-checks-instead-of-ios-ci--2026-10-14).

### Email code, Sign in with Apple, and Google — 2026-10-13

**Decision:** The app offers three sign-in methods: the email one-time code,
Sign in with Apple, and Google. They follow the same invite-only rules and
the [one-account rule](product-brief.md#one-account-across-sign-in-methods--2026-09-05)
as the web.

- **Sign in with Apple** uses the native AuthenticationServices button. The
  server verifies Apple's ID token through Better Auth's Apple provider.
- **Google** runs through `ASWebAuthenticationSession`, so the app adds no
  Google SDK.

**Why:** The user accepted the recommendation. It keeps parity with the
web's Google sign-in and adds the native one-tap option.
[App Store guideline 4.8](https://developer.apple.com/app-store/review/guidelines/#login-services)
requires Sign in with Apple, or an equivalent private option, whenever an app
offers Google sign-in. TestFlight's external beta review applies the same
guideline.

**Rejected alternatives:**

- Email code and Sign in with Apple, without Google.
- Email code only.

**Consequence:** Apple's Hide My Email gives an account a relay address.
Activity and code emails reach that address only when Screenr's sending
domain is registered with Apple's private email relay service.

**Implementation note:** [Issue #226](https://github.com/jubishop/screenr/issues/226)
built the sign-in screen. Google's page opens in SwiftUI's web authentication
session, which shares Safari's Google sign-in, and the app redeems the code
with PKCE itself. UI tests replace Apple's sheet and Google's page with stub
credentials that the fixture API checks. The
[iPhone app guide](../ios/README.md#sign-in) describes the pieces.

### Sign in with Apple stays on iPhone — 2026-10-13

**Decision:** Only the iPhone app offers Sign in with Apple. The web app keeps
the email code and Google. A member who joined with Apple signs in on the web
with an email code sent to their account's address. When that address is a
Hide My Email relay, the code still reaches them.

**Why:** The user chose to keep Apple permanently iPhone-only. They did not
give a reason.

**Rejected alternatives:**

- Adding web Apple sign-in later.
- Launching it on both clients together.

**Moot — 2026-12-27:** the web app is
[gone](product-brief.md#iphone-only-without-a-web-app--2026-12-27), so every
sign-in happens on the iPhone.

### Bearer sessions in the Keychain — 2026-10-13

**Decision:** The server turns on Better Auth's bearer plugin.

- **Storing the token:** after sign-in, the app stores the session token in
  the Keychain.
- **Sending the token:** the app sends `Authorization: Bearer <token>` on
  every request, including profile photo fetches.
- **Origin check:** the `/api/screenr` dispatcher skips its POST `Origin`
  check for requests that carry a bearer token. A browser never adds that
  header on its own, so cross-site request forgery does not apply to them.
  Cookie requests keep the check.
- **Session lifetime:** sessions are the same Postgres rows the web uses,
  with the same 30-day lifetime and sign-out behavior.

**Why:** The user accepted the recommendation. The credential belongs in
the Keychain, and the native client should not pose as the browser.

**Rejected alternative:** A URLSession cookie jar that sends a fixed `Origin`
header. It needs no server change, but it keeps the credential in the app's
cookie storage.

**Updated — 2026-12-27:** With the web app
[gone](product-brief.md#iphone-only-without-a-web-app--2026-12-27), the token is
the only way to sign in: the server accepts no session cookie, so the `Origin`
check went too ([sessions](data-and-access.md#native-client-sessions)).

### Reuse the screen and action API — 2026-10-13

**Decision:** The app calls the same [API actions](data-and-access.md#api-actions)
as the web:

- **Reading:** `GET /api/screenr/screen?path=…` returns the view model for a
  member route. `search`, `seasons`, `episodes`, and `notifications`
  provide the rest.
- **Saving:** the existing POST actions.

The app's navigation destinations correspond one-to-one with member paths.

**Why:** The user accepted the recommendation. The server keeps one
implementation of access rules and page composition. Universal links map
directly onto app destinations.

**Rejected alternatives:**

- A separate native resource API, which duplicates composition and access
  checks.
- Reusing the existing API at first and splitting off native endpoints later.

**Consequence:** Shipped app builds depend on screen payloads, so changes
driven by the web must stay compatible with them.

**Implementation note:** [Issue #225](https://github.com/jubishop/screenr/issues/225)
built ScreenrKit's client, session store, and models. The
[ScreenrKit API](../ios/README.md#screenrkit-api) section describes the
request functions, headers, ETag cache, typed errors, and the fixture API
that UI tests launch against.

### Hand-written models checked against server fixtures — 2026-10-13

**Decision:** The app's API models are hand-written Swift `Codable` types.

- **Writing fixtures:** server tests write real responses for each screen
  route and POST action into checked-in JSON fixtures under `ios/`.
- **Checking fixtures:** Swift tests decode every fixture.
- **Effect on changes:** a server change that alters a payload changes its
  fixtures in the same commit. The iOS checks fail when the app cannot
  decode the result; since 2026-10-14 they
  [run locally](#local-ios-checks-instead-of-ios-ci--2026-10-14), not in CI.

**Why:** The user accepted the recommendation. It needs no generator or
dependency, and payload drift appears in review as a fixture diff.

**Rejected alternatives:**

- Generating Swift from the TypeScript types. TypeScript 7's native compiler
  changed the compiler API such a generator would depend on, and generic and
  `Pick` types map poorly.
- A JSON Schema source of truth that generates both TypeScript and Swift.
  It would need a large server refactor.

### Additive payloads and a minimum build — 2026-10-13

**Decision:** The server stays compatible with shipped app builds:

- **Additive changes:** payload changes are additive by default. New fields
  are optional in Swift. New enum cases decode to an `unknown` fallback
  instead of failing the whole response.
- **Client header:** every app request sends
  `Screenr-Client: ios/<version>/<build>`.
- **Minimum build:** when a breaking change is unavoidable, the server raises
  a minimum supported build. It answers older builds with HTTP 426. The app
  then shows a required-update screen that links to TestFlight or the App
  Store.

**Why:** The user accepted the recommendation. The web deploys continuously
while app builds lag, so a breaking payload change would otherwise break
installed apps.

**Rejected alternatives:**

- Versioned API paths, which keep parallel payload shapes and access logic.
- No compatibility promise, relying on TestFlight auto-update.

**Updated — 2026-11-09:** The owner can also raise the minimum build without
a breaking change. They raised it to build 5 that day for data at risk on
older builds ([issue #554](https://github.com/jubishop/screenr/issues/554)).

**Updated — 2026-12-08:** The owner raised the minimum to build 7, again
without a breaking change, to require the
[terms agreement](data-and-access.md#terms-agreement)
([issue #707](https://github.com/jubishop/screenr/issues/707)). The
[minimum build](data-and-access.md#changes-that-app-builds-depend-on)
records the current value and why.

### Same live-update polling as the web — 2026-10-13

**Decision:** The app follows the web's
[refresh behavior](data-and-access.md#write-lock-and-refresh-behavior):

- **Polling:** while the app is active, it polls the visible screen every
  three seconds and sends its ETag. It stops polling in the background.
- **Other refreshes:** it also refreshes when it returns to the foreground,
  when a push notification arrives, and on pull-to-refresh.
- **Incoming activity:** it shows the same "New activity" and "New replies"
  controls without moving the reader.

The web app is
[gone](product-brief.md#iphone-only-without-a-web-app--2026-12-27), and the app
keeps this behavior.

**Implementation note:** ScreenrKit's `ScreenModel` polls each visible
screen, and a feed's `AcceptedActivity` and `FeedLayout` hold other people's
new activity behind the shell's New activity control. Showing it keeps an open
composer, or else the entry at the top of the screen, where it is; the
[conversations](../ios/README.md#conversations) section describes how. Each read
also has a ten-second deadline and rules for passing and permanent errors. The
[app shell](../ios/README.md#polling) section describes them.

**Why:** The user accepted the recommendation. It needs no new server
infrastructure, and it keeps the incoming-activity behavior already accepted
for the web.

**Rejected alternatives:**

- Refreshing only on push notifications, on returning to the foreground,
  and on pull-to-refresh.
- A server-sent events stream.

### Push every notification immediately — 2026-10-13

**Decision:** Every notification the bell receives also becomes an iPhone push
notification as soon as it is created. That covers friend requests, friend
acceptances, comments on the member's entries, and replies to their comments.

- **Shared rules:** pushes use the
  [notification triggers](notifications.md#notification-triggers--2026-09-04)
  and the same access, blocking, and spoiler rules as the bell.
- **Default:** a device receives pushes once its member allows notifications
  in iOS.
- **Per-kind settings:** Account in the app lets the member turn each of the
  four kinds on or off.
- **Activity email:** it stays separate and opt-in, with its existing timing.

**Why:** The user accepted the recommendation.

**Rejected alternatives:**

- The same pushes controlled only by iOS Settings.
- A 10-minute batched summary like the activity email.

**Updated — 2026-11-09:** The
[friend activity notifications decision](notifications.md#friend-activity-notifications--2026-11-09)
adds a fifth kind with its own Friend activity setting. Its pushes wait about
two minutes, so a card's close-together actions arrive as one alert; the
other kinds are still pushed as they are created
([issue #648](https://github.com/jubishop/screenr/issues/648)).

**Updated — 2026-11-12:** The
[mentions decision](product-brief.md#mentions--2026-11-12) adds a sixth kind
with its own Mentions setting, pushed as it is created
([issue #666](https://github.com/jubishop/screenr/issues/666)).

**Updated — 2026-12-21:** The
[For you decision](for-you.md#a-count-and-one-notification-per-batch) adds a
seventh kind, [new recommendations](notifications.md#new-recommendations),
with its own setting. Its pushes wait about two minutes, as friend activity's
do ([issue #940](https://github.com/jubishop/screenr/issues/940)).

**Updated — 2026-12-23:** The
[Our picks decision](watch-together.md#our-picks--2026-12-23) adds an eighth
kind, a title a friend [saved to watch together](notifications.md#our-picks),
with its own setting, pushed as it is created
([issue #1001](https://github.com/jubishop/screenr/issues/1001)).

### The extension fetches push content — 2026-10-13

**Decision:** A push's APNs payload carries only the notification ID, a
generic fallback alert ("New activity on Screenr"), and `mutable-content`.

A Notification Service Extension then builds the visible alert:

1. It reads the session from the shared Keychain access group and fetches
   that notification from the API, which applies access rules at display
   time.
2. It rewrites the push as a Communication Notification. The alert shows the
   sender's avatar and name, the action (for example, "Maya replied"), and a
   short excerpt. The excerpt is hidden when the comment is marked as a
   spoiler.
3. The worker sends only notifications that are visible when it sends them.
   If one stops being visible before display, for example after blocking or
   unfriending, the extension shows the generic fallback instead of details.
   Removing the alert entirely needs Apple's notification filtering
   entitlement, which Apple grants by request.

**Why:** The user accepted the recommendation. Comment text never passes
through Apple's push service. The display respects access changes made after
the push was sent, and the sender's avatar uses native iOS presentation.

**Rejected alternatives:**

- The actor's name and an excerpt in the APNs payload.
- The actor's name only, with no extension.

**Consequence:** The API needs a single-notification read that the extension
can call. The app and the extension share a Keychain access group and an
app group.

**Implementation note:** [Issue #244](https://github.com/jubishop/screenr/issues/244)
adds the `ScreenrNotificationService` extension. iOS shows a direct
message's sender in place of the alert's title and subtitle, so the body
leads with the action: "Ben Ortiz" above "Replied to your comment about
Harbor Lights: Did you see the end?", or "… Contains spoilers." for a
spoiler. A failed read, a hidden notification, or iOS's time running out
before the read finishes keeps the generic alert; a photo that does not
load in time leaves only the avatar out. See
[push content](../ios/README.md#push-content).

### In-house APNs delivery from the worker — 2026-10-13

**Decision:** The existing `screenr-worker` sends pushes directly to APNs:

- **Transport:** Node's built-in `http2` module.
- **Signing:** a provider JWT (ES256), signed with Node's `crypto` module from
  an App Store Connect `.p8` key.
- **Device records:** a `push_device` table stores each device's token, APNs
  environment, and app build.
- **Registration:** a `push-device` action registers and removes devices.
  Signing out removes the device.
- **Stale tokens:** APNs status 410 deletes the token.
- **Jobs:** push jobs follow the activity email job pattern.

**Why:** The user accepted the recommendation. The protocol is small enough
to own, and it adds no runtime dependency.

**Rejected alternatives:**

- An npm APNs library.
- A hosted push service such as OneSignal or Firebase. It would add an SDK
  to the app and share device and notification data with a third party.

### Notification actions — 2026-10-13

**Decision:** Members can act on a push notification without opening the
app:

- **Friend requests:** the notification has Accept and Decline actions.
  They match the bell's inline buttons and mark the notification read in the
  same way.
- **Comments and replies:** the notification has an inline Reply text field,
  which posts a reply in that thread. The app also marks the notification
  read, since replying shows the member has seen it.
- **Tapping:** opens the notification's item and marks it read, as selecting
  it in the bell does.
- **Grouping:** notifications are grouped by conversation.

**Why:** The user accepted the recommendation.

**Rejected alternatives:**

- Accept and Decline only.
- Tapping only, with no actions.

### Unread badge kept in sync — 2026-10-13

**Decision:** The app icon badge shows the member's unread notification
count, which stops at 100
([cap](notifications.md#unread-count-capped-at-100--2026-11-09)).

- **New pushes:** each push carries the current count.
- **Read elsewhere:** when read state changes anywhere, the worker sends a
  badge-only push with the new count to the member's devices. Read state
  changes when the member selects a notification, uses Mark all as read, or
  accepts or declines a friend request, on any client.

**Why:** The user accepted the recommendation, so the icon does not show a
stale count after reading on another device.

**Rejected alternatives:**

- A badge that updates only with new pushes and when the app opens.
- No badge.

### Universal links for member routes and invitations — 2026-10-13

**Decision:** `https://screenr.club/.well-known/apple-app-site-association`
claims these paths:

- Every member route: `/` with an `item`, `/search`, `/titles/*`,
  `/filmography/*`, `/people/*`, `/invites`, `/account`, `/watch-together`,
  `/conversations/*`, and item permalinks.
- Invitation links: `/join/*`.

It excludes `/api/*`, `/credits`, `/terms`, `/privacy`, `/support`, `/docs/*`,
and `/join/*/install`.

When the app is installed, a shared link or a group-chat invitation opens in
the app. Without the app, the link opens a page of
[the website](website.md#member-links).

**Updated — 2026-12-27:** `/` was claimed whatever its query until the web
app's [removal](product-brief.md#iphone-only-without-a-web-app--2026-12-27) made
it the landing page, which opens in the browser. The same change added
`/join/<token>/install`, the browser's step from an invitation to the App Store,
which the app can't read.

**Implementation:** The route handler
`src/app/.well-known/apple-app-site-association/route.ts` serves the file as
`application/json`. It lists the exclusions before the claimed paths because
Apple applies the first match. The claimed paths also include `/people`, the
Friends page, because `/people/*` does not match the bare path. Item permalinks
match as title and feed paths with query parameters. `/filmography/*`, a
[person's page](cast-and-crew.md#person-page-implementation), was added on
2026-12-25 with the page in the app
([issue #1084](https://github.com/jubishop/screenr/issues/1084)); a build from
before it shows its "Page not found" screen for such a link.
`tests/app/universal-links.test.ts` checks the list against every member route.
The file names only the Release app, `34TKMKM889.com.artisanalsoftware.Screenr`.
Screenr Dev uses its `screenr-dev://` scheme instead. In the app, ScreenrKit's
`Destination` reads both kinds of link with the server's member route rules, and
`Router` opens each destination in its tab; see [links](../ios/README.md#links).

**Why:** The user accepted the recommendation. Invitation links that open the
app follow from [full parity](#full-parity-including-signup--2026-10-13), and
member paths map directly onto app destinations.

**Rejected alternatives:**

- Claiming only invitation and title links.
- No universal links.

### Invitation links install the app on iPhone — 2026-11-07

**Decision:** On an iPhone without Screenr, an invitation link saves the
invitation in Safari and goes straight to Screenr's install link: TestFlight
until the launch, and the App Store since 2026-12-17. When a person with no
pending invitation first signs in, the app picks up the invitation Safari saved,
through iOS's "wants to use screenr.club to sign in" prompt, and continues as if
they had followed the link. If nothing turns up, such as when the link opened in
another app's built-in browser, the app tells them to tap their invitation link
again, which then opens the app. With the app installed, the
[universal link](#universal-links-for-member-routes-and-invitations--2026-10-13)
opens it directly, as before. Other devices kept the web's join until
2026-12-27, and now get [a page](website.md#invitation-links) that asks for an
iPhone.

**Implementation:** [#539](https://github.com/jubishop/screenr/issues/539)
built it:

- **The link:** on an iPhone, `/join/<token>` saves a valid invitation in the
  `screenr-invite` cookie and redirects to the App Store.
- **The pickup:** before a person without an invitation first signs in, the
  app opens `/api/invitation-pickup` in a shared web authentication session,
  which sees Safari's persistent cookies. The page redirects to an https
  callback with the token and clears the cookie. Only the app this domain
  names for its web credentials can receive that callback
  ([invitation pickup](data-and-access.md#invitation-pickup)).
- **When it runs:** once a launch, and never on an iPhone where a member has
  signed in, which a Keychain item that outlives the app records. A sign-in
  goes on whatever the pickup finds, since an existing member on a new
  iPhone needs no invitation.
- **The fallback:** when Safari has none, or the person declines iOS's
  prompt, the sign-in screen says "Screenr couldn’t find your invitation. If
  you’re new, tap your invitation link again to open it here."

The app side is in the [iPhone app guide](../ios/README.md#invitation-pickup).
Production has sent iPhones to the install link since 2026-11-08. The user chose
to rely on the pickup without first checking it on a real iPhone, and to file an
issue if it fails in use
([#540](https://github.com/jubishop/screenr/issues/540)).

**Why:** The user wants a new member to tap the invitation link and go
straight to the TestFlight build, without ever having to sign up or use a
web page. The earlier flow, sending the TestFlight link and then the
invitation in the right order, was too convoluted. A plain redirect alone
would strand people: an install carries no link into the app, and the
server creates an account only for a sign-in that carries a valid
invitation. Picking the invitation up from Safari works for
[group-chat invitations](product-brief.md#group-chat-invitations--2026-09-05)
too and asks nothing of the inviter.

**Rejected alternatives:**

- A Screenr page with an install button and an "Open invitation in Screenr"
  button. The user doesn't want invitees to interact with a web page.
- Tapping the link again after installing as the main path. It stays only as
  the fallback.
- Inviting by email address, matched at sign-in. It doesn't cover
  group-chat invitations or Sign in with Apple's Hide My Email, and it stores
  the address of someone who hasn't joined.

### System look with Screenr colors and logo — 2026-10-13

**Decision:** The app uses the standard iOS 27 look rather than reproducing
the web's appearance.

- **Native components:** a Liquid Glass tab bar, `NavigationStack`, toolbars,
  sheets, and menus.
- **Text:** system fonts with Dynamic Type.
- **Screenr identity:** the app keeps Screenr's colors as its accent and tint,
  the app icon, and the "screenr" wordmark.

The app does not try to match the web's custom components, spacing, or Avenir
Next type.

**Why:** The user said: "i dont think we need to complicate the ios code trying
to match the website look and feel precisely. the native iphone app can have
its own look that matches the iphone ecosystem. the colors and having the
icon/logo of screenr is enough."

**Rejected alternatives:**

- Native components styled with Screenr's paper surfaces and Avenir Next.
- A faithful port of the web's look.

**Clarified — 2026-11-09:** The look stays native, but the interface design
stays at parity. Which controls a screen offers, how they are arranged, and
choices such as using icons instead of text apply to both the web and the
app. An interface change on either one goes to the other where that is
reasonable. The app differs only where a native iOS interaction works
better, such as taps, swipes, or another iOS design pattern.

**Why:** The user said: "where reasonable we want UI parity. we only diverge
where theres some cool native iOS interface action that is better because we
have taps and swipes or iOS design paradigms etc." They said it while
deciding on [icon actions on feed entries](interface-design.md#icon-actions-on-feed-entries--2026-11-09).

**Superseded in part — 2026-12-27:** Parity ended with the web app's
[removal](product-brief.md#iphone-only-without-a-web-app--2026-12-27). The
system look stays.

### A You tab instead of Account — 2026-10-13

**Decision:** The app's fourth tab is You. It shows the member's own profile,
with their top 10 and activity. Account settings sit behind a gear button in
that tab's toolbar. The other tabs are Circle, Find, and Friends. Each tab
keeps its own navigation stack.

**Why:** The user chose this over mirroring the web's Account tab, which
puts the member's own profile one tap away. They did not give a further
reason.

**Rejected alternatives:**

- Four tabs that match the web, with the profile behind an avatar button.
- Five tabs that include Notifications.

**Implementation note:**
[Issue #234](https://github.com/jubishop/screenr/issues/234) built Settings
behind the gear, with the profile, photo, activity email, streaming services,
and sign-in methods, plus Invite friends and Sign out. It also links Sign in
with Apple, which only the app offers. Photos are cropped and compressed on the
iPhone. See [Settings](../ios/README.md#settings).
[Issue #237](https://github.com/jubishop/screenr/issues/237) added Delete
account, last in Settings, under the
[account deletion decision](product-brief.md#account-deletion--2026-10-13).

### Bell in every tab and Find as the search tab — 2026-10-13

**Decision:**

- **Bell:** the toolbar at the root of every tab shows the bell with its
  unread count, or "99+" past 99
  ([cap](notifications.md#unread-count-capped-at-100--2026-11-09)). The bell
  opens Notifications as a sheet over the current screen, matching the web's
  in-place [notification panel](notifications.md#notification-panel--2026-09-11).
- **Find a title:** this is the iOS 27 search-role tab. It sits apart in the
  Liquid Glass tab bar, with its lists below the search field. It opened with
  the field active until
  [a later decision](#find-a-title-opens-without-the-keyboard--2026-12-30)
  superseded that on 2026-12-30.

**Why:** The user accepted the recommendation.

**Rejected alternatives:**

- Find as an ordinary tab with a search field at the top.
- A bell on the Circle tab only.

**Implementation note:** [Issue #231](https://github.com/jubishop/screenr/issues/231)
built Find a title; [Find a title](../ios/README.md#find-a-title) in the
iPhone guide describes it. An active search hides the bar's bell until it
closes. Unlike the web, where typing alone does not search
([decision](title-suggestions.md#switching-between-suggestions-and-search--2026-09-07)),
typing searches once the member pauses, and the keyboard's Search key
searches at once. Clearing the field shows the lists again, as on the web.

### Find a title opens without the keyboard — 2026-12-30

**Decision:** Find a title opens on its lists, with the search field visible
but not active. The keyboard comes up only when the member taps the field.
This supersedes opening with the field active, from
[2026-10-13](#bell-in-every-tab-and-find-as-the-search-tab--2026-10-13).

**Why:** The user finds that the tab now offers far more than search, such as
For you's AI recommendations, and doesn't want the keyboard already up there.

**Implementation note:** [Issue #1149](https://github.com/jubishop/screenr/issues/1149)
built it. Opening the tab, returning to it during a search, and opening it from
a link or a notification all leave the keyboard down. The search field stays at
the top as the lists scroll, under a small title like Circle's.
[Find a title](../ios/README.md#find-a-title) in the iPhone guide says why.

### Find a title's lists in one scrolling row — 2026-12-22

**Decision:**

- **List tabs:** Suggestions, Friends recommend, and For you stay on one row
  at every text size, with the same names and button look. When they don't
  fit, the row scrolls sideways. This replaces the row that wrapped as text
  grew. [Equal tiles](interface-design.md#find-a-titles-lists-as-tiles--2026-12-26)
  superseded it on 2026-12-26.
- **Friends recommend's filters:** All/Movies/TV and Show finished share one
  card. My services keeps its own card, since search results use it too.

**Why:** Above the default text size, For you wrapped onto a second row by
itself, which the user finds ugly, and two cards with one control each sat
above the first title.

**Rejected alternatives:**

- Removing Suggestions, which the user first proposed.
- A segmented control with shorter names, which stacks two segmented controls
  and cuts names short at large text sizes.
- A pull-down menu, which hides the other lists behind a tap.

The website needed no change: its tabs fit one line down to 360px, and its
filters already share a row.

**Implementation note:** [Issue #990](https://github.com/jubishop/screenr/issues/990)
built both; [Find a title](../ios/README.md#find-a-title) in the iPhone guide
describes them.

### Top 10 editing in a list sheet — 2026-10-13

**Decision:** On the member's own profile, an Edit button opens a sheet. The
sheet holds a vertical list of their top 10:

- **Reordering:** drag handles. Each drop sends one `top-ten` `move` with the
  new rank. If the save fails, the order rolls back and an error appears, as
  on the desktop.
- **Removing:** swipe to remove sends `remove`. This keeps the Recommend, as
  the [top 10 rules](profile-top-ten.md#top-10-entries-are-recommends--2026-10-12)
  require.

The poster row on the profile is for display only.

**Why:** The user chose the standard list over dragging posters within the
row. They did not give a reason.

**Rejected alternatives:**

- Dragging posters within the profile row.
- Offering both in-row dragging and the list.

**Implementation note:** [Issue #233](https://github.com/jubishop/screenr/issues/233)
built the sheet; [Top 10 editor](../ios/README.md#top-10-editor) in the
iPhone guide describes it. SwiftUI's list shows drag handles only in its edit
mode, where rows do not swipe, so the sheet uses UIKit's list, whose rows
show their handles and swipe at once.

### Sentry is the only package — 2026-10-13

**Decision:** `sentry-cocoa` is the app's only third-party Swift package.
Everything else uses the platform or small in-house code:

- **Images:** posters and profile photos use iOS 27 `AsyncImage`, which now
  supports:
  - `URLRequest` initializers, for the bearer header on `/api/photos/…`.
  - Standard HTTP caching.
  - A dedicated `URLSession` and `URLCache` through `asyncImageURLSession`.

  Add Nuke only if `AsyncImage` proves insufficient.
- **Dependency injection:** SwiftUI `Environment`, plus a small container of
  protocol-typed clients that tests replace with fakes. The app does not use
  Factory.
- **Storage:** no local database. Screens use an in-memory cache, and images
  use the HTTP cache. This matches the web's
  [no-offline-mode decision](product-brief.md#launch-platform--2026-09-04).
- **Logging:** a thin wrapper over `os.Logger` that also forwards to Sentry.
  The app does not use swift-log.

**Why:** The user said: "just Sentry and then Nuke if we feel AsyncImage isnt
enough for us." They noted iOS 27 `AsyncImage` may replace Nuke, and they plan
to investigate that for PodHaven too.

**Rejected alternatives:**

- Adding Nuke from the start.
- Copying PodHaven's dependency set: Factory, GRDB, Nuke, swift-log, Tagged,
  IdentifiedCollections, CasePaths, and others.

**Updated — 2026-11-04:** Avatars no longer use `AsyncImage`, which decodes
each 512-pixel profile photo whole, about 1 MB, for a 28 to 64 point circle,
and keeps no decoded image, so a list decodes it again whenever it recreates
a row. ScreenrKit's small `AvatarImages` loads photos through the same image
session and cache, decodes each at the avatar's size with ImageIO, and keeps
the results in memory
([#386](https://github.com/jubishop/screenr/issues/386)). Posters and logos
still use `AsyncImage`, and no package was added.

**Sources:** [Apple's WWDC26 SwiftUI guide](https://developer.apple.com/wwdc26/guides/swiftui/),
[AsyncImage in iOS 27](https://spaceport.build/blog/asyncimage-ios-27).

### TestFlight now, App Store later — 2026-10-13

**Decision:** Invited people get the app through TestFlight external testing
with a public link. Listing on the App Store is a later milestone.

- **Account deletion:** this is a normal issue now. App Store
  [guideline 5.1.1(v)](https://developer.apple.com/app-store/review/guidelines/#data-collection-and-storage)
  requires it once the app supports signup. Its rules are in the
  [account deletion decision](product-brief.md#account-deletion--2026-10-13).
  Revoking Apple tokens means the server must exchange Apple's authorization
  code at sign-in and keep the resulting refresh token.
- **App Store milestone:** this later milestone covers a Report action under
  [guideline 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content),
  the App Store listing, the privacy nutrition label, and a reviewer demo
  account. It stays blocked until the user revisits the
  [deferred administrator moderation](product-brief.md#administrator-moderation-deferred--2026-09-04).

**Why:** The user accepted the recommendation. Members can start using the
app without reversing the moderation deferral.

**Rejected alternatives:**

- Listing on the App Store from the first milestone.
- Staying on TestFlight indefinitely. Builds expire after 90 days, and
  external testing is capped at 10,000 testers.

**Updated — 2026-11-08:** The TestFlight release
([#250](https://github.com/jubishop/screenr/issues/250)) is done, which is
when the user planned to revisit moderation. The reviewer demo account
already exists: the
[demo circle](#isolated-demo-circle-for-apple-review--2026-10-13) served Beta
App Review and serves App Store review too.
[Issue #251](https://github.com/jubishop/screenr/issues/251) lists what else
the milestone needs, such as terms of use, an in-app privacy policy link, and
age-assurance obligations.

**Superseded in part — 2026-11-09:** The
[App Store listing decision](#app-store-listing--2026-11-09) starts the App
Store milestone now and replaces the public TestFlight link after launch.

### App Store listing — 2026-11-09

**Decision:** Screenr goes to the App Store now, tracked in
[issue #251](https://github.com/jubishop/screenr/issues/251) and its
sub-issues. The moderation, terms, and minimum age it needs are in the
[moderation decision](product-brief.md#reports-review-and-suspension--2026-11-09)
and the [terms decision](product-brief.md#terms-of-use-and-adults-only--2026-11-09).

- **Availability:** the United States only, on iPhone only. Availability on
  Apple silicon Macs and Apple Vision Pro, which App Store Connect enables by
  default, is turned off.
- **TestFlight after launch:** the public TestFlight link is turned off
  (changed on 2026-12-17, below: the link is on again). The
  external group keeps getting every build, and the owner adds or removes
  friends by email through a command that calls the App Store Connect API.
  Testers who joined through the link stay until the owner removes them.
  Everyone else installs from the App Store, and the required-update screen
  sends TestFlight installs to TestFlight and App Store installs to the App
  Store.
- **First submission:** the listing text lives in the repository, and the
  owner approves it in its pull request. UI tests generate the screenshots
  from demo data. A script uploads the listing, screenshots, age rating,
  availability, and content-rights declaration through the App Store Connect
  API. An agent
  enters the App Privacy label, which has no API, on the website in the
  owner's signed-in Chrome. The first version is released manually after
  approval, together with the switch of the install link and the TestFlight
  link.

**Why:** The user wants Screenr on the App Store ("first we have to get it
released in the app store", 2026-11-08). Streaming availability covers only
the United States, and listing only there avoids the EU's Digital Services
Act trader declaration and other countries' age rules. The app is portrait
iPhone only and never tested on a Mac or Vision Pro. The user wants close
friends to keep TestFlight builds without joining the internal group, which
requires App Store Connect team accounts. The user accepted the
recommendations for availability, the TestFlight group, and the submission
script.

**Rejected alternatives:**

- Listing worldwide, or keeping the Mac and Vision Pro defaults.
- Keeping the public TestFlight link as a beta channel, with or without a
  tester limit.
- Removing every current tester at launch and re-adding close friends by
  email.
- Entering the first submission's details on the App Store Connect website.

**Implemented for the listing — 2026-12-03:** `app-store/listing.json` holds
the listing's text, declarations, and review notes, UI tests take its
screenshots from the demo circle, and `bin/app-store-listing` uploads them
([issue #563](https://github.com/jubishop/screenr/issues/563));
[App Store listing](running-screenr.md#app-store-listing) describes them.
The owner approved the agent-drafted subtitle, promotional text,
description, keywords, categories, 18+ age rating, and four screenshots on
2026-12-03. Where they differ from the decision:

- **Mac and Vision Pro:** the App Store Connect API has no setting for an
  iPhone app's availability on Apple silicon Macs or Apple Vision Pro, so
  they are turned off on the website with the App Privacy label
  ([issue #564](https://github.com/jubishop/screenr/issues/564)).
- **Age rating:** the answers declare user-generated content, chat, social
  features, age assurance, and occasional mature themes in trailers and
  posters, and override the rating to 18+, the minimum age the terms set.
- **Review details:** the contact comes from TestFlight's Test Information,
  so no phone number or address sits in the public repository. The demo
  invitation is Maya's fixed link, which every reseed renews.
- **Screenshots:** the title posters show their initials, as in every UI
  test, so the screenshots carry no studio artwork.

**Implemented for testers — 2026-11-09:** `bin/testflight --add-tester`,
`--remove-tester`, and `--testers` add, remove, and list the external group's
testers by email ([issue #562](https://github.com/jubishop/screenr/issues/562));
[testers by email](development-workflow.md#testers-by-email) describes them.

**Released — 2026-12-17:** App Review approved Screenr 1.0 (10), submitted
on 2026-12-16, and an agent released it on 2026-12-17 through the App Store
Connect API's `appStoreVersionReleaseRequests`, with no website step
([issue #564](https://github.com/jubishop/screenr/issues/564)). The API's
`accessibilityDeclarations` also published the App Accessibility draft
(iPhone: Larger Text, Dark Interface, Sufficient Contrast), which App Store
Connect allows only once a version is released. Once the listing resolved,
the [install link for invitations](running-screenr.md#app-store-connect)
moved to the App Store and the public TestFlight link went off, leaving
"Public testers" and its testers in place.

**Changed — 2026-12-17:** The public TestFlight link is on again, at the same
URL. The owner turned it back on right after the release, when they asked for
a link to share the TestFlight build. The link is a beta channel beside the
App Store, and adding testers by email still works. Anyone who installs from
it still needs an invitation to join Screenr.

**Why:** The owner wants a link they can share for the TestFlight build. They
gave no further reason.

**Rejected alternative:** Keeping the link off and adding each TestFlight
tester by email, as the 2026-11-09 decision said.

### App Store update preparation — 2026-12-22

**Decision:** One command, `bin/app-store-prepare`, takes the steps before
`bin/appstore`, so that when the owner submits Screenr to the App Store from
`~/bin/shipdb`, the dashboard where they pick each iOS app's release, it
runs one and then the other without asking anything
([issue #988](https://github.com/jubishop/screenr/issues/988)). Two of those
steps had needed a person's judgment:

- **Screenshots:** when the check of the version being released takes
  screenshots that differ from the listing's in more than the clock, the
  command commits, pushes, and uploads them, without stopping for anyone to
  look.
- **App Privacy label:** the repository
  [records the label](running-screenr.md#app-privacy-label) and the policy
  text it was last checked against. CI fails a change to the policy until its
  author checks the label again and updates the record. The command stops only
  when the record names a data type that isn't on Apple's website yet.

**Why:** `ship-all`, the command that released all the owner's iOS apps until
`shipdb` replaced it on 2026-12-26, stopped at every Screenr update until
someone had done the steps and ran it again. The policy page changed 12 times
in the month before, nearly always without affecting the label, so checking
the label in each change costs less than stopping releases for it. The owner
gave no further reason for publishing new screenshots unseen.

**Rejected alternatives:**

- Stopping until someone reviews new screenshots, or releasing with the old
  ones.
- Stopping on any policy change since the live version, or only printing a
  reminder about the label.

### App identity — 2026-10-13

**Decision:** The app's App Store identity is:

- **Bundle ID:** `com.artisanalsoftware.Screenr`.
- **Team:** Apple developer team `34TKMKM889`, which PodHaven also uses.
- **Display name:** "Screenr".
- **Shared groups:** the app and its extensions share the app group and
  Keychain access group `group.com.artisanalsoftware.Screenr`.

**Why:** The user accepted the recommendation. It uses the same developer
identity and App Store Connect setup as PodHaven.

**Rejected alternative:** A `club.screenr` prefix to match the domain.

[Running Screenr](running-screenr.md#iphone-app-accounts-and-keys) lists the
App IDs, keys, and other account records
([issue #221](https://github.com/jubishop/screenr/issues/221)).

### Dev and Release variants — 2026-10-13

**Decision:** The app has two variants.

- **Screenr Dev:**
  - Bundle ID `com.artisanalsoftware.Screenr.dev`, with a distinct icon.
  - Runs in the Simulator only.
  - Talks to a local Screenr server by default. A launch setting can point it
    at production.
  - Uses the APNs sandbox.
  - Uses a `screenr-dev://` URL scheme to stand in for universal links.
- **Screenr (Release):**
  - Talks only to `https://screenr.club`.
  - Ships through TestFlight, and later the App Store.

Tests use in-process fakes rather than a server, so they need no third
variant.

**Why:** The user accepted the recommendation.

**Rejected alternatives:**

- PodHaven's three variants, with a separate Debug app identity for tests.
- A single app identity with a hidden server switch.

### Checked-in Xcode project with synchronized folders — 2026-10-13

**Decision:** The repository commits `ios/Screenr.xcodeproj`. The project uses
synchronized folder groups (`PBXFileSystemSynchronizedRootGroup`), so new
Swift files join their target automatically. Never edit `project.pbxproj`
just to add a file.

- **Initial project file:** an agent writes it during scaffolding.
- **Later changes:** the project file changes only for new targets,
  capabilities, or build settings that cannot live in an `.xcconfig` file.
- **Build settings:** most live in checked-in `.xcconfig` files.

**Why:** The user accepted the recommendation. It follows PodHaven and needs
no third-party tool.

**Rejected alternatives:**

- XcodeGen, with a generated project that is not committed.
- Tuist manifests.

**Implementation note:** [Issue #218](https://github.com/jubishop/screenr/issues/218)
created the project, ScreenrKit, and `bin/check-ios`. The
[iPhone app guide](../ios/README.md) describes the layout, variants, checks,
and signing. The Debug configuration builds Screenr Dev, because Xcode
builds local packages without optimization only under a configuration named
Debug. Screenr Dev uses its own app group,
`group.com.artisanalsoftware.Screenr.dev`, so its data stays apart from
Screenr's in a shared Simulator. It runs only in the Simulator, so that group
needs no registration with Apple. Each app group is also the variant's
Keychain access group.

### ScreenrKit package and a thin app target — 2026-10-13

**Decision:** A local SwiftPM package, `ios/ScreenrKit`, holds:

- The API models and the API client.
- The session and Keychain storage.
- Logging and Sentry setup.
- Push content building.
- The `@Observable` view models.

The app target holds the SwiftUI views and the app lifecycle. The
Notification Service Extension imports `ScreenrKit`.

Most tests run with `swift test` on the Mac, without booting a Simulator.
Views and app wiring are tested in the Simulator.

**Why:** The user accepted the recommendation. The extension needs the same
client, models, session, and logging as the app, and fast package tests keep
the development loop short.

**Rejected alternatives:**

- One app target, with files shared into the extension through target
  membership.
- Several packages.

### Testing — 2026-10-13

**Decision:** The app is tested at three levels:

- **ScreenrKit:** Swift Testing, run with `swift test`. This includes
  decoding every server fixture.
- **UI journeys:** XCUITest in the Simulator. The app launches against an
  in-process fake API that serves the server-generated fixtures. Journeys
  cover:
  - Invitation signup.
  - Each sign-in method, up to the network boundary.
  - Sending and accepting a friend request.
  - Posting a reply.
  - The notification sheet.
  - Top 10 editing.
  - The required-update screen.
- **Server tests:** they cover what the fixtures cannot. That is bearer
  sessions, the Origin exemption, invitation tokens through the API, device
  registration, and push delivery.

**Why:** The user accepted the recommendation. The UI journeys are
deterministic and fast.

**Rejected alternatives:**

- Adding real-server signup and friendship journeys, which need Postgres and
  Next on the macOS runner.
- Skipping XCUITest, as PodHaven does.

### Swift rules adapted from PodHaven — 2026-10-13

**Decision:** `ios/AGENTS.md` adopts PodHaven's Swift rules:

- **Language mode:** Swift 6, with complete strict concurrency and strict
  memory safety.
- **Warnings:** warnings are errors. A build or test run must end with zero
  warnings.
- **Formatting:** `swift-format` runs as a build phase, with 2-space indents
  and 100-column lines.
- **Code safety:** no `try?`, no force unwraps, and no `Task.detached`.
- **Types:** model state as enums rather than Bool flags. Prefer `struct`.
- **File size:** keep each file under 1,000 lines.
- **Accessibility:** required for every UI change: contrast, Dynamic Type,
  text clipping, and hit regions. Since the
  [2026-10-27 decision](product-brief.md#no-screen-reader-support--2026-10-27),
  the rule no longer asks for spoken labels, values, traits, or actions.
- **Tests:** red-green tests for behavior changes.

It drops the PodHaven rules that do not apply here:

- `#Preview` coverage.
- Factory.
- The vendored Lucide icon catalog. The app uses SF Symbols only.

Default actor isolation is MainActor in the app target and nonisolated in
ScreenrKit.

**Why:** The user accepted the recommendation.

**Rejected alternatives:**

- PodHaven's nonisolated default everywhere.
- Writing new rules from Apple's defaults.

### CI checks and local TestFlight releases — 2026-10-13

**Superseded in part — 2026-10-14:** The
[local iOS checks decision](#local-ios-checks-instead-of-ios-ci--2026-10-14)
replaces the CI job and the release script's CI requirement. The local
TestFlight releases stand.

**Updated — 2026-11-08:** The user renamed the release script from
`bin/ios-testflight` to `bin/testflight`, matching PodHaven's `bin/testflight`
and the `bin/appstore` planned for App Store releases. Tags keep the
`ios-v<version>b<build>` form, so build numbers keep counting.

**Updated — 2026-12-26:** The user picks each release, to TestFlight or the App
Store, so merging an app change calls for none. Until then,
[one command](#app-store-update-preparation--2026-12-22) released all the user's
iOS apps.

**Decision:**

- **CI:** a path-filtered GitHub Actions job builds and tests `ios/**` on a
  GitHub-hosted macOS runner, which is free for this public repository. It
  runs when `ios/**` or the server payload fixtures change.
- **Releases:** `bin/testflight` produces TestFlight builds on the user's
  Mac. The user or an agent can run it.

The release script works in this order:

1. It requires a clean `main` whose commit passed CI.
2. It archives without the Xcode interface, using automatic signing through
   the App Store Connect API key.
3. It uploads the build.
4. It assigns the external testers group, with What to Test notes drawn from
   the commits.
5. It tags the commit `ios-v<version>b<build>`.

**Why:** The user accepted the recommendation. It follows PodHaven and keeps
signing secrets out of GitHub.

**Rejected alternatives:**

- A manually triggered CI release with cloud-managed signing.
- A TestFlight build for every push to `main` that touches `ios/`.

### Local iOS checks instead of iOS CI — 2026-10-14

**Decision:** GitHub Actions runs no iOS checks. `bin/check-ios` runs on a
Mac before iOS changes leave it:

- **Before every push:** a Git `pre-push` hook refuses a push that changes
  the iOS files unless `bin/check-ios` passed for them. Agents run
  `bin/check-ios` before pushing iOS changes and never bypass the hook with
  `--no-verify`.
- **Remote CI:** only the Linux check job, which must stay under 10 minutes.
- **UI tests, since 2026-12-29:** a landing runs only the UI tests that its
  change could affect, `bin/check-ios --landing`, and a release runs them all.
  The user chose this because a full check took about 50 minutes for any iOS
  change ([Project Starter #317](https://github.com/jubishop/project-starter/issues/317)).
- **Releases:** `bin/testflight` runs `bin/check-ios` on the clean
  `main` commit before archiving instead of looking for a CI run.

**Why:** iOS CI ran on GitHub's preview macOS runners, where runs queued for
hours and took more than 30 minutes. The user said: "dont use iOS CI then. i
dont want merges that slow. if remote CI is longer than 10minutes ever than
it needs to be cut down. lets just do more local testing before merges with
agent rules encoded in AGENTS.md or something. or enforce it at the local git
level if thats a thing."

**Tradeoffs:**

- A push from a Mac that changes iOS files needs a `bin/check-ios` pass for
  them with the same Xcode in the last week, so a push without one stops
  until the check runs.
- Nothing remote catches iOS changes pushed with `--no-verify`, from a
  checkout without the hook, or from Linux, where the hook skips.

**Changed 2026-11-09:** the hook ran `bin/check-ios` itself when no pass
covered the pushed files. Git had already connected to GitHub, which closed
the idle SSH connection during the check, so a push failed after its check
passed ([#549](https://github.com/jubishop/screenr/issues/549)). The hook
now refuses such a push at once and says to run the check first. The
guarantee is unchanged: the hook lets no iOS change through without a
passing check.

**Supersedes:** the CI part of
[CI checks and local TestFlight releases](#ci-checks-and-local-testflight-releases--2026-10-13).
The `iOS checks` workflow was disabled the same day, and
[issue #291](https://github.com/jubishop/screenr/issues/291) removed it.
[iOS checks before a push](development-workflow.md#ios-checks-before-a-push)
describes the hook, and
[TestFlight releases](development-workflow.md#testflight-releases) the
release check.

### In-house release tooling without fastlane — 2026-10-13

**Decision:** Releases use no fastlane and no Ruby:

- **Upload:** `xcodebuild -exportArchive` with `destination: upload` uploads
  the build.
- **Distribution:** a small Node script in the repository calls the App Store
  Connect REST API. It waits for processing, sets What to Test, and adds the
  external testers group. It signs requests with the same ES256 JWT code as
  the APNs sender.
- **Version numbers:** the marketing version lives in an `.xcconfig` file.
- **Build numbers:** each is the last `ios-v*b*` tag's build plus one.

**Why:** The user accepted the recommendation. It avoids adding Ruby and
fastlane to a Node repository.

**Rejected alternatives:**

- fastlane for distribution only, as in PodHaven.
- fastlane `gym` and `pilot` for the whole release.

**Updated — 2026-11-09:** The in-house client stands. The
[shared release behavior decision](#release-commands-shared-with-podhaven--2026-11-09)
changes what the commands do and adds the `llm` CLI for drafting notes. Since
2026-12-22 the client is the one that Project Starter's `ios-app` bundle
shares.

### Release commands shared with PodHaven — 2026-11-09

**Decision:** Screenr's and PodHaven's iPhone release commands look and
behave the same, while each repository keeps its own App Store Connect
client for now.

- **Commands:** `bin/testflight`, with `bin/shipit` as an alias, and
  `bin/appstore` ([issue #548](https://github.com/jubishop/screenr/issues/548)),
  with the same flags in both repositories.
- **Versions:** App Store versions have one dot, such as 1.1, and TestFlight
  versions two, such as 1.1.1. `bin/testflight` moves an App Store version to
  its first TestFlight version, and `bin/appstore` moves to the next minor
  version, uploads a fresh build, and submits it for automatic release after
  approval, without phased release. Before that, it reports app commits the
  newest TestFlight build lacks. Build numbers and `ios-v<version>b<build>`
  tags keep counting.
- **Version bumps:** the release commands commit a change to
  `ios/Config/Version.xcconfig` alone and push it straight to `main` after
  `bin/check-ios` passes, with `Screenr-Deploy: skip`. This is the one
  exception to production code reaching `main` through a pull request.
- **Behavior:** every TestFlight build is submitted for Beta App Review. A
  rerun resumes a release that already has its tag. Notes start from the
  build testers already have, are drafted with `llm` and shown to confirm,
  and `--notes` replaces them; the tag message is the notes. A release fails
  without Sentry symbols, holds a lock against concurrent runs, and uses one
  processing timeout that can be overridden. App Store Connect requests use
  the API key only.
- **Where they converge:** each difference takes the better side. Mostly
  that is PodHaven's behavior, but Screenr's API-key-only auth, bounded
  archive folder, and notes as the tag message go to PodHaven.
- **Plumbing:** Screenr keeps its in-house client and never adds fastlane.
  PodHaven pins fastlane, then replaces it with a small direct client once
  Screenr's `bin/appstore` works, so both repositories end up without Ruby.

**Why:** The user wants one release system to remember across both apps: "I'd
like the approaches to match between podhaven and screenr so i dont have to
remember two different systems." A comparison on 2026-11-09 found most
differences had no recorded reason. The user accepted the recommendations
for the plumbing and the direct version-bump pushes. Without automatic
bumps, Apple would refuse every TestFlight upload of 1.0 once the App Store
approves 1.0.

**Rejected alternatives:**

- Adopting fastlane in Screenr, or keeping it in PodHaven indefinitely.
- Moving PodHaven off fastlane before Screenr's App Store submission code
  exists.
- Sending each version bump through a pull request.

**Implemented for TestFlight — 2026-11-09:** `bin/testflight` and its alias
`bin/shipit` behaved this way
([issue #561](https://github.com/jubishop/screenr/issues/561)), and gained the
tester flags `--add-tester`, `--remove-tester`, and `--testers`
([issue #562](https://github.com/jubishop/screenr/issues/562)).

**Updated — 2026-12-13:** The user chose to adopt PodHaven's three remaining
Sentry and GitHub release steps
([issue #619](https://github.com/jubishop/screenr/issues/619)). Before the
upload, the release confirms that Sentry holds DWARF debug files for the
app's binary and every extension's. After the upload, it lists each release's
commits on its Sentry release, so an issue resolved in a commit regresses only
in builds that contain it, and after pushing each tag, it creates the tag's
GitHub release.

**Changed — 2026-12-22:** Screenr, PodHaven, and Groceries now share one
implementation instead of matching two. Project Starter's opt-in `ios-app`
bundle provides `bin/testflight`, `bin/shipit`, `bin/appstore`, and
`bin/version`, with its own App Store Connect client in Python, and replaced
Screenr's TypeScript client
([issue #897](https://github.com/jubishop/screenr/issues/897), which also
supersedes [issue #548](https://github.com/jubishop/screenr/issues/548)). The
same bundle provides the [Swift checks](#local-ios-checks-instead-of-ios-ci--2026-10-14),
the [Sentry triage](#sentry-triage-as-in-podhaven--2026-11-09), and the
app's Sentry start-up. The user's goal, set on 2026-12-16, is parity between
the three apps, with each improvement carried to all of them, so an
improvement to a bundled command goes to Project Starter.

- **Settings:** what is Screenr's own, such as the tag prefix, tester group,
  and version commit trailers, is in `.project-starter.json`, as
  [TestFlight releases](development-workflow.md#testflight-releases)
  describes.
- **Symbols:** the release command uploads the debug files itself, with
  `sentry`, so the archive no longer runs `sentry-cli` in a build phase.
- **Listing:** `bin/app-store-listing` stays Screenr's own, with a small
  TypeScript client for it alone, since the bundle releases versions but
  doesn't hold an app's listing. It creates an update's version when none can
  be edited, so [the listing can be updated](development-workflow.md#app-store-updates)
  before `bin/appstore` submits that version. `bin/app-store-prepare` runs it.

### Sentry for the app and the server — 2026-10-13

**Decision:** Sentry covers both the app and the server.

- **App:** uses `sentry-cocoa`.
- **Server:** the existing `src/server/log.ts` also posts each failure to a
  separate Sentry project, as a Sentry envelope sent over HTTPS. It uses no npm
  package. The reports keep the current rule: they carry the error class, code,
  and stack frames, but never the error message.
- **Linking errors:** the app sends a request ID with every API call. An app
  error and the server failure behind it carry the same ID.

**Why:** The user accepted the recommendation. Server failures now reach Sentry
as well as the systemd journal
([failure reports](deployment.md#failure-reports-in-sentry)). Email alerts are
a separate channel; see [failure alerts](deployment.md#failure-alerts).

**Rejected alternatives:**

- Sentry for the app only.
- The `@sentry/nextjs` SDK, a large dependency against the
  [fewer-dependencies policy](foundation/engineering-policy.md).

### Pseudonymous Sentry data without content — 2026-10-13

**Decision:** Sentry runs only in Release builds, as in PodHaven. Unless
someone [turns the reports off](#a-switch-for-problem-reports--2026-12-23), it
reports:

- Crashes and errors.
- App hangs, from MetricKit's hang diagnostics, which iOS itself records, and
  from sentry-cocoa's hang tracker only when iOS or the member ended the app
  during a hang. On 2026-12-13 the user had the tracker's non-fatal hang
  events filtered out before they're sent, since they reported launch stalls
  that held no Screenr code, rather than turning the tracker off, which in
  sentry-cocoa 9 would also stop its fatal report
  ([#612](https://github.com/jubishop/screenr/issues/612)). The sentry-cocoa
  10 update removes the tracker's setting and the filter together.
- MetricKit reports.
- Performance traces of app launch and API calls, for 20% of sessions.

What the app sends to Sentry:

- **Identity:** the opaque Screenr user ID only, with no name or email.
  `sendDefaultPii` is false, and Sentry does not store IP addresses, nor,
  since 2026-12-23, the city, region, and country it derives from them.
- **Device details:** what the SDK adds to reports and feedback, such as the
  iPhone's model, its iOS and app versions, its locale, and its time zone.
- **Crashes:** a crash's type, signal, and stacks, without its reason and other
  text, which can describe what is on screen or hold a string from a register
  (added 2026-12-22;
  [jubishop/project-starter#194](https://github.com/jubishop/project-starter/issues/194)).
- **Captures:** no screenshots, view hierarchy, or session replay.
- **Breadcrumbs:** URLs are reduced to route patterns, with no search queries
  or usernames.
- **Logs:** log lines and attached log tails contain no user content.

**Why:** The user accepted the recommendation. It preserves
[Screenr's privacy constraints](product-brief.md#privacy-and-the-known-people-circle--2026-09-07)
while still showing whether a crash affects one member or many, and linking
it to server failures.

**Rejected alternatives:**

- Fully anonymous reports with no user ID.
- PodHaven's defaults, which can capture names and comment text.

### A switch for problem reports — 2026-12-23

**Decision:** Settings in the iPhone app has a switch, Send problem reports, on
by default, that turns off the crash, error, and performance reports the app
sends to Sentry by itself
([issue #1028](https://github.com/jubishop/screenr/issues/1028)):

- **Turning it off** takes effect at once and deletes the reports that wait on
  the iPhone. Nothing automatic goes from later launches either.
- **Feedback** still goes, since each message goes only when someone sends it.
- **The server's error reports** stay as they are, since they describe
  Screenr's code rather than what someone's app did. The website sends no
  reports from the browser, so it has no such switch.

**Why:** Apple's
[guideline 5.1.1(ii)](https://developer.apple.com/app-store/review/guidelines/#5.1.1)
wants an easy way to withdraw consent for usage data, anonymous data included.
Screenr's reports carry the member's user ID, so they say more about a person
than those of Pantry Dates, which got this switch first.

**Rejected alternatives:**

- Building it at the same time as Pantry Dates' switch, rather than reusing it.
- Leaving Screenr without one.

### App visits and client split in usage telemetry — 2026-10-13

**Decision:** The app flags its first `screen` read after launch, or after
returning to the foreground, as a visit. A visit records the
[active day](usage-telemetry.md#weekly-returns-from-active-days--2026-10-12)
the same way a web page load does. Background polls still record nothing.

Each active-day row also records which clients the member used that day: web,
iOS, or both. The owner report shows app adoption. Telemetry stays
first-party and totals-only, with 12-month retention.

**Why:** The user accepted the recommendation. Without it, a member who uses
only the app and never posts would never count as active.

**Rejected alternatives:**

- Counting app visits without recording the client.
- Recording additional app-specific events, such as push opens.

**Updated — 2026-12-27:** With the iPhone app as the
[only client](product-brief.md#iphone-only-without-a-web-app--2026-12-27),
active days no longer record which client, and the report has no client split.

### iPhone only, in portrait — 2026-10-13

**Decision:** The app supports iPhone only, and its screens stay in portrait.
Full-screen trailer playback may rotate to landscape. On iPad the app runs in
iPhone compatibility mode.

**Why:** The user accepted the recommendation, which matches PodHaven.

**Rejected alternatives:**

- Every orientation throughout the app.
- A universal app with iPad layouts.

### A smoke test on an iPad — 2026-12-25

**Decision:** Before each App Store update, only
[a few basic journeys](../ios/README.md#on-an-ipad) run on an iPad, and every
test runs on an iPhone. The other UI tests need not pass on an iPad. The
smoke test may miss cosmetic problems there, such as a cut-off title.

**Why:** Screenr supports only the iPhone, but App Review may test it on an
iPad, so some check is worth keeping. Running every test there cost more than
that needs ([issue #1089](https://github.com/jubishop/screenr/issues/1089)): a
second full run that blocked the update on any failure, and tests that allowed
for windows no iPhone has. Of the three problems it led to in three days, most
were wrong test assumptions rather than app bugs.

**Rejected alternatives:**

- No check on an iPad.
- Every test on an iPad, as before.

### Inline trailers in a SwiftUI WebView — 2026-10-13

**Decision:** A title's trailer stays collapsed behind a Play button. Tapping
Play loads the YouTube embed inline on the title page in SwiftUI's native
`WebView`, with full-screen playback available. As on the web, nothing loads
from YouTube before the member taps Play. The app adds no YouTube SDK.

**Why:** The user accepted the recommendation.

**Rejected alternative:** Opening the trailer in the YouTube app or Safari.

**Superseded in part — 2026-12-26:** The
[title page's poster](interface-design.md#poster-plays-the-trailer--2026-12-26)
is now the Play button. It opens the player near the top of the page, and
closes it. The rest of this decision still applies.

**Implementation note:** [Issue #230](https://github.com/jubishop/screenr/issues/230)
loads the `www.youtube.com` embed in a `WebPage` only once the member taps Play,
with the site's origin as its referrer, as the web's player sends. Links out
of the player open outside the app, and full-screen playback may turn to
landscape while every screen stays in portrait. See
[trailers](../ios/README.md#trailers).

### Sharing and later native extras — 2026-10-13

**Decision:**

- **First build:** includes system sharing (`ShareLink`) for titles, feed
  items, and profiles. Shared links are screenr.club universal links.
- **Native extras milestone:** a later milestone, which does not block the
  first TestFlight build, covers:
  - **A share extension:** a link shared from Netflix, IMDb, TMDB, JustWatch,
    or Safari opens the matching Screenr title, where the member can Recommend
    it or mark it Want to watch.
  - **App Intents and Spotlight:** Siri and Shortcuts actions, such as "Add
    to Want to watch" and "What do my friends recommend?". Spotlight also
    indexes titles the member has interacted with.

**Why:** The user chose these two extras.

**Rejected for now:** Home Screen widgets.

**Implementation note:** [Issue #252](https://github.com/jubishop/screenr/issues/252)
adds the `ScreenrShare` share extension. TMDB, IMDb, and JustWatch links open
their title in the share sheet with Recommend and Want to watch. Netflix's
pages name no other catalog's ID, so a Netflix link opens a search for the
name on its page; other links and Safari pages elsewhere search for the
shared text. See [shared links](title-catalog.md#shared-links) and the
[share extension](../ios/README.md#share-extension).

**Implementation note:** [Issue #253](https://github.com/jubishop/screenr/issues/253)
adds Add to Want to watch, What do my friends recommend?, and Open Friends
recommend as App Shortcuts. Add to Want to watch saves only a title the
member neither recommends nor has a status for, and reports the `shortcut`
save surface. The actions' screen reads are never app visits. Spotlight
indexes, on the device, the titles that loaded screens show the member
interacted with, and removes them all when the session ends. See
[Siri, Shortcuts, and Spotlight](../ios/README.md#siri-shortcuts-and-spotlight).

### Public repository with feedback issues that link to Sentry — 2026-10-13

**Decision:** `jubishop/screenr` stays public. iOS checks run locally on a
Mac, not in GitHub Actions; see
[local iOS checks](#local-ios-checks-instead-of-ios-ci--2026-10-14). The app
follows PodHaven's feedback flow, except that its GitHub issues never contain
what members write:

1. **Feedback form:** You → Settings has a Send feedback form. It sends Sentry
   user feedback with the member's text, optional screenshots, and recent log
   tails. The log tails contain no user content.
2. **Issue workflow:** a daily GitHub Actions workflow on Linux files one issue
   per new feedback item. Each issue holds only the Sentry link, the date, and
   the app build, with no member text or screenshots. Agents read the content
   through Sentry while working the issue.

**Implementation:** the daily Sentry intake,
`.github/workflows/sentry-intake.yml` running `bin/sentry-intake`, files the
feedback issues, and since
[issue #569](https://github.com/jubishop/screenr/issues/569) the error issues
of the [Sentry triage decision](#sentry-triage-as-in-podhaven--2026-11-09)
too; [daily Sentry intake](development-workflow.md#daily-sentry-intake)
describes it. As in PodHaven, it reads only unresolved feedback, so it skips
feedback that is resolved or archived. Sentry's AI spam detection archives
feedback it judges spam on arrival, as it did the #249 test feedback, so it
has been off for `screenr-ios` and `screenr-server` since 2026-12-21
([jubishop/project-starter#151](https://github.com/jubishop/project-starter/issues/151)).
Each feedback issue has a hidden
`sentry-feedback:screenr-ios:<id>` marker, and the intake skips any feedback
whose marker or link already appears in an open or closed issue that the
workflow's `github-actions` bot or the repository owner opened. Anyone can
open an issue in this public repository, so an issue from anyone else could
otherwise stop feedback from being filed. The issue copies a Sentry value
only when it matches a strict pattern for an ID or a build, so member text
cannot reach it.

The app's form is in Settings
([issue #248](https://github.com/jubishop/screenr/issues/248)), as
[Feedback](../ios/README.md#feedback) describes. Each feedback item's
release and dist name the build that the workflow copies. Screenr Dev never
starts Sentry, so its form sends nothing and says that TestFlight builds send
feedback.

**Why:** The user asked to match PodHaven's flow. Public issues that quoted
feedback could expose friends' names or comments. Earlier the same day the user
made the repository private for this reason. They then reversed that once the
cost became clear:

- **Free plan allowance:** the account is on GitHub Free, with 2,000 included
  private Actions minutes a month.
- **Screenr's usage:** Screenr alone used about 1,900 Actions minutes in
  September. Each push runs a 9–11 minute check job, including documentation
  pushes.
- **Hard stop:** at the default $0 spending limit, private jobs stop when the
  allowance runs out. That would block deploys.
- **PodHaven precedent:** PodHaven is public and uses Sentry. Sentry was never
  the concern, only issues that publish member text.

Data from the GitHub billing usage API on 2026-10-13.

**Rejected alternatives:**

- Filing full feedback issues in a separate private repository.
- Staying private, trimming CI minutes, and raising the spending limit.

**Supersedes:** a same-day decision that made the repository private and ran
iOS CI on a self-hosted Mac runner.

**Updated — 2026-10-14:** This decision first ran iOS CI on GitHub-hosted
macOS runners. The
[local iOS checks decision](#local-ios-checks-instead-of-ios-ci--2026-10-14)
replaced that CI.

### Sentry triage as in PodHaven — 2026-11-09

**Decision:** Screenr adopts PodHaven's Sentry triage workflow
([issue #565](https://github.com/jubishop/screenr/issues/565)):

- **Error intake:** the daily workflow that files feedback also files one
  GitHub issue per unresolved Sentry error issue in both `screenr-ios` and
  `screenr-server`. When an error comes back after every issue that tracked
  it closed, the workflow files a recurrence issue that links them instead
  of reopening them.
- **Error issue contents:** as in PodHaven, the title is
  `Triage Sentry issue <short ID>`. The body holds only a hidden marker, the
  short ID linked to Sentry, and a note that event details stay in Sentry.
  No Sentry title or message is copied. Feedback issues keep the contents
  [above](#public-repository-with-feedback-issues-that-link-to-sentry--2026-10-13).
- **Labels:** intake issues also carry PodHaven's `sentry-feedback` or
  `sentry-issue` label.
- **Priority:** every intake issue starts at `p2`, and the analysis sets its
  priority from the findings.
- **Analysis:** project skills `analyze-sentry-issue` and
  `analyze-sentry-feedback` diagnose one item and write sanitized findings to
  its tracking issue. Each intake issue gets a comment that makes its skill a
  `fix-issue` prerequisite. For a server issue, the error skill also reads the
  production journal, read-only over SSH, by request ID and time.
- **Pickers:** `bin/snissue` and `bin/snfeedback` list unresolved items with
  their tracking state and start the analysis of the one picked.

**Why:** The user asked to match PodHaven's workflow. On the other choices:

- **Both projects:** the user accepted the recommendation. Server failures
  already reach Sentry at most once an hour per kind
  ([failure reports](deployment.md#failure-reports-in-sentry)), which bounds
  the number of intake issues.
- **Labels:** the user chose PodHaven's two labels; no further reason was
  given.
- **Priority:** `ship-issues` with a priority level skips issues that have
  no priority label. The user asked for `p2` at intake to become PodHaven's
  standard too
  ([jubishop/podhaven#983](https://github.com/jubishop/podhaven/issues/983)).
- **Issue contents:** the user chose to match PodHaven, which copies no
  Sentry title because an error description could contain member text.
- **Journal:** the user accepted the recommendation. The journal keeps every
  failure, including those folded out of Sentry.

**Rejected alternatives:**

- Intake for `screenr-ios` errors only.
- One intake issue for the server issues of one outage.
- Only the existing type and area labels, or one shared `sentry` label.
- No priority until analysis, or priority by error level at intake.
- Copying the date and release into error intake issues.
- Analysis from Sentry alone, without the journal.

**Implementation note:** [Issue #569](https://github.com/jubishop/screenr/issues/569)
extends the daily intake to error issues, the two labels, and the
instruction comments, as
[daily Sentry intake](development-workflow.md#daily-sentry-intake)
describes. It created the labels with PodHaven's colors and descriptions on
2026-11-09, and added them by hand to the closed tracking issues whose Sentry
items were no longer unresolved, which the intake never reaches:
[#273](https://github.com/jubishop/screenr/issues/273),
[#613](https://github.com/jubishop/screenr/issues/613), and
[#618](https://github.com/jubishop/screenr/issues/618).

### An `area: ios` label — 2026-10-13

**Decision:** The repository has an `area: ios` label, described as "Native
iPhone app: Swift, SwiftUI, extensions, and app tooling". Issues for the app
get `area: ios`. Server, ops, and tooling work that supports the app keeps
its own area labels. An issue that spans both gets both.

**Why:** The user approved the new label, so app work can be filtered apart
from web client work.

**Rejected alternative:** Widening `area: ui` to cover both clients.

**Updated — 2026-12-27:** `area: ui`, the web client's label, went with the
[web app](product-brief.md#iphone-only-without-a-web-app--2026-12-27).

### Isolated demo circle for Apple review — 2026-10-13

**Decision:** A server command seeds a reviewer account for Apple's review,
such as `review@screenr.club`:

- **Sign-in code:** the account's email sign-in code is a fixed secret kept
  in the production environment. The server accepts it only for that one
  address, and the normal attempt and request limits still apply.
- **Demo friends:** the command also seeds two or three demo friends with
  recommendations, reviews, and a conversation. The demo accounts are friends
  only with each other, so the reviewer sees no real member's data.
- **Review notes:** the code goes in App Store Connect's review notes.
- **Reset:** reseeding resets the demo circle.

**Why:** The user accepted the recommendation. TestFlight external testing
needs Beta App Review, and Screenr's invite-only email sign-in would otherwise
leave the reviewer with no way in.

**Rejected alternatives:**

- Inviting the reviewer into the user's real circle.
- Internal TestFlight testing only, which requires every tester to be an App
  Store Connect user on the team.

[Running Screenr](running-screenr.md#demo-circle-for-apple-review) describes
the command, its environment variable, and the reset
([issue #247](https://github.com/jubishop/screenr/issues/247)).

## Open questions

None remain from the planning interview. The user started the App Store
milestone on 2026-11-09 under the
[App Store listing decision](#app-store-listing--2026-11-09), and resumed it
on 2026-12-06 after reversing the
[TestFlight-only decision](product-brief.md#testflight-only--2026-12-04).
