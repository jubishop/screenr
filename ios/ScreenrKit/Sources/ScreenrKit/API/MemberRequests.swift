import Foundation

// The `/api/screenr/<action>` requests, one function per action. Each takes
// the action's fields and returns a request for its response type.

extension APIRequest where Response == Screen {
  // The view model for a member path, such as `/`, `/titles/tv/201`, or
  // `/people/ben`. Repeated reads of a path send its ETag, and an unchanged
  // screen returns the cached copy. The first read after launch or a return
  // to the foreground is the app's visit, unless `visit` is `.never`, as for
  // Siri and the Shortcuts app.
  public static func screen(path: String, visit: VisitSignal = .whenDue) -> Self {
    APIRequest(
      method: .get,
      endpoint: .action("screen"),
      query: ["path": path],
      visit: visit,
      route: "/api/screenr/screen?path=" + RoutePattern(path: path).path
    )
  }
}

extension APIRequest where Response == [ViewingTitle] {
  public static func search(_ text: String) -> Self {
    APIRequest(method: .get, endpoint: .action("search"), query: ["q": text])
  }
}

extension APIRequest where Response == TitleResolution {
  // The share extension's link and text, either of which may be empty. Logs
  // name only the route, never what was shared.
  public static func resolveTitle(url: String, text: String) -> Self {
    var query: [String: String] = [:]
    if !url.isEmpty { query["url"] = url }
    if !text.isEmpty { query["text"] = text }
    return APIRequest(method: .get, endpoint: .action("resolve-title"), query: query)
  }
}

extension APIRequest where Response == SeasonList {
  // The TV discussion composer's Season picker.
  public static func seasons(title: String) -> Self {
    APIRequest(method: .get, endpoint: .action("seasons"), query: ["title": title])
  }
}

extension APIRequest where Response == MentionSuggestions {
  // The friends an @ in a composer can mention whose display name has a word,
  // or whose username, starting with `query`. `conversation` is the entry a
  // reply goes to, or nil for the member's own title comment, post, or
  // review.
  public static func mentionSuggestions(conversation: String?, query: String) -> Self {
    var fields = ["q": query]
    if let conversation { fields["conversation"] = conversation }
    return APIRequest(method: .get, endpoint: .action("mention-suggestions"), query: fields)
  }
}

extension APIRequest where Response == TitleMentionSuggestions {
  // The titles a # in a composer can mention, those the member has
  // interacted with whose name has a word starting with `query`.
  public static func titleMentionSuggestions(query: String) -> Self {
    APIRequest(method: .get, endpoint: .action("title-mention-suggestions"), query: ["q": query])
  }
}

extension APIRequest where Response == EpisodeList {
  public static func episodes(title: String, season: Int) -> Self {
    APIRequest(
      method: .get,
      endpoint: .action("episodes"),
      query: ["title": title, "season": String(season)]
    )
  }
}

public enum NotificationFilter: Hashable, Sendable {
  case all
  case unread
}

extension APIRequest where Response == NotificationPage {
  // The newest page, or the page before `before`. Later pages pass the first
  // page's `through`, so they leave out newer arrivals.
  public static func notifications(
    before: String? = nil,
    through: String? = nil,
    filter: NotificationFilter = .all
  ) -> Self {
    var query: [String: String] = [:]
    query["before"] = before
    query["through"] = through
    if filter == .unread { query["unread"] = "true" }
    return APIRequest(method: .get, endpoint: .action("notifications"), query: query)
  }
}

extension APIRequest where Response == NotificationLookup {
  // One notification, for the push extension's alert. Reading marks nothing.
  public static func notification(id: String) -> Self {
    APIRequest(method: .get, endpoint: .action("notification"), query: ["id": id])
  }
}

extension APIRequest where Response == NotificationTarget {
  public static func readNotification(id: String) -> Self {
    .write("read-notification", ["id": .string(id)])
  }
}

public enum FriendRequestResponse: String, Hashable, Sendable {
  case accept
  case decline
}

public enum RelationshipAction: String, Hashable, Sendable {
  case request
  case accept
  // Unfriends, or withdraws or declines a pending request.
  case remove
  case block
  case unblock
}

// A change to the viewer's top 10. Adding to a full list names the listed
// title it replaces; moving names the new rank, from 1.
public enum TopTenChange: Hashable, Sendable {
  case add(replacing: String? = nil)
  case remove
  case up
  case down
  case move(rank: Int)
}

// A change to a pick, a title saved to watch with one friend. Watched
// finishes the title for the member, on `YYYY-MM-DD` or, with nil, today in
// Pacific time.
public enum PickChange: Hashable, Sendable {
  case save
  case remove
  case watched(finishedOn: String? = nil)
}

