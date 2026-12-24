import ScreenrKit
import SwiftUI

// An In theaters list on a Want to watch page or Watch together: the people,
// the introduction, and the At home and In theaters switch, then Watch
// together's Our picks, the count, the movies in theaters or why there are
// none, and Availability unknown.
// Each movie shows its release status and TMDB user score, without viewing
// options, and opens its title page.
struct InTheatersList: View {
  let people: [Person]
  let introduction: String
  let sections: InTheatersSections
  // The screen the list is on, which the switch replaces.
  let destination: Destination
  // The title page each movie opens.
  let open: (ReleaseTitle) -> Destination
  @Environment(ShellModel.self) private var shell

  var body: some View {
    List {
      Section {
        Participants(people: people)
        Text(introduction)
        ListModePicker(destination: destination)
        if sections.ourPicks == nil { count }
      }
      if let ourPicks = sections.ourPicks {
        Section {
          ListSectionIntroduction(heading: ourPicks.heading, description: ourPicks.description)
          ForEach(ourPicks.picks) { pick in
            MovieRow(title: pick.listed, mark: ourPicks.mark(pick), open: open)
          }
        }
        Section { count }
      }
      if let showing = sections.showing {
        MoviesSection(section: showing, mark: sections.mark, open: open)
      }
      if let empty = sections.empty {
        Section {
          VStack(alignment: .leading, spacing: 4) {
            ListHeader(empty.title)
            Text(empty.message)
          }
          if empty.offersFind {
            Button("Find a title") {
              shell.router.open(.search())
            }
          }
        }
      }
      if let unknown = sections.unknown {
        MoviesSection(section: unknown, mark: sections.mark, open: open)
      }
    }
  }

  private var count: some View {
    Text(sections.count)
      .foregroundStyle(.muted)
  }
}

// The movies in theaters or Availability unknown: its heading, what it holds,
// and its movies.
private struct MoviesSection: View {
  let section: InTheatersSection
  let mark: (ReleaseTitle) -> String?
  let open: (ReleaseTitle) -> Destination

  var body: some View {
    Section {
      ListSectionIntroduction(heading: section.heading, description: section.description)
      ForEach(section.titles) { title in
        MovieRow(title: title, mark: mark(title), open: open)
      }
    }
  }
}

private struct MovieRow: View {
  let title: ReleaseTitle
  // A note on the movie's place in the list, such as who saved a pick.
  let mark: String?
  let open: (ReleaseTitle) -> Destination

  var body: some View {
    NavigationLink(value: open(title)) {
      TitleRow(
        title: title.title,
        viewing: nil,
        release: title.release,
        score: title.tmdbScore,
        matchingServiceIds: [],
        comingServices: [],
        mark: mark
      )
    }
  }
}
