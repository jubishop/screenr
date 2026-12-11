import Foundation
import Observation

// A composer's @ suggestions, as on the web: the friends who can be
// mentioned whose display name has a word, or whose username, starting with
// the text after the @ the caret is in. It asks the server once typing
// pauses, and narrows an answer that held every match as typing goes on.
// `conversation` is the entry a reply goes to, or nil for the member's own
// title comment, post, or review.
@MainActor
@Observable
public final class MentionPicker {
  private struct Answer {
    let query: MentionQuery
    let people: [Person]
  }

  // The server's most suggestions; a shorter list holds every match.
  static let limit = 8

  public private(set) var query: MentionQuery?
  private var answer: Answer?

  @ObservationIgnored private let api: any ScreenrAPI
  @ObservationIgnored private let conversation: String?
  @ObservationIgnored private let pause: Duration
  // The pause and the request it ends with, which tests await.
  @ObservationIgnored private(set) var lookup: Task<Void, Never>?

  public init(api: any ScreenrAPI, conversation: String?, pause: Duration = .milliseconds(150)) {
    self.api = api
    self.conversation = conversation
    self.pause = pause
  }

  // The friends to list beneath the field, by display name.
  public var suggestions: [Person] {
    guard let query, let answer, answer.query.start == query.start else { return [] }
    return answer.people.filter { $0.matchesMention(query.text) }
  }

  // Follows the field's text and caret, which is nil while text is selected
  // or the field doesn't have focus.
  public func follow(_ draft: MentionDraft, caret: Int?) {
    var next: MentionQuery?
    if let caret { next = draft.query(at: caret) }
    guard next != query else { return }
    query = next
    lookup?.cancel()
    guard let next, !answered(next) else { return }
    lookup = Task { [weak self, pause] in
      do {
        try await Task.sleep(for: pause)
      } catch {
        return
      }
      await self?.ask(next)
    }
  }

  // The draft with `person` picked for the query, and where the caret goes.
  // A query that `draft` no longer holds, such as one a closed form left,
  // picks nothing.
  public func pick(_ person: Person, in draft: MentionDraft) -> (draft: MentionDraft, caret: Int)? {
    guard let query else { return nil }
    lookup?.cancel()
    self.query = nil
    guard draft.query(at: query.start + 1 + query.text.utf16.count) == query else { return nil }
    return draft.picking(person, for: query)
  }

  // Whether the last answer settles `query`: the same query, or a longer one
  // after an answer that held every match.
  private func answered(_ query: MentionQuery) -> Bool {
    guard let answer, answer.query.start == query.start else { return false }
    return answer.query.text == query.text
      || (query.text.hasPrefix(answer.query.text) && answer.people.count < Self.limit)
  }

  private func ask(_ query: MentionQuery) async {
    do throws(APIError) {
      let found = try await api.send(
        .mentionSuggestions(conversation: conversation, query: query.text)
      )
      answer = Answer(query: query, people: found.suggestions)
    } catch {
      // A list that fails to load leaves the field as it is, as on the web.
      return
    }
  }
}