// The title actions that `activity` sets.
public enum TitleActivity: String, Hashable, Sendable {
  case recommended
  case wantToWatch = "want_to_watch"
}

// Where a member saved a title to Want to watch, for usage telemetry.
public enum SaveSurface: String, Hashable, Sendable {
  // The action on a friend's active Recommend entry.
  case friendRecommendation = "friend_recommendation"
  // The action on any other friend's feed entry.
  case friendEntry = "friend_entry"
  case friendsRecommend = "friends_recommend"
  // A title page opened from a suggestion naming a recommending friend.
  case suggestionRecommendation = "suggestion_recommendation"
  // A title page opened from another suggestion.
  case suggestion
  // A title page reached any other way.
  case title
  // A title page opened from Watch together.
  case watchTogether = "watch_together"
  // Add to Want to watch in Siri or the Shortcuts app.
  case shortcut
  // The For you tab, or a title page opened from it.
  case forYou = "for_you"

  // The surfaces that open title pages with `?from=`, or nil for any other
  // value, which a title page ignores.
  init?(titleOrigin: String?) {
    guard let titleOrigin, let surface = SaveSurface(rawValue: titleOrigin),
      [.friendsRecommend, .suggestionRecommendation, .suggestion, .watchTogether, .forYou]
        .contains(surface)
    else { return nil }
    self = surface
  }
}

extension APIRequest where Response == SetupDetails {
  // What first-time setup starts from. It works before the profile exists.
  // `invitation` is the token of the link the member joined through, whose
  // creator the details name, as setup uses it.
  public static func setupDetails(invitation: String? = nil) -> Self {
    APIRequest(method: .get, endpoint: .action("setup-details"), invitation: invitation)
  }
}

extension APIRequest where Response == Acknowledgement {
  // Agrees to the current terms of use, confirming the member is 18 or older.
  // It comes before everything else, setup included.
  public static var agreeTerms: Self { .write("agree-terms", [:]) }

  // Completes a new member's profile. `invitation` is the token of the link
  // they joined through.
  public static func setup(name: String, username: String, invitation: String? = nil) -> Self {
    .write(
      "setup",
      ["name": .string(name), "username": .string(username)],
      invitation: invitation
    )
  }

  // Marks every notification up to `through` read.
  public static func readNotifications(through: String) -> Self {
    .write("read-notifications", ["through": .string(through)])
  }

  // `notification` is the friend request notification's ID.
  public static func respondToFriendRequest(
    notification: String,
    _ response: FriendRequestResponse
  ) -> Self {
    .write(
      "respond-friend-request",
      ["id": .string(notification), "action": .string(response.rawValue)]
    )
  }

  public static func revokeInvite(id: String) -> Self {
    .write("revoke-invite", ["id": .string(id)])
  }

  // `target` is the other person's user ID.
  public static func relationship(target: String, _ action: RelationshipAction) -> Self {
    .write("relationship", ["target": .string(target), "action": .string(action.rawValue)])
  }

  // Changes the last-finished date, `YYYY-MM-DD`, or clears it with nil.
  public static func finishedDate(title: String, date: String?) -> Self {
    .write("finished-date", ["title": .string(title), "date": .nullable(date)])
  }

  public static func removeReview(title: String) -> Self {
    .write("remove-review", ["title": .string(title)])
  }

  public static func topTen(title: String, _ change: TopTenChange) -> Self {
    let fields: [String: JSONValue?] =
      switch change {
      case .add(let replacing): ["change": "add", "replace": .optional(replacing)]
      case .remove: ["change": "remove"]
      case .up: ["change": "up"]
      case .down: ["change": "down"]
      case .move(let rank): ["change": "move", "rank": .integer(rank)]
      }
    return .write("top-ten", fields.merging(["title": .string(title)]) { field, _ in field })
  }

  // `target` is the friend's user ID.
  public static func pick(title: String, target: String, _ change: PickChange) -> Self {
    let fields: [String: JSONValue?] =
      switch change {
      case .save: ["change": "save"]
      case .remove: ["change": "remove"]
      case .watched(let date): ["change": "watched", "finishedOn": .optional(date)]
      }
    return .write(
      "pick",
      fields.merging(["title": .string(title), "target": .string(target)]) { field, _ in field }
    )
  }

  public static func removeComment(id: String) -> Self {
    .write("remove-comment", ["id": .string(id)])
  }

  // Sets or, with a nil kind, clears the viewer's reaction to an entry or to
  // one of its replies.
  public static func reaction(item: String, reply: String? = nil, kind: ReactionKind?) -> Self {
    .write(
      "reaction",
      [
        "item": .string(item),
        "reply": .optional(reply),
        "kind": .nullable(kind?.rawValue),
      ]
    )
  }

