import ScreenrKit
import SwiftUI

// What the title page's pick button opens: the friends the title is saved
// with, or those to pick from. A feed entry's status sheet leads to the same
// lists. Each change closes the sheet and then saves.
struct PicksSheet: View {
  let header: TitleHeader
  let model: TitlePageModel

  var body: some View {
    NavigationStack {
      PickStepList(step: header.picks?.firstStep ?? .choose, header: header, model: model)
        .toolbar { CloseButton() }
        .navigationDestination(for: TitlePicks.Step.self) { step in
          PickStepList(step: step, header: header, model: model)
        }
    }
  }
}

// A feed entry's pick, the first row of its status sheet: with a friend to
// offer, a tap saves the title with them, and the arrow at the row's end
// leads to the friends to pick from. Otherwise the row leads to the friends
// the title is saved with, or those to pick from.
struct PickRow: View {
  let picks: TitlePicks
  let header: TitleHeader
  let model: TitlePageModel
  // The status sheet's screens.
  @Binding var path: [TitlePicks.Step]

  var body: some View {
    if let offered = picks.offered {
      HStack(spacing: 8) {
        Button {
          Task { await model.changePick(.save, with: offered, for: header) }
        } label: {
          PickLabel(picks: picks)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(.rect)
        }
        .accessibilityIdentifier("pick")
        Button {
          path.append(picks.firstStep)
        } label: {
          Image(systemName: "chevron.right")
            .fontWeight(.semibold)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(.rect)
        }
        .accessibilityLabel(TitlePicks.otherFriendsLabel)
      }
      // Each button takes only its own taps, not the row's.
      .buttonStyle(.borderless)
    } else {
      NavigationLink(value: picks.firstStep) {
        PickLabel(picks: picks)
          .foregroundStyle(.tint)
      }
      .accessibilityIdentifier("pick")
    }
  }
}

// One of a title's two lists of friends, for the model's latest header.
struct PickStepList: View {
  let step: TitlePicks.Step
  let header: TitleHeader
  let model: TitlePageModel

  var body: some View {
    Group {
      if let picks = header.picks {
        switch step {
        case .saved: SavedPicksList(picks: picks, header: header, model: model)
        case .choose: PickFriendList(picks: picks, header: header, model: model)
        }
      }
    }
    .disabled(model.write == .saving)
    .navigationTitle(TitlePicks.heading)
    .toolbarTitleDisplayMode(.inline)
  }
}

// The friends the title is saved with, each with the list the two share and
// what the member can do with the pick, then Save with another friend.
private struct SavedPicksList: View {
  let picks: TitlePicks
  let header: TitleHeader
  let model: TitlePageModel
  @Environment(ShellModel.self) private var shell

  var body: some View {
    List {
      Section {
        Text(TitlePicks.savedNote)
      }
      ForEach(picks.saved) { friend in
        let name = picks.savedName(of: friend)
        Section {
          PickFriendRow(person: friend) { ListHeader(name) }
          action("See our list", for: name) {
            model.sheet = nil
            shell.router.open(.watchTogether(with: [friend.username]))
          }
          action("Watched together", for: name) {
            change(.watched(finishedOn: CalendarDay.today()), with: friend)
          }
          action("Remove from our list", for: name, role: .destructive) {
            change(.remove, with: friend)
          }
        }
      }
      if !picks.unsaved.isEmpty {
        Section {
          NavigationLink(value: TitlePicks.Step.choose) {
            Text("Save with another friend")
              .foregroundStyle(.tint)
          }
        }
      }
    }
  }

  private func change(_ change: PickChange, with friend: Person) {
    Task { await model.changePick(change, with: friend, for: header) }
  }

  // Each friend has the same actions, so an action's label names its friend.
  private func action(
    _ title: String,
    for name: String,
    role: ButtonRole? = nil,
    perform: @escaping () -> Void
  ) -> some View {
    Button(role: role, action: perform) {
      ActionRowText(title, role: role)
    }
    .accessibilityLabel("\(title), \(name)")
  }
}

// The friends to save the title with, by the last one picked and then by
// name, with a search over names and usernames.
private struct PickFriendList: View {
  let picks: TitlePicks
  let header: TitleHeader
  let model: TitlePageModel
  @State private var query = ""

  var body: some View {
    let choices = picks.choices(matching: query)
    List {
      Section {
        Text(TitlePicks.choiceNote(for: header.title))
      }
      Section {
        ForEach(choices) { friend in
          Button {
            Task { await model.changePick(.save, with: friend, for: header) }
          } label: {
            PickFriendRow(person: friend) {
              PersonName(person: friend)
                .foregroundStyle(Color.primary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(.rect)
          }
          .accessibilityIdentifier("pick-\(friend.username)")
        }
        if choices.isEmpty {
          Text("No friend matches.")
        }
      }
    }
    .searchable(
      text: $query,
      placement: .navigationBarDrawer(displayMode: .always),
      prompt: "Search friends"
    )
  }
}

// A friend's photo beside their name. Accessibility sizes leave out the
// photo, as the pick button does, so a long name breaks only between words.
private struct PickFriendRow<Name: View>: View {
  let person: Person
  @ViewBuilder let name: () -> Name
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    HStack(spacing: 12) {
      if !size.isAccessibilitySize { Avatar(person, size: 40) }
      name()
    }
  }
}
