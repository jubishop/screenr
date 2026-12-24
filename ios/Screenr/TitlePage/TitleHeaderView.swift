import ScreenrKit
import SwiftUI

// The top of a title page: the poster, with the kind and year, US content
// rating, name, and the viewer's status beside it; the viewer's Recommend,
// review, top 10, and friend to watch it with; TMDB's score and the Rotten
// Tomatoes link; the synopsis; and which friends recommend or want to watch
// it.
struct TitleHeaderView: View {
  let friends: FriendActivity
  let header: TitleHeader
  let contentRating: String?
  let score: TMDBScore?
  let rottenTomatoes: URL?
  let model: TitlePageModel
  @Binding var isSynopsisOpen: Bool
  // Shows a friend's entry in the feed below.
  let showEntry: (FriendAction) -> Void
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      // Large text stacks the poster above the name and status.
      let layout =
        typeSize.isAccessibilitySize
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
        : AnyLayout(HStackLayout(alignment: .top, spacing: 16))
      layout {
        PosterImage(path: header.title.posterPath, name: header.title.name, width: 110)
        VStack(alignment: .leading, spacing: 4) {
          DetailsLine(details: header.details, rating: contentRating)
          Text(header.title.name)
            .font(.title2.bold())
          WatchStatusButton(header: header, model: model, look: .page) { model.sheet = .status }
            .disabled(model.write == .saving)
        }
      }
      TitleActions(header: header, model: model)
      VStack(alignment: .leading, spacing: 8) {
        TitleScoreLine(score: score, rottenTomatoes: rottenTomatoes)
        TitleSynopsis(text: header.overview, isOpen: $isSynopsisOpen)
      }
      FriendLineView(friends: friends, show: showEntry)
    }
  }
}

// The kind and year, then the US content rating, if any, in a thin outline of
// the line's own color and size, as on the web: "Movie · 2024 · PG-13". The
// rating moves beneath when the line is too narrow for it.
private struct DetailsLine: View {
  let details: String
  let rating: String?
  @ScaledMetric(relativeTo: .subheadline) private var inset = 4.0

  var body: some View {
    FlowLayout(spacing: 4, lineSpacing: 2) {
      Text(rating == nil ? details : "\(details) ·")
      if let rating {
        Text(rating)
          .padding(.horizontal, inset)
          .overlay {
            RoundedRectangle(cornerRadius: 4).strokeBorder(lineWidth: 1)
          }
      }
    }
    .font(.subheadline.weight(.semibold))
    .foregroundStyle(.muted)
  }
}

// Recommend, the review, and the top 10 as tiles, then the friend to watch the
// title with on a row of its own, since its words are the longest and change
// the most. One write runs at a time; a failure, the status's too, shows
// beneath them, and the page scrolls to it, since large text can put it past
// the screen's end from the control that failed. Withdrawing a top 10 title's
// Recommend asks first, in `leavingConfirmation(_:at:asking:)`.
private struct TitleActions: View {
  let header: TitleHeader
  let model: TitlePageModel
  @Environment(\.feedReveal) private var reveal

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Group {
        ActionTiles {
          Button {
            Task { await model.toggleRecommend(header) }
          } label: {
            Label(header.recommendShortName, systemImage: "hand.thumbsup")
          }
          .buttonStyle(.tile(chosen: header.recommended))
          .accessibilityLabel(header.recommendLabel)
          .leavingConfirmation(model, at: .recommend)
          Button {
            model.openReview(header)
          } label: {
            Label(header.reviewShortName, systemImage: header.review == nil ? "star" : "pencil")
          }
          .buttonStyle(.tile)
          // Adding also recommends the title; the listed state removes it from
          // the top 10 and keeps the Recommend.
          Button {
            Task { await model.changeTopTen(header) }
          } label: {
            Label(header.topTenShortName, systemImage: "trophy")
          }
          .buttonStyle(.tile(chosen: header.rank != nil))
          .accessibilityLabel(header.topTenLabel)
        }
        if let picks = header.picks {
          PickButton(picks: picks, header: header, model: model)
        }
      }
      .disabled(model.write == .saving)
      WriteFailure(message: model.failure?.message)
        .id(ActionFailure())
    }
    .onChange(of: model.failure) { _, failure in
      if failure != nil { reveal?.show(ActionFailure()) }
    }
  }
}

