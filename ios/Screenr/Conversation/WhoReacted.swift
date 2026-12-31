import ScreenrKit
import SwiftUI

// Who reacted, beneath an entry's or reply's open reactions: a line of people,
// each with their photo, reaction, and name, which opens a sheet with everyone.
// It takes the same height for any number of people, and whether it shows is
// settled as the reactions open, so nothing moves the feed while they stay open.
struct WhoReacted: View {
  let feed: FeedModel
  // Nil when nobody has reacted, or the server doesn't say who.
  private let list: ReactorList?
  @State private var hasLine: Bool
  @ScaledMetric(relativeTo: .footnote) private var textSize: CGFloat = 13
  @ScaledMetric(relativeTo: .footnote) private var photoSize: CGFloat = 28
  @Environment(\.conversationLook) private var look
  @Environment(\.legibilityWeight) private var legibilityWeight

  init(feed: FeedModel, summary: [ReactionSummary], viewer: String) {
    let list = ReactorList(summary, viewer: viewer)
    self.feed = feed
    self.list = list
    _hasLine = State(initialValue: list != nil)
  }

  var body: some View {
    if hasLine {
      VStack(spacing: 0) {
        switch look {
        case .standard: Divider()
        case .circle: Color.white.opacity(0.25).frame(height: 0.5)
        }
        GeometryReader { place in
          if let list { line(list, in: place.size) }
        }
        .frame(height: max(50, textSize * 1.2 + 14))
      }
    }
  }

  private func line(_ list: ReactorList, in room: CGSize) -> some View {
    let sizes = ReactorSizes(
      text: textSize,
      // The names need the room more at large text sizes.
      photo: min(photoSize, 44),
      look: look,
      isBold: legibilityWeight == .bold
    )
    let line = ReactorLine(list, widths: sizes.widths(in: room.width))
    let isCutOff = if case .cutOff = line { true } else { false }
    return Button {
      feed.reactors = list
    } label: {
      HStack(spacing: sizes.gap) {
        ForEach(line.named) { reactor in
          ReactorLabel(reactor: reactor, isCutOff: isCutOff, sizes: sizes)
            .layoutPriority(1)
        }
        if let ending = line.ending {
          HStack(spacing: sizes.chevronGap) {
            Text(ending)
              .monospacedDigit()
              .lineLimit(1)
              // Only a count of everyone, at the largest text sizes, needs it.
              .minimumScaleFactor(line.named.isEmpty ? 0.6 : 1)
            Image(systemName: "chevron.right")
              .font(.system(size: sizes.text * 0.85, weight: .semibold))
              .frame(width: sizes.chevron)
          }
          .fixedSize(horizontal: !line.named.isEmpty, vertical: false)
          .frame(maxWidth: .infinity, alignment: line.named.isEmpty ? .leading : .trailing)
        }
      }
      .font(.system(size: sizes.text, weight: .semibold))
      .foregroundStyle(look == .circle ? Color.white : Color.primary)
      .frame(width: room.width, height: room.height, alignment: .leading)
      .contentShape(Rectangle())
    }
    .buttonStyle(.circleIcon)
    .accessibilityLabel(line.label)
    .accessibilityIdentifier("who-reacted")
  }
}

// The sizes of the line's parts, in points, which tell how many people fit.
private struct ReactorSizes {
  let text: CGFloat
  let photo: CGFloat
  let look: ConversationLook
  // Whether Bold Text thickens the words.
  let isBold: Bool

  let gap: CGFloat = 14
  let spacing: CGFloat = 7
  let chevronGap: CGFloat = 6
  var chevron: CGFloat { text * 0.7 }
  // In Circle, large enough to tell Wow from Sad, and how far it reaches past
  // the photo.
  var badge: CGFloat { photo * 0.62 }
  var overhang: CGFloat { photo * 0.2 }

  func widths(in line: CGFloat) -> ReactorLine.Widths {
    ReactorLine.Widths(
      line: line,
      gap: gap,
      // Room for about 10 letters.
      least: picture + spacing + text * 6,
      person: { picture + spacing + width(of: $0.name) },
      more: { width(of: ReactorLine.moreLabel($0)) + chevronGap + chevron }
    )
  }

  // A person's photo, with its badge in Circle, and the emoji beside it
  // elsewhere.
  private var picture: CGFloat {
    switch look {
    case .standard: photo + spacing + EmojiPicture.side(at: text)
    case .circle: photo + overhang
    }
  }

  // The width of a line of text, with a little to spare for rounding.
  private func width(of words: String) -> CGFloat {
    let font = UIFont.monospacedDigitSystemFont(ofSize: text, weight: isBold ? .heavy : .semibold)
    return (words as NSString).size(withAttributes: [.font: font]).width.rounded(.up) + 1
  }
}

