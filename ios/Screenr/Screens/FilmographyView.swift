import ScreenrKit
import SwiftUI

// The page of someone in a title's cast and crew, `/filmography/<TMDB person
// ID>`: who they are, the posters of what they are known for, and every movie
// and show they acted in, directed, or created, newest first.
struct FilmographyView: View {
  let model: ScreenModel
  // Kept outside the screen's content, so they outlive a failed read.
  @State private var filter = TitleKindFilter.all
  @State private var isBioOpen = false

  var body: some View {
    ScreenContent(model: model) { screen in
      if case .filmography(let page) = screen.content {
        FilmographyPage(page: page, filter: $filter, isBioOpen: $isBioOpen)
          .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
              ShareButton(destination: page.person.destination, subject: page.person.name)
            }
          }
      }
    }
    // The heading names the person, so the bar's title stays small.
    .toolbarTitleDisplayMode(.inline)
  }
}

private struct FilmographyPage: View {
  private static let margin = 16.0

  let page: FilmographyScreen
  @Binding var filter: TitleKindFilter
  @Binding var isBioOpen: Bool

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 28) {
        VStack(alignment: .leading, spacing: 16) {
          PersonHeading(person: page.person)
          if let biography = page.person.biography {
            TitleSynopsis(text: biography, isOpen: $isBioOpen, identifier: "bio")
          }
        }
        .padding(.horizontal, Self.margin)
        if !page.knownFor.isEmpty {
          KnownForSection(titles: page.knownFor, margin: Self.margin)
        }
        AllTitlesSection(page: page, filter: $filter)
          .padding(.horizontal, Self.margin)
      }
      .padding(.vertical, Self.margin)
    }
  }
}

// The photo beside the name and department, or above them at the accessibility
// sizes and wherever a word would break beside it.
private struct PersonHeading: View {
  let person: FilmographyPerson
  @ScaledMetric private var photo = 84.0
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HeadingLayout(stacks: typeSize.isAccessibilitySize, alignment: .center) {
      PersonPhoto(path: person.photoPath, name: person.name, width: photo)
      PersonHeadingText(name: person.name, department: person.department)
      PersonHeadingText(
        name: person.name.wordPerLine,
        department: person.department?.wordPerLine
      )
      .hidden()
    }
  }
}

private struct PersonHeadingText: View {
  let name: String
  let department: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(name)
        .font(.title2.bold())
      if let department {
        Text(department)
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(.muted)
      }
    }
  }
}

private struct KnownForSection: View {
  let titles: [KnownForTitle]
  let margin: CGFloat
  @ScaledMetric private var poster = NamedPoster.width

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Known for")
        .font(.title3.bold())
        .padding(.horizontal, margin)
      SidewaysRow(items: titles, picture: poster, place: .leading, margin: margin) { title in
        NavigationLink(value: title.destination) {
          NamedPoster(path: title.posterPath, name: title.name)
        }
        .buttonStyle(.plain)
      } words: { title in
        PosterName(name: title.name.wordPerLine)
      }
    }
  }
}

// Every title under the All, Movies, and TV filter, or why none shows. Someone
// with no titles at all gets no filter.
private struct AllTitlesSection: View {
  let page: FilmographyScreen
  @Binding var filter: TitleKindFilter

  var body: some View {
    let titles = page.titles(filter)
    let empty = page.emptyMessage(.all)
    VStack(alignment: .leading, spacing: 4) {
      VStack(alignment: .leading, spacing: 12) {
        Text("All titles")
          .font(.title3.bold())
        if empty == nil {
          TitleKindPicker(filter: $filter, width: .page)
        }
        if let message = empty ?? page.emptyMessage(filter) {
          Text(message)
            .foregroundStyle(.muted)
        }
      }
      LazyVStack(alignment: .leading, spacing: 0) {
        ForEach(titles) { title in
          VStack(alignment: .leading, spacing: 0) {
            NavigationLink(value: title.destination) {
              TitleRow(
                title: title.title,
                viewing: nil,
                release: nil,
                score: title.tmdbScore,
                matchingServiceIds: [],
                comingServices: [],
                role: title.role
              )
              .padding(.vertical, 8)
              .frame(maxWidth: .infinity, alignment: .leading)
              .contentShape(.rect)
            }
            .buttonStyle(.plain)
            if title.id != titles.last?.id { Divider() }
          }
        }
      }
    }
  }
}