  // Reports another member's content for the owner to review, with an
  // optional note of up to 500 characters.
  public static func report(
    _ content: ReportedContent,
    reason: ReportReason,
    note: String? = nil
  ) -> Self {
    let target: [String: JSONValue?] =
      switch content {
      case .entry(let item): ["item": .string(item)]
      case .reply(let entry, let comment): ["item": .string(entry), "reply": .string(comment)]
      case .profile(let person): ["person": .string(person)]
      }
    return .write(
      "report",
      target.merging(["reason": .string(reason.rawValue), "note": .optional(note)]) { field, _ in
        field
      }
    )
  }
}

// The member's answers to the titles that their own AI agent recommends.
extension APIRequest where Response == Acknowledgement {
  // Takes a recommendation out of the waiting list. One already past stays as
  // it is.
  public static func dismissRecommendation(id: String) -> Self {
    .write("dismiss-recommendation", ["id": .string(id)])
  }

  // Saves the member's note of up to 500 characters on a recommendation,
  // waiting or past, or removes it with nil.
  public static func recommendationNote(id: String, note: String?) -> Self {
    .write("recommendation-note", ["id": .string(id), "note": .nullable(note)])
  }

  // Records that the member opened the For you tab, which showed its waiting
  // recommendations up to `through`, so only those added later are new.
  public static func openRecommendations(through: String) -> Self {
    .write("open-recommendations", ["through": .string(through)])
  }
}

extension APIRequest where Response == Acknowledgement {
  // Permanently deletes the signed-in account, then removes the token. The
  // session must come from a sign-in in the last ten minutes; an older one
  // gets 403, and the member signs in again first, with a sign-in made
  // `confirming(userId:)`.
  public static var deleteAccount: Self {
    APIRequest(
      method: .post,
      endpoint: .action("delete-account"),
      body: .json([:]),
      sessionChange: .accountDeleted
    )
  }
}

extension APIRequest where Response == NewAPIKey {
  // Makes the member's API key, or rotates it, which ends the old one. The
  // session must come from a sign-in in the last ten minutes; an older one
  // gets a 403 that `asksForNewSignIn`, and the member signs in again first,
  // with a sign-in made `confirming(userId:)`.
  public static var makeAPIKey: Self { .write("api-key", [:]) }
}

extension APIRequest where Response == Acknowledgement {
  // Ends the member's API key at once.
  public static var revokeAPIKey: Self { .write("revoke-api-key", [:]) }
}

extension APIRequest where Response == ActivityEmailSetting {
  public static func activityEmail(enabled: Bool) -> Self {
    .write("activity-email", ["enabled": .bool(enabled)])
  }
}

extension APIRequest where Response == ActivityNotificationsSetting {
  // Turns notifications about all of a friend's activity on or off. `target`
  // is the friend's user ID; anyone else gets 404.
  public static func activityNotifications(target: String, enabled: Bool) -> Self {
    .write("activity-notifications", ["target": .string(target), "enabled": .bool(enabled)])
  }
}

// The APNs environment a device token belongs to: Screenr Dev's is sandbox.
public enum PushEnvironment: String, Hashable, Sendable {
  case sandbox
  case production
}

extension APIRequest where Response == Acknowledgement {
  // Registers this session's APNs device token. `topic` is the app's bundle
  // ID, and `build` its build number.
  public static func registerPushDevice(
    token: String,
    environment: PushEnvironment,
    topic: String,
    build: Int
  ) -> Self {
    .write(
      "push-device",
      [
        "action": "register", "token": .string(token),
        "environment": .string(environment.rawValue), "topic": .string(topic),
        "build": .integer(build),
      ]
    )
  }

  public static func removePushDevice(token: String) -> Self {
    .write("push-device", ["action": "remove", "token": .string(token)])
  }
}

extension APIRequest where Response == SavedPushSettings {
  // Turns push kinds on or off. Kinds left nil keep their values.
  public static func pushSettings(
    friendRequest: Bool? = nil,
    friendAccepted: Bool? = nil,
    comment: Bool? = nil,
    reply: Bool? = nil,
    friendActivity: Bool? = nil,
    recommendation: Bool? = nil,
    mention: Bool? = nil,
    pick: Bool? = nil
  ) -> Self {
    .write(
      "push-settings",
      [
        "friendRequest": .optional(friendRequest), "friendAccepted": .optional(friendAccepted),
        "comment": .optional(comment), "reply": .optional(reply),
        "friendActivity": .optional(friendActivity),
        "recommendation": .optional(recommendation), "mention": .optional(mention),
        "pick": .optional(pick),
      ]
    )
  }
}

extension APIRequest where Response == SavedServices {
  // Saves the services and keeps Count free services.
  public static func streamingServices(_ serviceIds: [String]) -> Self {
    .write("streaming-services", ["serviceIds": .array(serviceIds.map { .string($0) })])
  }