private struct ReactorLabel: View {
  let reactor: Reactor
  // Whether the line has no room for the whole name.
  let isCutOff: Bool
  let sizes: ReactorSizes
  @Environment(\.posterPalette) private var palette

  var body: some View {
    let photo = Avatar(reactor.person, size: sizes.photo)
      // Its size already follows the text's.
      .dynamicTypeSize(.large)
    HStack(spacing: sizes.spacing) {
      switch sizes.look {
      case .standard:
        photo
        EmojiPicture(emoji: reactor.kind.emoji, size: sizes.text)
      case .circle:
        photo
          .overlay(alignment: .bottomTrailing) {
            // Clears the photo from around and behind the badge.
            Circle()
              .frame(width: sizes.badge + 4, height: sizes.badge + 4)
              .offset(x: sizes.overhang + 2, y: 4)
              .blendMode(.destinationOut)
          }
          .compositingGroup()
          .overlay(alignment: .bottomTrailing) {
            ReactionIcon(kind: reactor.kind, look: .filled, size: sizes.badge / 1.15)
              .frame(width: sizes.badge, height: sizes.badge)
              .offset(x: sizes.overhang, y: 2)
          }
          .padding(.trailing, sizes.overhang)
      }
      Text(reactor.name)
        .lineLimit(1)
        .fixedSize(horizontal: !isCutOff, vertical: false)
    }
    .foregroundStyle(tint)
  }

  // The reader's own name and badge stand out, as their reaction does above.
  private var tint: AnyShapeStyle {
    guard reactor.isViewer else { return AnyShapeStyle(.foreground) }
    return sizes.look == .circle ? AnyShapeStyle(Color(palette.accent)) : AnyShapeStyle(.tint)
  }
}

// An emoji drawn at a font's size as a picture, which is all it is here. Text
// would be held to a name's contrast, which an emoji's own colors don't have.
private struct EmojiPicture: View {
  let emoji: String
  let size: CGFloat

  var body: some View {
    let side = Self.side(at: size)
    // SwiftUI can draw it on its rendering thread, where a closure on the main
    // actor crashes the app.
    Image(size: CGSize(width: side, height: side)) { @Sendable [emoji, size] context in
      context.draw(
        Text(emoji).font(.system(size: size)),
        at: CGPoint(x: side / 2, y: side / 2)
      )
    }
  }

  static func side(at size: CGFloat) -> CGFloat { size * 1.3 }
}

extension View {
  // The sheet of everyone who reacted, for the line the reader tapped.
  func reactorSheet(_ feed: FeedModel, look: ConversationLook) -> some View {
    modifier(ReactorPresentation(feed: feed, look: look))
  }
}

private struct ReactorPresentation: ViewModifier {
  @Bindable var feed: FeedModel
  let look: ConversationLook
  @Environment(ShellModel.self) private var shell

  func body(content: Content) -> some View {
    content
      .keyboardSafeSheet(item: $feed.reactors) { list in
        ReactorSheet(list: list, look: look) { person in
          feed.reactors = nil
          shell.router.open(.profile(username: person.username))
        }
      }
  }
}

// Everyone who reacted, one to a row, each of which opens their profile. The
// reactions look as they do on the screen beneath.
private struct ReactorSheet: View {
  let list: ReactorList
  let look: ConversationLook
  let open: (Person) -> Void
  @ScaledMetric private var iconSize: CGFloat = 22

  var body: some View {
    NavigationStack {
      List(list.people) { reactor in
        Button {
          open(reactor.person)
        } label: {
          HStack(spacing: 12) {
            PersonLabel(person: reactor.person, name: reactor.name)
              .frame(maxWidth: .infinity, alignment: .leading)
            switch look {
            case .standard:
              EmojiPicture(emoji: reactor.kind.emoji, size: min(iconSize, 40))
            case .circle:
              ReactionIcon(kind: reactor.kind, look: .filled, size: min(iconSize, 40))
            }
          }
          .contentShape(Rectangle())
          // From the photo's edge, rather than the initial in it.
          .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
        }
        .buttonStyle(.plain)
        .listSectionSeparator(.hidden, edges: .top)
        .accessibilityLabel(
          "\(reactor.name), @\(reactor.person.username), \(reactor.kind.label)"
        )
      }
      .listStyle(.plain)
      .navigationTitle(list.title)
      .toolbarTitleDisplayMode(.inline)
    }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    // Below its full height, a sheet is glass, which the posters beneath show
    // through, too light or too dark for its words.
    .presentationBackground(Color(uiColor: .systemBackground))
  }
}
