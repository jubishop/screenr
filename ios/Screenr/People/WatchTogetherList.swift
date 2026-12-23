import ScreenrKit
import SwiftUI

// Watch together's At home list: the two people, the At home and In theaters
// switch, the All, Movies, and TV filter, a prompt to save streaming services,
// and Our picks; then the other titles both want to watch, with their count,
// under Ready to watch, Not on your services, and Availability unknown, or why
// none shows.
struct WatchTogetherList: View {
  let page: WatchTogetherScreen
  // The screen the list is on, which the switch replaces.
  let destination: Destination
  @Binding var filter: TitleKindFilter
  @Environment(ShellModel.self) private var shell

  var body: some View {
    let ourPicks = page.ourPicks(filter)
    let sections = page.sections(filter)
    List {
      Section {
        Participants(people: page.participants)
        Text(page.introduction)
        ListModePicker(destination: destination)
        TitleKindPicker(filter: $filter)
        if ourPicks == nil, sections.isEmpty { count }
        if !page.viewerHasServices {
          Button(WatchTogetherScreen.servicesPrompt) {
            shell.router.sheet = .settings
          }
        }
      }
      if let ourPicks {
        Section {
          ListSectionIntroduction(heading: ourPicks.heading, description: ourPicks.description)
          ForEach(ourPicks.picks) { pick in
            row(pick.listed, mark: ourPicks.mark(pick))
          }
        }
      }
      if ourPicks != nil || !sections.isEmpty {
        Section {
          VStack(alignment: .leading, spacing: 4) {
            if !sections.isEmpty { ListHeader(WatchTogetherScreen.sharedHeading) }
            count
          }
        }
      }
      ForEach(sections) { section in
        Section {
          ListSectionIntroduction(heading: section.heading, description: section.description)
          ForEach(section.titles) { row($0) }
        }
      }
      if let empty = page.empty(filter) {
        EmptyListSection(
          title: empty.title,
          message: empty.message,
          action: empty.action,
          destination: destination
        )
      }
      if ourPicks != nil || !sections.isEmpty { ViewingAttribution() }
    }
  }

  private var count: some View {
    Text(page.count(filter))
      .foregroundStyle(.muted)
  }

  private func row(_ title: SharedTitle, mark: String? = nil) -> some View {
    NavigationLink(value: title.destination) {
      TitleRow(
        title: title.title,
        viewing: title.viewing,
        release: title.release,
        score: title.tmdbScore,
        matchingServiceIds: title.matchingServiceIds,
        comingServices: title.comingServices,
        savedBy: .eitherPerson,
        mark: mark
      )
    }
  }
}

// The people a page is about, such as "Alice Park & Ben Ortiz" on Watch
// together, with their photos, each name opening a profile. At
// accessibility sizes the names move beneath the photos. The photos sit
// apart, since an overlapping photo hides part of the other's initial.
struct Participants: View {
  let people: [Person]
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
      : AnyLayout(HStackLayout(spacing: 12))
    layout {
      HStack(spacing: 4) {
        ForEach(people) { person in
          Avatar(person, size: 36)
        }
      }
      ProfileLinksText(people: people, separator: " & ")
        .font(.headline)
    }
  }
}