// The place of a failed change's message in the page.
private struct ActionFailure: Hashable {}

extension View {
  // The confirmation before a top 10 title's Recommend is withdrawn, or
  // switched away with its status, for the model's latest header, at the
  // control that asked. `asking` is false at another entry's controls, as
  // in a feed. The status sheet asks for itself while it shows. A failed
  // read keeps the page beneath the error, so the confirmation stays open.
  func leavingConfirmation(
    _ model: TitlePageModel,
    at control: LeavingControl,
    asking: Bool = true
  ) -> some View {
    modifier(LeavingConfirmationDialog(model: model, control: control, asking: asking))
  }

  // The status choices, the review form, the full top 10's replacement, or the
  // friends to watch it with, for the model's latest header. A screen presents
  // them outside its content, so a failed read beneath leaves them open with
  // the last header and the review's draft.
  func titleSheets(_ model: TitlePageModel) -> some View {
    modifier(TitleSheets(model: model))
  }
}

private struct TitleSheets: ViewModifier {
  @Bindable var model: TitlePageModel

  func body(content: Content) -> some View {
    content
      .keyboardSafeSheet(item: $model.sheet) { sheet in
        if let header = model.header {
          switch sheet {
          case .status: WatchStatusSheet(header: header, model: model)
          case .review: ReviewSheet(header: header, model: model)
          case .replace: TopTenReplaceSheet(header: header, model: model)
          case .picks: PicksSheet(header: header, model: model)
          }
        }
      }
  }
}

// The control a top 10 confirmation shows at: Recommend for a withdrawal,
// and the status button for a switch, as when the status sheet closes while
// it asks.
enum LeavingControl {
  case recommend
  case status

  func asks(_ leaving: TopTenLeaving) -> Bool {
    leaving.switchesStatus == (self == .status)
  }
}

private struct LeavingConfirmationDialog: ViewModifier {
  let model: TitlePageModel
  let control: LeavingControl
  let asking: Bool

  func body(content: Content) -> some View {
    content
      .confirmationDialog(
        leaving?.message ?? "",
        isPresented: Binding(
          get: { leaving != nil },
          set: { presented in if !presented, leaving != nil { model.leaving = nil } }
        ),
        titleVisibility: .visible,
        presenting: leaving
      ) { leaving in
        Button(leaving.action, role: .destructive) {
          guard let header = model.header else { return }
          Task { await model.confirm(leaving, for: header) }
        }
        Button("Cancel", role: .cancel) {}
      }
  }

  // What this control asks about, while no sheet shows.
  private var leaving: TopTenLeaving? {
    guard asking, model.sheet == nil, let leaving = model.leaving, control.asks(leaving) else {
      return nil
    }
    return leaving
  }
}

// "Recommended by Ben Ortiz (#1)" above "Cam Rivera wants to watch". Each
// name shows that friend's entry below. Hidden when no friend has either
// action. Each group wraps word by word.
private struct FriendLineView: View {
  let friends: FriendActivity
  let show: (FriendAction) -> Void

  var body: some View {
    if !friends.isEmpty {
      VStack(alignment: .leading, spacing: 2) {
        ForEach(Array(friends.lineGroups.enumerated()), id: \.offset) { _, group in
          FlowLayout(spacing: 0, lineSpacing: 0) {
            ForEach(Array(group.enumerated()), id: \.offset) { _, token in
              switch token {
              case .word(let word):
                Text(word)
                  .font(.subheadline)
              case .name(let friend, let spaced):
                Button {
                  show(friend)
                } label: {
                  Text(friend.displayName + (spaced ? " " : ""))
                }
                .buttonStyle(.feedText)
                .accessibilityLabel(friend.displayName)
              }
            }
          }
        }
      }
    }
  }
}