  // Saves Count free services and keeps the services.
  public static func countFreeServices(_ enabled: Bool) -> Self {
    .write("streaming-services", ["countFreeServices": .bool(enabled)])
  }
}

extension APIRequest where Response == Person {
  public static func displayName(_ name: String) -> Self {
    .write("display-name", ["name": .string(name)])
  }

  public static func profile(name: String, username: String) -> Self {
    .write("profile", ["name": .string(name), "username": .string(username)])
  }
}

extension APIRequest where Response == PhotoVersion {
  // A square JPEG, which `PhotoPreparation` keeps under 60 KB. The server takes
  // up to 200 KB.
  public static func uploadPhoto(jpeg: Data) -> Self {
    APIRequest(
      method: .post,
      endpoint: .action("photo"),
      body: .upload(jpeg, contentType: "image/jpeg")
    )
  }

  public static var removePhoto: Self { .write("remove-photo", [:]) }

  public static var googlePhoto: Self { .write("google-photo", [:]) }
}

extension APIRequest where Response == Data {
  // A person's profile photo, as a person's `photo` names its version. The
  // server shows it only to signed-in people who can see the profile.
  public static func photo(userId: String, version: String) -> Self {
    APIRequest(
      method: .get,
      endpoint: .photo(userId: userId, version: version),
      route: "/api/photos/:user/:version"
    )
  }
}

extension APIRequest where Response == CreatedInvitation {
  public static func invite(limit: Int = 1) -> Self {
    .write("invite", ["limit": .integer(limit)])
  }
}

extension APIRequest where Response == SavedTitleActivity {
  public static func activity(
    title: String,
    _ activity: TitleActivity,
    value: Bool,
    surface: SaveSurface? = nil
  ) -> Self {
    .write(
      "activity",
      [
        "title": .string(title),
        "field": .string(activity.rawValue),
        "value": .bool(value),
        "surface": .optional(surface?.rawValue),
      ]
    )
  }
}

extension APIRequest where Response == EntryID {
  // `rating` is whole stars from 1 to 5, or nil for a review with only text.
  // Each write of text sends its mentions, or none without any.
  public static func review(
    title: String,
    rating: Int?,
    body: String,
    spoiler: Bool,
    mentions: [Mention] = []
  ) -> Self {
    .write(
      "review",
      [
        "title": .string(title), "rating": .nullable(rating), "body": .string(body),
        "spoiler": .bool(spoiler), "mentions": .mentions(mentions),
      ]
    )
  }

  // A discussion on a title, optionally labeled with a TV season or episode.
  public static func titleComment(
    title: String,
    body: String,
    spoiler: Bool,
    season: Int? = nil,
    episode: Int? = nil,
    mentions: [Mention] = []
  ) -> Self {
    .write(
      "title-comment",
      [
        "title": .string(title), "body": .string(body), "spoiler": .bool(spoiler),
        "season": .optional(season), "episode": .optional(episode),
        "mentions": .mentions(mentions),
      ]
    )
  }

  // A post without a title, on the friends feed.
  public static func discussionPost(body: String, spoiler: Bool, mentions: [Mention] = [])
    -> Self
  {
    .write(
      "discussion-post",
      ["body": .string(body), "spoiler": .bool(spoiler), "mentions": .mentions(mentions)]
    )
  }

  // A reply in an entry's discussion. `conversation` is the entry's `id`, and
  // `replyTo` the comment it answers.
  public static func comment(
    conversation: String,
    body: String,
    spoiler: Bool,
    replyTo: String? = nil,
    mentions: [Mention] = []
  ) -> Self {
    .write(
      "comment",
      [
        "conversation": .string(conversation), "body": .string(body),
        "spoiler": .bool(spoiler), "replyTo": .optional(replyTo),
        "mentions": .mentions(mentions),
      ]
    )
  }
}

extension APIRequest where Response == SavedWatchStatus {
  // Sets the viewer's status for a title, or clears it with nil. Finished
  // records `finishedOn` (`YYYY-MM-DD`), or today in Pacific time.
  public static func watchStatus(
    title: String,
    _ status: WatchStatus?,
    finishedOn: String? = nil,
    surface: SaveSurface? = nil
  ) -> Self {
    .write(
      "watch-status",
      [
        "title": .string(title),
        "status": .nullable(status?.rawValue),
        "finishedOn": .optional(finishedOn),
        "surface": .optional(surface?.rawValue),
      ]
    )
  }
}

extension APIRequest {
  static func write(
    _ action: String,
    _ body: [String: JSONValue?],
    invitation: String? = nil
  ) -> Self {
    APIRequest(
      method: .post,
      endpoint: .action(action),
      body: .json(.members(body)),
      invitation: invitation
    )
  }
}
