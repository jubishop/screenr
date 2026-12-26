import Foundation

// The viewer's own place in a title page's header, read from the page: their
// Recommend, the title's rank in their top 10, their status and last-finished
// date, their review, and the friends they saved the title to watch with.
public struct TitleHeader: Hashable, Sendable {
  // The most titles a member's top 10 holds.
  public static let topTenLimit = 10

  public let title: Title
  public let recommended: Bool
  // The title's rank in the viewer's top 10, or nil while it is not listed.
  public let rank: Int?
  // The viewer's whole top 10, which a full list's replacement chooses from.
  public let topTen: [TopTenEntry]
  public let status: WatchStatus?
  // `YYYY-MM-DD`.
  public let finishedOn: String?
  // The viewer's current review, which the editor starts from.
  public let review: ReviewDraft?
  // Nil without friends to pick from.
  public let picks: TitlePicks?

  public init(_ page: TitleScreen, viewer: String) {
    title = page.title
    picks = TitlePicks(page.picks, among: page.pickFriends)
    let own = page.conversations.filter { $0.ownerId == viewer }
    // An entry's `recommended` covers the card it holds.
    recommended = own.contains { $0.recommended }
    rank = page.topTen.first { $0.id == page.title.id }?.rank
    topTen = page.topTen
    status = page.watch.status
    finishedOn = page.watch.finishedOn
    // The review may be inside a card that another entry holds.
    if let saved = own.first(where: { $0.itemType == .review && $0.active }) {
      review = ReviewDraft(
        rating: saved.rating,
        body: saved.body ?? "",
        spoiler: saved.spoiler,
        mentions: saved.mentions ?? []
      )
    } else if let saved = own.lazy.filter(\.active).flatMap({ $0.combined ?? [] })
      .first(where: { $0.itemType == .review })
    {
      review = ReviewDraft(
        rating: saved.rating,
        body: saved.body ?? "",
        spoiler: saved.spoiler,
        mentions: saved.mentions ?? []
      )
    } else {
      review = nil
    }
  }

  // The viewer's place from a feed entry, which carries their Recommend,
  // rank, status, last-finished date, and review for its title, or nil for a
  // post without a title. An entry has no synopsis or top 10, which only a
  // title page shows; a rank counts only with the Recommend that keeps it.
  // `pickFriends` comes with the entry's screen.
  public init?(_ item: FeedItem, pickFriends: PickFriends? = nil) {
    guard let entryTitle = item.title else { return nil }
    picks = TitlePicks(item.viewerPicks, among: pickFriends)
    title = Title(
      id: entryTitle.id,
      kind: entryTitle.kind,
      name: entryTitle.name,
      overview: "",
      posterPath: item.posterPath,
      releaseDate: entryTitle.releaseDate
    )
    recommended = item.viewerRecommended
    rank = item.viewerRecommended ? item.viewerTopTenRank : nil
    topTen = []
    status = item.viewerStatus
    finishedOn = item.viewerFinishedOn
    review = ReviewDraft(item.viewerReview)
  }

  // The viewer's place from a recommendation of their own AI agent's, which
  // carries their Recommend, rank, status, and review for its title, and while
  // it waits their last-finished date, but neither their top 10 nor their
  // picks. A rank counts only with the Recommend that keeps it.
  public init(_ item: WaitingRecommendation) {
    self.init(
      item.title.title,
      recommended: item.viewerRecommended,
      rank: item.viewerTopTenRank,
      status: item.viewerStatus,
      finishedOn: item.viewerFinishedOn,
      review: item.viewerReview
    )
  }

  public init(_ item: PastRecommendation) {
    self.init(
      item.title,
      recommended: item.viewerRecommended ?? false,
      rank: item.viewerTopTenRank,
      status: item.viewerStatus,
      finishedOn: nil,
      review: item.viewerReview
    )
  }

  private init(
    _ title: Title,
    recommended: Bool,
    rank: Int?,
    status: WatchStatus?,
    finishedOn: String?,
    review: ViewerReview?
  ) {
    self.title = title
    self.recommended = recommended
    self.rank = recommended ? rank : nil
    self.status = status
    self.finishedOn = finishedOn
    self.review = ReviewDraft(review)
    topTen = []
    picks = nil
  }

  // Adding another title asks which listed title to remove.
  public var isTopTenFull: Bool { topTen.count >= Self.topTenLimit }

  // The kind and release year, such as "Movie · 2024".
  public var details: String {
    let kind = title.kind == .tv ? "TV show" : "Movie"
    let year = title.releaseDate.prefix(4)
    return "\(kind) · \(year.isEmpty ? "Date unavailable" : year)"
  }

  public var overview: String {
    title.overview.isEmpty ? "No synopsis available." : title.overview
  }

  public var recommendLabel: String { recommended ? "Recommended" : "Recommend to friends" }

  public var topTenLabel: String {
    guard let rank else { return "Add to top 10" }
    return "#\(rank) in top 10"
  }

  // The current status, or the first choice while there is none.
  public var statusLabel: String {
    guard let status else { return WatchStatus.wantToWatch.label }
    return status.label
  }

