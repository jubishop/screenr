import Foundation
import Testing

@testable import ScreenrKit

// Start a conversation: a post without a title on the friends feed, or a
// title comment, optionally labeled with a season or episode, on a title page.
@MainActor
struct ConversationStarterTests {
  @Test func postsWithoutATitleThenClearsTheDraftAndCloses() async {
    let api = RecordingAPI(["discussion-post": .success(["id": "post"])])
    let refreshes = RefreshCounter()
    let starter = ConversationStarter(subject: .post, api: api) { await refreshes.refresh() }
    #expect(starter.fieldLabel == "Your post")
    #expect(starter.submitLabel == "Post")
    #expect(!starter.canPost)

    await starter.open()
    starter.setText(MentionDraft(body: "Movie night at my place on Friday?"))
    await starter.post()

    #expect(
      api.requests.map(\.body) == [
        ["body": "Movie night at my place on Friday?", "spoiler": false]
      ]
    )
    #expect(starter.draft == StarterDraft())
    #expect(starter.state == .idle)
    #expect(starter.visibility == .closed)
    #expect(starter.posted == "post")
    #expect(refreshes.count == 1)
  }

  @Test func keepsTheDraftThroughCancelAndFailure() async {
    let api = RecordingAPI(["discussion-post": .failure(.rateLimited)])
    let starter = ConversationStarter(subject: .post, api: api) {}

    await starter.open()
    starter.setText(MentionDraft(body: "Hello"))
    starter.setSpoiler(true)
    starter.cancel()
    #expect(starter.visibility == .closed)
    #expect(starter.draft.body == "Hello")

    await starter.open()
    await starter.post()
    #expect(starter.visibility == .open)
    #expect(starter.draft.body == "Hello")
    #expect(starter.state == .failed("The discussion-post failed."))
  }

  // A draft the member changed while it posted keeps the newer text, so the
  // composer stays open.
  @Test func staysOpenWhenTheDraftChangesWhilePosting() async throws {
    let api = GatedAPI(RecordingAPI(["discussion-post": .success(["id": "post"])]))
    defer { api.open() }
    let starter = ConversationStarter(subject: .post, api: api) {}

    await starter.open()
    starter.setText(MentionDraft(body: "Movie night?"))
    let posting = Task { await starter.post() }
    try await api.waitForRequests(1)
    starter.setText(MentionDraft(body: "Movie night on Friday?"))
    api.open()
    await posting.value

    #expect(starter.visibility == .open)
    #expect(starter.draft.body == "Movie night on Friday?")
    #expect(starter.state == .idle)
  }

  // The server counts a post's length in UTF-16 code units, as JavaScript
  // does, so most emoji count as two.
  @Test func limitsADraftTo2000CharactersAsTheServerCountsThem() {
    let starter = ConversationStarter(subject: .post, api: RecordingAPI()) {}

    starter.setText(MentionDraft(body: String(repeating: "a", count: 2_100)))
    #expect(starter.draft.body.count == 2_000)
    starter.setText(MentionDraft(body: String(repeating: "🎬", count: 2_000)))
    #expect(starter.draft.body == String(repeating: "🎬", count: 1_000))
  }

  @Test func labelsATVCommentWithASeasonAndEpisode() async {
    let api = RecordingAPI([
      "seasons": .success([
        "seasons": [["number": 1, "name": "Season 1"], ["number": 2, "name": "Finale"]]
      ]),
      "episodes": .success([
        "episodes": [["number": 2, "name": "Undertow"], ["number": 3, "name": ""]]
      ]),
      "title-comment": .success(["id": "comment"]),
    ])
    let starter = ConversationStarter(subject: .title(id: "tv:201", kind: .tv), api: api) {}
    #expect(starter.fieldLabel == "Your comment")
    #expect(starter.submitLabel == "Post comment")

    await starter.open()
    #expect(
      starter.seasons
        == .loaded([Season(number: 1, name: "Season 1"), Season(number: 2, name: "Finale")])
    )
    #expect(starter.seasonOptions.map(\.label) == ["Season 1", "Season 2 · Finale"])

    await starter.chooseSeason(2)
    #expect(starter.episodeOptions.map(\.label) == ["Episode 2 · Undertow", "Episode 3"])
    starter.chooseEpisode(2)
    starter.setText(MentionDraft(body: "That keeper twist!"))
    starter.setSpoiler(true)
    await starter.post()

    #expect(
      api.requests.map(\.action) == ["seasons", "episodes", "title-comment"]
    )
    #expect(api.requests[1].query == ["title": "tv:201", "season": "2"])
    #expect(
      api.requests.last?.body == [
        "title": "tv:201", "body": "That keeper twist!", "spoiler": true, "season": 2,
        "episode": 2,
      ]
    )
    // Posting clears the label with the draft.
    #expect(starter.draft.season == nil)
    #expect(starter.draft.episode == nil)
  }

  @Test func postsWithoutALabelWhenSeasonsAreUnavailable() async {
    let api = RecordingAPI(["seasons": .failure(.server(status: 502))])
    let starter = ConversationStarter(subject: .title(id: "tv:201", kind: .tv), api: api) {}

    await starter.open()

    #expect(starter.seasons == .unavailable)
    #expect(
      starter.seasonNotice
        == "Seasons are unavailable right now, so this comment will have no season label."
    )
  }

  // Seasons that could not load load again when the composer reopens, and stay
  // once they load.
  @Test func loadsUnavailableSeasonsAgainWhenTheComposerReopens() async {
    let api = RecordingAPI(sequences: [
      "seasons": [.failure(.offline), .success(["seasons": [["number": 1, "name": "Season 1"]]])]
    ])
    let starter = ConversationStarter(subject: .title(id: "tv:201", kind: .tv), api: api) {}

    await starter.open()
    #expect(starter.seasons == .unavailable)
    // Start a conversation while the composer shows leaves it as it is.
    await starter.open()
    #expect(api.requests.count == 1)

    starter.cancel()
    await starter.open()
    #expect(starter.seasons == .loaded([Season(number: 1, name: "Season 1")]))
    starter.cancel()
    await starter.open()
    #expect(api.requests.map(\.action) == ["seasons", "seasons"])
  }

  // A season's episodes that could not load load again when that season is
  // chosen again or the composer reopens on it.
  @Test func loadsUnavailableEpisodesAgainWhenTheirSeasonReturns() async {
    let api = RecordingAPI(sequences: [
      "seasons": [.success(["seasons": [["number": 2, "name": "Season 2"]]])],
      "episodes": [
        .failure(.offline), .failure(.server(status: 502)),
        .success(["episodes": [["number": 1, "name": "Arrival"]]]),
      ],
    ])
    let starter = ConversationStarter(subject: .title(id: "tv:201", kind: .tv), api: api) {}
    await starter.open()

    await starter.chooseSeason(2)
    #expect(starter.episodeList == .unavailable)
    await starter.chooseSeason(nil)
    await starter.chooseSeason(2)
    #expect(starter.episodeList == .unavailable)

    starter.cancel()
    await starter.open()
    #expect(starter.episodeOptions.map(\.label) == ["Episode 1 · Arrival"])
    #expect(api.requests.map(\.action) == ["seasons", "episodes", "episodes", "episodes"])
    #expect(api.requests.dropFirst().allSatisfy { $0.query["season"] == "2" })
  }

  @Test func asksForNoSeasonsForAMovie() async {
    let api = RecordingAPI()
    let starter = ConversationStarter(subject: .title(id: "movie:101", kind: .movie), api: api) {}
    await starter.open()
    #expect(starter.seasons == .notNeeded)
    #expect(api.requests.isEmpty)
  }

  @Test func choosingAnotherSeasonClearsTheEpisode() async {
    let api = RecordingAPI([
      "seasons": .success(["seasons": [["number": 1, "name": "Season 1"]]]),
      "episodes": .success(["episodes": [["number": 1, "name": "Arrival"]]]),
    ])
    let starter = ConversationStarter(subject: .title(id: "tv:201", kind: .tv), api: api) {}
    await starter.open()
    await starter.chooseSeason(1)
    starter.chooseEpisode(1)
    await starter.chooseSeason(nil)
    #expect(starter.draft.season == nil)
    #expect(starter.draft.episode == nil)
    // Episode lists stay loaded.
    await starter.chooseSeason(1)
    #expect(api.requests.count == 2)
  }
}
