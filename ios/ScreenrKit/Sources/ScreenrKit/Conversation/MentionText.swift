import Foundation

extension AttributedString {
  // `body` with each friend's mention emphasized and linking to their
  // profile, by the profile's link, which the app opens itself. A mention
  // whose place doesn't fit the text, or of a type this build doesn't know,
  // stays plain text.
  public init(body: String, mentions: [Mention]) {
    self.init()
    var shown = body.startIndex
    for mention in mentions.sorted(by: { $0.start < $1.start }) {
      guard mention.type == .member, let username = mention.username,
        let start = Self.index(body, mention.start), start >= shown,
        let end = Self.index(body, mention.start + mention.length), start < end
      else { continue }
      self += AttributedString(String(body[shown..<start]))
      var name = AttributedString(String(body[start..<end]))
      name.link = Destination.profile(username: username).shareURL
      name.inlinePresentationIntent = .stronglyEmphasized
      self += name
      shown = end
    }
    self += AttributedString(String(body[shown...]))
  }

  // The character boundary `offset` UTF-16 code units into `text`, or nil.
  private static func index(_ text: String, _ offset: Int) -> String.Index? {
    guard offset >= 0,
      let unit = text.utf16.index(
        text.utf16.startIndex,
        offsetBy: offset,
        limitedBy: text.utf16.endIndex
      )
    else { return nil }
    return unit.samePosition(in: text)
  }
}