  public var reviewLabel: String { review == nil ? "Rate or review" : "Edit your review" }

  // The status choices: Caught up is for TV only.
  public var statusOptions: [WatchStatus] {
    title.kind == .tv
      ? [.wantToWatch, .watching, .caughtUp, .finished, .stopped, .notInterested]
      : [.wantToWatch, .watching, .finished, .stopped, .notInterested]
  }

  // The last-finished date shows while a progress status exists. Want to
  // watch and Not interested have no progress entry to date.
  public var showsFinishedDate: Bool {
    guard let status else { return false }
    return status != .wantToWatch && status != .notInterested
  }

  // MARK: - Title page tiles

  // The tiles share one line, so they show shorter words than their labels,
  // with `recommendShortName` for Recommend.
  public var topTenShortName: String { rank == nil ? "Top 10" : topTenLabel }

  public var reviewShortName: String { review == nil ? "Rate or review" : "Edit review" }

  // MARK: - Feed entry actions

  // A feed entry's status button and menu name their actions for the
  // viewer's choices and mark them with icons.

  // Recommend in the menu, which the current choice checks, and on its tile.
  public var recommendShortName: String { recommended ? "Recommended" : "Recommend" }

  // The status button's text: the current status, or "Watch" for none.
  public var statusShortName: String {
    guard let status else { return "Watch" }
    return status.label
  }

  // The status button's name where only its icon fits: "Watch status", or with
  // the current status, "Watch status: Watching".
  public var statusName: String {
    guard let status else { return "Watch status" }
    return "Watch status: \(status.label)"
  }

  // A bookmark for none, filled for Want to watch, a circled play,
  // skip-to-end, check, or stop for the progress statuses, and a struck-through
  // eye for Not interested.
  public var statusSymbol: String {
    switch status {
    case nil: "bookmark"
    case .wantToWatch: "bookmark.fill"
    case .watching: "play.circle"
    case .caughtUp: "forward.end.circle"
    case .finished: "checkmark.circle"
    case .stopped: "stop.circle"
    case .notInterested: "eye.slash"
    case .unknown: "circle"
    }
  }

  public var reviewSymbol: String { review == nil ? "star" : "star.fill" }
}

// A review's rating, text, and spoiler flag. A review needs a rating, text,
// or both.
public struct ReviewDraft: Hashable, Sendable {
  // In UTF-16 code units, as the server counts it.
  public static let maximumLength = 2_000

  // Whole stars from 1 to 5, or nil for text alone.
  public var rating: Int?
  public var body: String
  public var spoiler: Bool
  // The friends the text mentions.
  public var mentions: [Mention]

  public init(
    rating: Int? = nil,
    body: String = "",
    spoiler: Bool = false,
    mentions: [Mention] = []
  ) {
    self.rating = rating
    self.body = body
    self.spoiler = spoiler
    self.mentions = mentions
  }

  // The member's saved review, or nil without one.
  init?(_ saved: ViewerReview?) {
    guard let saved else { return nil }
    self.init(
      rating: saved.rating,
      body: saved.body ?? "",
      spoiler: saved.spoiler,
      mentions: saved.mentions ?? []
    )
  }

  // The text and its mentions, for the review's text field.
  public var text: MentionDraft { MentionDraft(body: body, mentions: mentions) }

  public var isEmpty: Bool {
    rating == nil && body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
}

// Calendar days as the server stores them, `YYYY-MM-DD`: Gregorian days in
// the reader's time zone. `calendar` is the reader's, which supplies only the
// time zone, since a phone set to the Buddhist, Japanese, Hebrew, or another
// calendar still sends and reads Gregorian days.
public enum CalendarDay {
  // The earliest last-finished date the server accepts.
  public static let earliest = "1900-01-01"

  public static func today(now: Date = .now, calendar: Calendar = .current) -> String {
    string(from: now, calendar: calendar)
  }

  public static func string(from date: Date, calendar: Calendar = .current) -> String {
    let parts = gregorian(calendar).dateComponents([.year, .month, .day], from: date)
    let year = String(parts.year ?? 0)
    let month = String(parts.month ?? 0)
    let day = String(parts.day ?? 0)
    return [
      String(repeating: "0", count: max(0, 4 - year.count)) + year,
      String(repeating: "0", count: max(0, 2 - month.count)) + month,
      String(repeating: "0", count: max(0, 2 - day.count)) + day,
    ]
    .joined(separator: "-")
  }

  // The start of the day, or nil for a value that names no day.
  public static func date(from value: String, calendar: Calendar = .current) -> Date? {
    let parts = value.split(separator: "-")
    let gregorian = Self.gregorian(calendar)
    guard parts.count == 3, let year = Int(parts[0]), let month = Int(parts[1]),
      let day = Int(parts[2]),
      let date = gregorian.date(from: DateComponents(year: year, month: month, day: day)),
      string(from: date, calendar: calendar) == value
    else { return nil }
    return date
  }

  // The Gregorian calendar in the reader's time zone.
  static func gregorian(_ calendar: Calendar) -> Calendar {
    var gregorian = Calendar(identifier: .gregorian)
    gregorian.timeZone = calendar.timeZone
    return gregorian
  }
}
