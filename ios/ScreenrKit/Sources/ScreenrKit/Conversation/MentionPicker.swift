import Foundation
import Observation

// A friend an @ query suggests, or a title a # query does.
public enum MentionSuggestion: Hashable, Sendable, Identifiable {
  case person(Person)
  case title(MentionTitle)

  public var id: String {
    switch self {
    case .person(let person): "person-\(person.userId)"
    case .title(let title): "title-\(title.id)"
    }
  }

  func matches(_ query: String) -> Bool {
    switch self {
    case .person(let person): person.matchesMention(query)
    case .title(let title): title.matchesMention(query)
    }
  }
}

// A composer's @ and # suggestions, as on the web: after an @, the friends
// who can be mentioned whose display name has a word, or whose username,
// starting with the text after it; after a #, the titles the member has
// interacted with whose name has a word starting with it, most recent
// first. It asks the server once typing pauses, and narrows an answer that
// held every match as typing goes on. `conversation` is the entry a reply
// goes to, or nil for the member's own title comment, post, or review.
@MainActor
@Observable
public final class MentionPicker {
  private struct Answer {
    let query: MentionQuery
    let suggestions: [MentionSuggestion]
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

  // The friends, by display name, or the titles, most recent first, to list
  // beneath the field.
  public var suggestions: [MentionSuggestion] {
    guard let query, let answer, Self.same(answer.query, query) else { return [] }
    return answer.suggestions.filter { $0.matches(query.text) }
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

  // The draft with `suggestion` picked for the query, and where the caret
  // goes. A query that `draft` no longer holds, such as one a closed form
  // left, picks nothing.
  public func pick(_ suggestion: MentionSuggestion, in draft: MentionDraft) -> (
    draft: MentionDraft, caret: Int
  )? {
    guard let query else { return nil }
    lookup?.cancel()
    self.query = nil
    guard draft.query(at: query.start + 1 + query.text.utf16.count) == query else { return nil }
    switch suggestion {
    case .person(let person): return draft.picking(person, for: query)
    case .title(let title): return draft.picking(title, for: query)
    }
  }

  // Whether two queries start at the same symbol, so one's answer, narrowed,
  // serves the other.
  private static func same(_ answered: MentionQuery, _ query: MentionQuery) -> Bool {
    answered.start == query.start && answered.trigger == query.trigger
  }

  // Whether the last answer settles `query`: the same query, or a longer one
  // after an answer that held every match.
  private func answered(_ query: MentionQuery) -> Bool {
    guard let answer, Self.same(answer.query, query) else { return false }
    return answer.query.text == query.text
      || (query.text.hasPrefix(answer.query.text) && answer.suggestions.count < Self.limit)
  }

  private func ask(_ query: MentionQuery) async {
    do throws(APIError) {
      let suggestions: [MentionSuggestion]
      switch query.trigger {
      case .member:
        let found = try await api.send(
          .mentionSuggestions(conversation: conversation, query: query.text)
        )
        suggestions = found.suggestions.map(MentionSuggestion.person)
      case .title:
        let found = try await api.send(.titleMentionSuggestions(query: query.text))
        suggestions = found.suggestions.map(MentionSuggestion.title)
      }
      answer = Answer(query: query, suggestions: suggestions)
    } catch {
      // A list that fails to load leaves the field as it is, as on the web.
      return
    }
  }
}
