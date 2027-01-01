import Foundation
import Observation

// A Start a conversation draft. Only a TV title comment has a season, and an
// episode needs its season.
public struct StarterDraft: Hashable, Sendable {
  public var body = ""
  public var mentions: [Mention] = []
  public var spoiler = false
  public var season: Int?
  public var episode: Int?

  public init() {}

  // The text and its mentions, for the composer's field.
  public var text: MentionDraft { MentionDraft(body: body, mentions: mentions) }
}

// A list the composer loads once it opens, such as a show's seasons.
public enum LoadedList<Value: Hashable & Sendable>: Hashable, Sendable {
  // This composer has no such list, such as seasons for a movie.
  case notNeeded
  case loading
  case loaded(Value)
  // It could not load; the comment can still post without the label.
  case unavailable
}

// A Season or Episode picker choice, such as "Season 2 · Finale".
public struct PickerOption: Hashable, Sendable, Identifiable {
  public let number: Int
  public let label: String

  public var id: Int { number }
}

// Start a conversation: on the friends feed, a post without a title; on a
// title page, a comment about the title, which on a TV show can name a season
// or episode from TMDB's lists. Cancel closes the composer and keeps the
// draft. Posting clears the posted draft and closes the composer, unless the
// member changed the draft meanwhile, and reads the screen again.
@MainActor
@Observable
public final class ConversationStarter {
  public enum Subject: Hashable, Sendable {
    case post
    case title(id: String, kind: TitleKind)
  }

  public let subject: Subject
  public private(set) var visibility = ComposerVisibility.closed
  public private(set) var draft = StarterDraft()
  public private(set) var state = WriteState.idle
  // The entry that the last post or comment from here made.
  public private(set) var posted: String?
  public private(set) var seasons = LoadedList<[Season]>.notNeeded
  private var episodes: [Int: LoadedList<[Episode]>] = [:]
  // The post or comment is the member's own, so @ can mention any friend.
  public let mentions: MentionPicker

  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let refresh: @MainActor () async -> Void

  public init(subject: Subject, api: any ScreenrAPI, refresh: @escaping @MainActor () async -> Void)
  {
    self.subject = subject
    self.api = api
    self.refresh = refresh
    mentions = MentionPicker(api: api, conversation: nil)
  }

  public var fieldLabel: String { subject == .post ? "Your post" : "Your comment" }
  public var submitLabel: String { subject == .post ? "Post" : "Post comment" }
  public var explanation: String {
    let about =
      subject == .post
      ? "Post without choosing a movie or show." : "Post a comment about this title."
    return about + " Only you and your friends can see it."
  }

  public var canPost: Bool {
    !draft.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && state != .saving
  }

  // Opens the composer. A TV show's seasons load the first time it opens, and
  // the seasons or the chosen season's episodes load again when it reopens
  // after they could not load.
  public func open() async {
    guard visibility == .closed else { return }
    visibility = .open
    guard case .title(let id, .tv) = subject else { return }
    if seasons == .notNeeded || seasons == .unavailable {
      await loadSeasons(title: id)
    }
    if let season = draft.season, episodes[season] == .unavailable {
      await loadEpisodes(title: id, season: season)
    }
  }

  public func cancel() {
    visibility = .closed
  }

  public func setText(_ text: MentionDraft) {
    let kept = text.prefix(utf16Limit: CommentDraft.maximumLength)
    draft.body = kept.body
    draft.mentions = kept.mentions
  }

  public func setSpoiler(_ spoiler: Bool) {
    draft.spoiler = spoiler
  }

  // MARK: - Season and episode labels

  public var seasonOptions: [PickerOption] {
    guard case .loaded(let list) = seasons else { return [] }
    return list.map { season in
      let plain = "Season \(season.number)"
      return PickerOption(
        number: season.number,
        label: season.name == plain ? plain : "\(plain) · \(season.name)"
      )
    }
  }

  // What the Season picker says, or nil when it does not show.
  public var seasonNotice: String? {
    seasons == .unavailable
      ? "Seasons are unavailable right now, so this comment will have no season label." : nil
  }

  // The chosen season's episodes.
  public var episodeList: LoadedList<[Episode]> {
    guard let season = draft.season else { return .notNeeded }
    return episodes[season] ?? .loading
  }

  public var episodeOptions: [PickerOption] {
    guard case .loaded(let list) = episodeList else { return [] }
    return list.map { episode in
      PickerOption(
        number: episode.number,
        label: "Episode \(episode.number)" + (episode.name.isEmpty ? "" : " · \(episode.name)")
      )
    }
  }

  // Chooses a season, or none, which clears the episode. A season's episodes
  // load the first time it is chosen, and again each time it is chosen after
  // they could not load.
  public func chooseSeason(_ season: Int?) async {
    draft.season = season
    draft.episode = nil
    guard case .title(let id, _) = subject, let season,
      episodes[season] == nil || episodes[season] == .unavailable
    else { return }
    await loadEpisodes(title: id, season: season)
  }

  // Chooses an episode of the chosen season, or the whole season.
  public func chooseEpisode(_ episode: Int?) {
    guard draft.season != nil else { return }
    draft.episode = episode
  }

  private func loadSeasons(title id: String) async {
    seasons = .loading
    do throws(APIError) {
      seasons = .loaded(try await api.send(.seasons(title: id)).seasons)
    } catch {
      seasons = .unavailable
    }
  }

  private func loadEpisodes(title id: String, season: Int) async {
    episodes[season] = .loading
    do throws(APIError) {
      episodes[season] = .loaded(try await api.send(.episodes(title: id, season: season)).episodes)
    } catch {
      episodes[season] = .unavailable
    }
  }

  // MARK: - Posting

  public func post() async {
    guard canPost else { return }
    let sent = draft
    state = .saving
    do throws(APIError) {
      switch subject {
      case .post:
        posted =
          try await api.send(
            .discussionPost(body: sent.body, spoiler: sent.spoiler, mentions: sent.mentions)
          )
          .id
      case .title(let id, _):
        posted =
          try await api.send(
            .titleComment(
              title: id,
              body: sent.body,
              spoiler: sent.spoiler,
              season: sent.season,
              episode: sent.season == nil ? nil : sent.episode,
              mentions: sent.mentions
            )
          )
          .id
      }
    } catch {
      state = .failed(error.explanation)
      return
    }
    if draft == sent {
      draft = StarterDraft()
      visibility = .closed
    }
    state = .idle
    await refresh()
  }
}
