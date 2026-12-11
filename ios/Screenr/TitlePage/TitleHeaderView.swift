import ScreenrKit
import SwiftUI

// The top of a title page: the poster, kind and year with the US content
// rating, name, and synopsis; the viewer's Recommend, top 10, status, and
// review; and which friends recommend or want to watch it.
struct TitleHeaderView: View {
  let friends: FriendActivity
  let header: TitleHeader
  let contentRating: String?
  let model: TitlePageModel
  // Shows a friend's entry in the feed below.
  let showEntry: (FriendAction) -> Void
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      // Large text stacks the poster above the name.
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
        }
      }
      Text(header.overview)
      TitleActions(header: header, model: model)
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

// Recommend, the top 10, the watch status, and the review. One write runs at
// a time; a failure shows beneath the buttons. Withdrawing a top 10 title's
// Recommend asks first, in `leavingConfirmation(_:)`.
private struct TitleActions: View {
  let header: TitleHeader
  let model: TitlePageModel

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      FlowLayout {
        Button {
          Task { await model.toggleRecommend(header) }
        } label: {
          Label(header.recommendLabel, systemImage: header.recommended ? "checkmark" : "plus")
        }
        .buttonStyle(.feedAction(chosen: header.recommended))
        // Adding also recommends the title; the listed state removes it from
        // the top 10 and keeps the Recommend.
        Button {
          Task { await model.changeTopTen(header) }
        } label: {
          Label(header.topTenLabel, systemImage: header.rank == nil ? "plus" : "checkmark")
        }
        .buttonStyle(.feedAction(chosen: header.rank != nil))
        // The chevron marks it as a menu of statuses, unlike its neighbors.
        Button {
          model.sheet = .status
        } label: {
          HStack(spacing: 6) {
            Label(header.statusLabel, systemImage: header.status == nil ? "plus" : "checkmark")
            MenuChevron()
          }
        }
        .buttonStyle(.feedAction(chosen: header.status != nil))
        .accessibilityIdentifier("watch-status")
        Button {
          model.openReview(header)
        } label: {
          Label(header.reviewLabel, systemImage: header.review == nil ? "star" : "pencil")
        }
        .buttonStyle(.feedAction)
      }
      .disabled(model.write == .saving)
      WriteFailure(message: model.failure?.message)
    }
  }
}

extension View {
  // The confirmation before a top 10 title's Recommend is withdrawn, for the
  // model's latest header. A screen presents it outside its content, so a
  // failed read beneath leaves it open. The status sheet asks for itself.
  func leavingConfirmation(_ model: TitlePageModel) -> some View {
    modifier(LeavingConfirmationDialog(model: model))
  }

  // The status choices, the review form, or the full top 10's replacement,
  // for the model's latest header. A screen presents them outside its
  // content, so a failed read beneath leaves them open with the last header
  // and the review's draft.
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
          }
        }
      }
  }
}

private struct LeavingConfirmationDialog: ViewModifier {
  let model: TitlePageModel

  func body(content: Content) -> some View {
    content
      .confirmationDialog(
        model.leaving?.message ?? "",
        isPresented: Binding(
          get: { model.leaving != nil && model.sheet == nil },
          set: { presented in if !presented { model.leaving = nil } }
        ),
        titleVisibility: .visible,
        presenting: model.leaving
      ) { leaving in
        Button(leaving.action, role: .destructive) {
          guard let header = model.header else { return }
          Task { await model.confirm(leaving, for: header) }
        }
        Button("Cancel", role: .cancel) {}
      }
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
