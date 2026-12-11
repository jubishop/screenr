import Foundation

// A composer's text and the friends mentioned in it with @, as on the web:
// which friends an @ query matches, and how picking a friend and editing the
// text move the mentions. Places count UTF-16 code units, as the API does.
public struct MentionDraft: Hashable, Sendable {
  public var body: String
  public var mentions: [Mention]

  public init(body: String = "", mentions: [Mention] = []) {
    self.body = body
    self.mentions = mentions
  }

  // The longest query the suggestions answer.
  public static let queryLimit = 60

  // The @ query that ends at `caret`: the text after an @ that starts a
  // word, on one line and outside every mention, or nil without one.
  public func query(at caret: Int) -> MentionQuery? {
    let units = Array(body.utf16)
    guard caret >= 0, caret <= units.count else { return nil }
    let at = UInt16(UInt8(ascii: "@"))
    guard let start = units[..<caret].lastIndex(of: at) else { return nil }
    let query = String(decoding: units[(start + 1)..<caret], as: UTF16.self)
    guard query.utf16.count <= Self.queryLimit, !query.contains("\n") else { return nil }
    if let first = query.first, first.isWhitespace { return nil }
    if start > 0 {
      let before = String(decoding: units[..<start], as: UTF16.self)
      if let last = before.unicodeScalars.last,
        CharacterSet.alphanumerics.contains(last) || last == "_"
      {
        return nil
      }
    }
    guard !mentions.contains(where: { $0.start + $0.length > start && $0.start < caret }) else {
      return nil
    }
    return MentionQuery(start: start, text: query)
  }

  // The draft with `person` picked for the @ query: their current display
  // name replaces the @ and the query, followed by a space, where the caret
  // goes.
  public func picking(_ person: Person, for query: MentionQuery) -> (
    draft: MentionDraft, caret: Int
  ) {
    let units = Array(body.utf16)
    let end = min(query.start + 1 + query.text.utf16.count, units.count)
    let after = units[end...]
    let name = Array(person.displayName.utf16)
    let spaced = after.contains { _ in true } && Self.isSpace(after[after.startIndex])
    let inserted = name + (spaced ? [] : Array(" ".utf16))
    let shift = inserted.count - (end - query.start)
    let mention = Mention(
      start: query.start,
      length: name.count,
      userId: person.userId,
      username: person.username
    )
    let kept =
      mentions.filter { $0.start + $0.length <= query.start } + [mention]
      + mentions.filter { $0.start >= end }.map { $0.moved(by: shift) }
    return (
      MentionDraft(
        body: String(decoding: units[..<query.start] + inserted + after, as: UTF16.self),
        mentions: kept
      ),
      query.start + inserted.count
    )
  }

  // The draft after the field's text becomes `text`, as by typing, pasting,
  // or deleting. `selection` is where the selection was, if known, which
  // settles which of repeated letters changed. Mentions outside the change
  // keep their names. A picked mention edits as one unit: deleting into it
  // removes all of it, and any other change inside it turns it back into
  // plain text. The result's `caret` says where the caret goes when removing
  // a whole mention took more text than the field changed.
  public func editing(to text: String, near selection: Range<Int>? = nil) -> (
    draft: MentionDraft, caret: Int?
  ) {
    guard !mentions.isEmpty, text != body else {
      return (MentionDraft(body: text, mentions: mentions), nil)
    }
    let old = Array(body.utf16)
    let new = Array(text.utf16)
    let (from, to) = Self.change(from: old, to: new, near: selection)
    let insertedCount = new.count - (old.count - to) - from
    if insertedCount == 0 {
      // A deletion takes every mention it reaches whole.
      var start = from
      var end = to
      for mention in mentions where mention.start < to && mention.start + mention.length > from {
        start = min(start, mention.start)
        end = max(end, mention.start + mention.length)
      }
      let kept = mentions.filter { $0.start + $0.length <= start || $0.start >= end }
        .map { $0.start >= end ? $0.moved(by: start - end) : $0 }
      guard start != from || end != to else {
        return (MentionDraft(body: text, mentions: kept), nil)
      }
      return (
        MentionDraft(
          body: String(decoding: old[..<start] + old[end...], as: UTF16.self),
          mentions: kept
        ),
        start
      )
    }
    let shift = insertedCount - (to - from)
    let kept = mentions.compactMap { mention -> Mention? in
      if mention.start + mention.length <= from { return mention }
      if mention.start >= to { return mention.moved(by: shift) }
      return nil
    }
    return (MentionDraft(body: text, mentions: kept), nil)
  }

  // The draft cut to `limit` UTF-16 code units, as the field cuts typing,
  // without the mentions the cut reaches.
  public func prefix(utf16Limit limit: Int) -> MentionDraft {
    let cut = body.prefix(utf16Limit: limit)
    guard cut != body else { return self }
    let length = cut.utf16.count
    return MentionDraft(
      body: cut,
      mentions: mentions.filter { $0.start + $0.length <= length }
    )
  }

  // The range of `old` that became something else in `new`: the selection
  // replaced, the letters before or after the caret deleted, or else the
  // span between their common start and end.
  private static func change(
    from old: [UInt16],
    to new: [UInt16],
    near selection: Range<Int>?
  ) -> (Int, Int) {
    func fits(_ from: Int, _ to: Int) -> Bool {
      let tail = old.count - to
      guard from >= 0, from <= to, to <= old.count, new.count - tail >= from else { return false }
      return old[..<from].elementsEqual(new[..<from])
        && old[to...].elementsEqual(new[(new.count - tail)...])
    }
    if let selection {
      let caret = selection.lowerBound
      let lost = old.count - new.count
      let candidates: [(Int, Int)] =
        if !selection.isEmpty {
          // The selection replaced.
          [(caret, selection.upperBound)]
        } else if lost < 0 {
          // Typing or pasting at the caret.
          [(caret, caret)]
        } else {
          // Deleting before or after the caret.
          [(caret - lost, caret), (caret, caret + lost)]
        }
      if let change = candidates.first(where: { fits($0.0, $0.1) }) { return change }
    }
    let shortest = min(old.count, new.count)
    var tail = 0
    while tail < shortest, old[old.count - 1 - tail] == new[new.count - 1 - tail] { tail += 1 }
    var from = 0
    while from < shortest - tail, old[from] == new[from] { from += 1 }
    return (from, old.count - tail)
  }

  private static func isSpace(_ unit: UInt16) -> Bool {
    guard let scalar = Unicode.Scalar(unit) else { return false }
    return CharacterSet.whitespacesAndNewlines.contains(scalar)
  }
}

// An @ query: where its @ is, in UTF-16 code units, and the text after it.
public struct MentionQuery: Hashable, Sendable {
  public let start: Int
  public let text: String

  public init(start: Int, text: String) {
    self.start = start
    self.text = text
  }
}

extension Mention {
  fileprivate func moved(by shift: Int) -> Mention {
    Mention(type: type, start: start + shift, length: length, userId: userId, username: username)
  }
}

extension Person {
  // Whether `query` starts a word of the person's display name, or their
  // username, ignoring case. A word starts with a letter or digit that
  // follows anything else.
  public func matchesMention(_ query: String) -> Bool {
    guard !query.isEmpty else { return true }
    let wanted = query.lowercased()
    if username.lowercased().hasPrefix(wanted) { return true }
    let name = displayName.lowercased()
    var afterWord = false
    for index in name.indices {
      let wordy = name[index].isLetter || name[index].isNumber
      if wordy, !afterWord, name[index...].hasPrefix(wanted) { return true }
      afterWord = wordy
    }
    return false
  }
}
