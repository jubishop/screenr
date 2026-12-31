import ScreenrKit
import SwiftUI

// One of Circle's posts, built around its title's poster, which gives it its
// colors. A written review has the poster across the screen, with the words
// over its lower part; a post without a title has its words alone; and
// everything else is a row beside the poster, with the author's words or the
// title's synopsis. The post's actions stand down its trailing edge, and the
// open reactions and the discussion follow beneath. At accessibility sizes the
// poster moves above the text and the actions below it.
struct CirclePost: View {
  let feed: FeedModel
  let entry: FeedEntry
  let viewer: String
  let top: TopPost
  // The reply a permalink names in this entry, or nil.
  var targetReply: String?
  // Whether a permalink names this entry, which then shows outlined.
  var highlighted = false

  // A poster loaded for this post, or nil for one that didn't load.
  private struct Loaded {
    let url: URL?
    let pixels: Int
    let art: PosterArt?
  }

  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.displayScale) private var displayScale
  @Environment(\.imageSource) private var images
  @Environment(\.posterImages) private var posters
  @State private var loaded: Loaded?
  // Whether this is the post right beneath the bar.
  @State private var isTop = false

  private var item: FeedItem { entry.item }
  private var isLarge: Bool { size.isAccessibilitySize }

  var body: some View {
    let request = images.largePoster(item.posterPath)
    let pixels =
      item.circleForm == .row && !isLarge
      ? Int(CircleRow.posterWidth * displayScale) : Self.widePixels
    let poster = poster(request, pixels: pixels)
    let look = TopPost.Look(entry: item.id, palette: poster.palette, glow: poster.glow)
    VStack(alignment: .leading, spacing: 0) {
      post(poster)
      if feed.showsReactions(of: item) {
        ReactionStrip(
          feed: feed,
          target: ReactionTarget(entry: item.id),
          summary: item.reactions,
          viewer: viewer
        )
      }
      if !rowFailures.isEmpty {
        Failures(messages: rowFailures)
          .padding(.horizontal, 16)
          .padding(.vertical, 10)
      }
      if !feed.isHidden(item) {
        ThreadView(feed: feed, entry: entry, viewer: viewer, targetReply: targetReply)
          .padding(.horizontal, 16)
          .padding(.vertical, 12)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .background { PosterGround(palette: poster.palette, glow: poster.glow) }
    .overlay {
      if highlighted {
        Rectangle()
          .strokeBorder(Color(poster.palette.accent), lineWidth: 3)
          .allowsHitTesting(false)
      }
    }
    .tint(Color(poster.palette.accent))
    .environment(\.posterPalette, poster.palette)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("entry-\(item.id)")
    .task(id: "\(pixels) \(request?.url?.absoluteString ?? "")") {
      guard let request else { return }
      let art = await posters.art(request, pixels: pixels)
      guard !Task.isCancelled else { return }
      withAnimation(.easeOut(duration: 0.25)) {
        loaded = Loaded(url: request.url, pixels: pixels, art: art)
      }
    }
    // The shared cache keeps posters within its limits, rather than each post
    // the reader has scrolled past.
    .onDisappear { loaded = nil }
    .onGeometryChange(for: Bool.self) { proxy in
      let frame = proxy.frame(in: .scrollView)
      return frame.minY < 1 && frame.maxY >= 1
    } action: {
      isTop = $0
    }
    .onChange(of: isTop ? look : nil, initial: true) { _, look in
      if let look { top.show(look) }
    }
  }

  // TMDB's file for a poster across the screen, which no iPhone draws smaller.
  private static let widePixels = 780

  private func poster(_ request: URLRequest?, pixels: Int) -> PostPoster {
    guard let title = item.title else { return .untitled }
    guard let request else { return .missing(PosterPalette(standInFor: title.id)) }
    if let loaded, loaded.url == request.url, loaded.pixels == pixels {
      guard let art = loaded.art else { return .missing(PosterPalette(standInFor: title.id)) }
      return .loaded(art)
    }
    if let art = posters.cached(request, pixels: pixels) { return .loaded(art) }
    return .loading(posters.cachedColors(request))
  }

  // Whether the title has a poster, loaded or not, so loading one, or failing
  // to, moves nothing.
  private var hasPoster: Bool { images.largePoster(item.posterPath) != nil }

  @ViewBuilder
  private func post(_ poster: PostPoster) -> some View {
    // The reader's place for the entry's title, which its actions show.
    let header = TitleHeader(item)
    if isLarge {
      LargePost(poster: hasPoster ? poster : nil, item: item) {
        details(.large)
        rail(header, .line)
        if !menuFailures(header).isEmpty { Failures(messages: menuFailures(header)) }
      }
    } else {
      switch item.circleForm {
      case .row:
        CircleRow {
          titleLink { PosterPicture(poster: poster, name: item.titleName ?? "") }
          VStack(alignment: .leading, spacing: 0) {
            Failures(messages: menuFailures(header))
            details(.row)
          }
          rail(header, .column)
          menu(header)
        }
      case .review, .words:
        CircleReview(
          fade: hasPoster ? .review : nil,
          isLong: wordSize == .small && !feed.isHidden(item)
        ) {
          titleLink {
            PosterPicture(poster: poster, name: item.titleName ?? "")
              .faded(.review)
              .overlay(alignment: .topTrailing) { CornerShade() }
          }
          VStack(alignment: .leading, spacing: 0) {
            CircleWords(feed: feed, item: item, size: wordSize)
          }
          VStack(alignment: .leading, spacing: 4) {
            if let title = item.title {
              CircleTitle(item: item, title: title, sizes: .review)
            }
            CircleByline(entry: entry)
          }
          rail(header, .column)
          menu(header)
          VStack(spacing: 0) {
            if !menuFailures(header).isEmpty {
              Failures(messages: menuFailures(header))
                .padding(10)
                .background(
                  Color(poster.palette.ground),
                  in: RoundedRectangle(cornerRadius: 12)
                )
            }
          }
        }
      }
    }
  }

  // Opens the title's page from its poster, or its stand-in in a row. The name
  // beside it does the same, so only that shows in accessibility.
  @ViewBuilder
  private func titleLink(@ViewBuilder _ picture: () -> some View) -> some View {
    if let title = item.title, hasPoster || item.circleForm == .row {
      NavigationLink(value: title.destination) { picture() }
        .buttonStyle(.plain)
        .accessibilityHidden(true)
    } else {
      Color.clear
    }
  }

  // The words or synopsis with the title and author, beside or beneath the
  // poster.
  @ViewBuilder
  private func details(_ place: DetailsPlace) -> some View {
    let isBare = !hasWords && synopsis == nil
    // Without a synopsis, the title settles at the row's foot.
    if place == .row, isBare { Spacer(minLength: 0) }
    if let title = item.title {
      CircleTitle(item: item, title: title, sizes: place == .row ? .row : .large)
    }
    if hasWords {
      CircleWords(feed: feed, item: item, size: item.circleForm == .row ? .row : wordSize)
        .padding(.top, place == .row ? 9 : 0)
    } else if let synopsis {
      Synopsis(text: synopsis, lines: item.content.rating == nil ? 4 : 3)
        .padding(.top, place == .row ? 9 : 0)
    }
    if place == .row, !isBare { Spacer(minLength: 0) }
    CircleByline(entry: entry)
      .padding(.top, place == .row ? 2 : 0)
  }

  private enum DetailsPlace {
    case row
    case large
  }

  // Whether the entry has words of its own, or a cover or a removal in their
  // place.
  private var hasWords: Bool {
    !(item.content.body ?? "").isEmpty || feed.isHidden(item) || item.removedLabel != nil
  }

  private var wordSize: CircleWordSize { CircleWordSize(item.content.body ?? "") }

  private var synopsis: String? {
    guard let overview = item.overview, !overview.isEmpty else { return nil }
    return overview
  }

  private func rail(_ header: TitleHeader?, _ arrangement: CircleIconArrangement) -> some View {
    CircleRail(
      feed: feed,
      entry: entry,
      viewer: viewer,
      header: header,
      arrangement: arrangement
    )
  }

  private func menu(_ header: TitleHeader?) -> some View {
    EntryMenu(feed: feed, item: item, viewer: viewer, header: header)
      .equatable()
  }

  // The ⋯ menu's failures, which show beside it.
  private func menuFailures(_ header: TitleHeader?) -> [String] {
    var messages = [feed.titleFailure(for: item, at: .recommend)]
    if let header { messages.append(feed.titleActions.reviewFailure(for: header, on: item.id)) }
    messages.append(feed.failure(for: .entry(item.id)))
    return messages.compactMap(\.self)
  }

  // The other actions' failures, which show beneath them.
  private var rowFailures: [String] {
    [
      feed.titleFailure(for: item, at: .status), feed.titleFailure(for: item, at: .pick),
      feed.state(of: ReactionTarget(entry: item.id)).failure,
    ]
    .compactMap(\.self)
  }
}

private struct Failures: View {
  let messages: [String]

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      ForEach(messages, id: \.self) { WriteFailure(message: $0) }
    }
  }
}

private struct Synopsis: View {
  let text: String
  let lines: Int
  @Environment(\.posterPalette) private var palette

  var body: some View {
    Text(text)
      .font(.footnote)
      .foregroundStyle(Color(palette.soft))
      .multilineTextAlignment(.leading)
      .lineLimit(lines)
      .fixedSize(horizontal: false, vertical: true)
      .accessibilityIdentifier("synopsis")
  }
}

// Darkens a poster's corner behind ⋯, which a bright one would hide.
private struct CornerShade: View {
  @Environment(\.posterPalette) private var palette

  var body: some View {
    let ground = Color(palette.ground)
    RadialGradient(
      stops: [
        .init(color: ground.opacity(0.8), location: 0),
        .init(color: ground.opacity(0.7), location: 0.35),
        .init(color: ground.opacity(0), location: 1),
      ],
      center: .topTrailing,
      startRadius: 0,
      endRadius: 130
    )
    .frame(width: 130, height: 130)
    .allowsHitTesting(false)
  }
}
