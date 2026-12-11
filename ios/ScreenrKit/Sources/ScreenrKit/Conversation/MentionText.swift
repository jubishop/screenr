import Foundation

extension AttributedString {
  // `body` with each mention emphasized and linking to the friend's profile
  // or the title's page, by the page's link, which the app opens itself. A
  // mention whose place doesn't fit the text, or of a type this build doesn't
  // know, stays plain text.
  public init(body: String, mentions: [Mention]) {
    self.init()
    var shown = body.startIndex
    for mention in mentions.sorted(by: { $0.start < $1.start }) {
      guard let destination = mention.destination,
        let start = Self.index(body, mention.start), start >= shown,
        let end = Self.index(body, mention.start + mention.length), start < end
      else { continue }
      self += AttributedString(String(body[shown..<start]))
      var name = AttributedString(String(body[start..<end]))
      name.link = destination.shareURL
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

extension Mention {
  // The friend's profile or the title's page that the mention opens, or nil
  // for one this build can't open.
  public var destination: Destination? {
    switch type {
    case .member:
      guard let username else { return nil }
      return .profile(username: username)
    case .title:
      guard let titleId else { return nil }
      return .title(id: titleId)
    case .unknown:
      return nil
    }
  }
}
