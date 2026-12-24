import Foundation
import Testing

@testable import ScreenrKit

// Watch together's filter, sections, count, and empty states, in the web's
// words, from the checked-in fixtures.
struct WatchTogetherTests {
  private func page(_ fixture: String) throws -> WatchTogetherScreen {
    guard case .watchTogether(let page) = try screen(fixture).content else {
      throw FeedFixtureError(description: "\(fixture) is not Watch together")
    }
    return page
  }

  @Test func groupsSharedTitlesByWhetherTheyCanWatchThem() throws {
    let page = try page("screen/watch-together/default")

    #expect(page.participants.map(\.username) == ["alice", "ben"])
    let sections = page.sections(.all)
    #expect(sections.map(\.access) == [.available, .unknown])
    #expect(sections.map(\.heading) == ["Ready to watch", "Availability unknown"])
    #expect(
      sections.map { $0.titles.map(\.title.name) } == [["The Quiet Orchard"], ["Glass Meridian"]]
    )
    #expect(
      sections.first?.description
        == "On a service either of you has, or free. Newest shared matches first."
    )
    #expect(page.count(.all) == "2 shared titles")
    #expect(page.empty(.all) == nil)
    #expect(page.ourPicks(.all) == nil)
  }

  // Our picks leads with every title either saved for the two of them, newest
  // first, saying who added each. One they both want to watch shows and counts
  // only there.
  @Test func listsOurPicksApartFromTheOtherSharedTitles() throws {
    let page = try page("screen/watch-together/picks")

    let ours = try #require(page.ourPicks(.all))
    #expect(ours.heading == "Our picks")
    #expect(ours.description == "Saved just for the two of you. Newest first.")
    #expect(ours.picks.map(\.listed.title.name) == ["Harbor Lights", "The Quiet Orchard"])
    #expect(ours.picks.map(ours.mark) == ["Added by Ben Ortiz", "Added by you"])
    #expect(ours.picks.last?.listed.matchingServiceIds == ["service:hulu"])
    #expect(WatchTogetherScreen.sharedHeading == "Both want to watch")
    #expect(page.titles.map(\.title.name) == ["Glass Meridian", "The Quiet Orchard"])
    #expect(page.titles(.all).map(\.title.name) == ["Glass Meridian"])
    #expect(page.sections(.all).map(\.access) == [.unknown])
    #expect(page.count(.all) == "1 shared title")
    #expect(page.empty(.all) == nil)

    // The filter covers the picks too.
    #expect(page.ourPicks(.movies)?.picks.map(\.id) == ["movie:103"])
    #expect(page.ourPicks(.tv)?.picks.map(\.id) == ["tv:201"])
    #expect(page.empty(.tv)?.title == "No shared TV shows yet.")
  }

  @Test func saysWhenEverySharedTitleIsAPick() throws {
    let page = try page("screen/watch-together/all-picked")

    #expect(page.ourPicks(.all)?.picks.count == 2)
    #expect(page.sections(.all).isEmpty)
    #expect(page.count(.all) == "0 shared titles")
    let empty = WatchTogetherEmpty(
      title: "All in Our picks.",
      message: "Every title here that you both want to watch is one you saved for the two of you.",
      action: nil
    )
    #expect(page.empty(.all) == empty)
    #expect(page.empty(.movies) == empty)
    // They share no show, picked or not.
    #expect(page.ourPicks(.tv) == nil)
    #expect(page.empty(.tv)?.title == "No shared TV shows yet.")
  }

  // An older server sends no picks, and every shared title stays listed.
  @Test func readsAServerWithoutPicks() throws {
    let body = try JSONDecoder()
      .decode(JSONValue.self, from: try TestFixtures.body("screen/watch-together/picks"))
    let screen = try ScreenrJSON.decoder()
      .decode(Screen.self, from: try JSONEncoder().encode(body.merging(["picks": .null])))
    guard case .watchTogether(let page) = screen.content else {
      Issue.record("Expected Watch together")
      return
    }

    #expect(page.ourPicks(.all) == nil)
    #expect(page.count(.all) == "2 shared titles")
  }

  @Test func filtersByKind() throws {
    let page = try page("screen/watch-together/default")

    #expect(page.count(.movies) == "2 shared titles")
    #expect(page.titles(.tv).isEmpty)
    #expect(page.sections(.tv).isEmpty)
    #expect(page.count(.tv) == "0 shared titles")
    #expect(
      page.empty(.tv)
        == WatchTogetherEmpty(
          title: "No shared TV shows yet.",
          message: "Try All to see your other shared choices.",
          action: nil
        )
    )
  }

  @Test func saysWhenNothingIsShared() throws {
    let page = try page("screen/watch-together/nothing-shared")

    #expect(page.hasSharedTitles == false)
    #expect(page.sections(.all).isEmpty)
    #expect(page.count(.all) == "0 shared titles")
    #expect(
      page.empty(.all)
        == WatchTogetherEmpty(
          title: "No shared titles yet.",
          message: "When you both add a title to Want to watch, it will appear here.",
          action: .findTitle
        )
    )
    #expect(page.empty(.movies)?.title == "No shared titles yet.")
  }

  // When every shared title is a movie only in theaters, At home lists none
  // and points to In theaters, whatever the filter.
  @Test func pointsToInTheatersWhenEverySharedTitleIsOnlyInTheaters() throws {
    let page = try page("screen/watch-together/theaters-only")

    #expect(page.hasSharedTitles == true)
    #expect(page.sections(.all).isEmpty)
    #expect(page.count(.all) == "0 shared titles")
    let empty = WatchTogetherEmpty(
      title: "Only in theaters right now.",
      message:
        "The movies you both want to watch are in US theaters now, with no way to watch them at "
        + "home yet.",
      action: .inTheaters
    )
    #expect(page.empty(.all) == empty)
    #expect(page.empty(.tv) == empty)
  }

  @Test func namesEachSection() throws {
    let unmatched = WatchTogetherSection(access: .unmatched, titles: [], countsFreeServices: true)
    #expect(unmatched.heading == "Not on your services")
    #expect(
      unmatched.description == "No listed options match your saved services or offer free viewing."
    )
    #expect(
      WatchTogetherSection(access: .unknown, titles: [], countsFreeServices: true).description
        == "We could not confirm viewing options for these shared titles."
    )
    #expect(
      try page("screen/watch-together/default").introduction
        == "Titles you saved for the two of you, then everything you both want to watch. Your "
        + "services and free options first, then your other shared titles."
    )
    #expect(TitleKindFilter.allCases.map(\.label) == ["All", "Movies", "TV"])
  }

  // With the viewer's Count free services off, a title free only on a
  // service neither person saved is not ready to watch, and the page names
  // only their services.
  @Test func leavesOutFreeServicesWhenTheViewersSettingDoes() throws {
    let page = try page("screen/watch-together/without-free")

    #expect(!page.countsFreeServices)
    #expect(
      page.introduction
        == "Titles you saved for the two of you, then everything you both want to watch. Your "
        + "services first, then your other shared titles."
    )
    let sections = page.sections(.all)
    #expect(sections.map(\.access) == [.available, .unmatched, .unknown])
    #expect(sections.map { $0.titles.map(\.title.name) }.dropFirst().first == ["Paper Lanterns"])
    #expect(
      sections.map(\.description).prefix(2) == [
        "On a service either of you has. Newest shared matches first.",
        "No listed options match your saved services.",
      ]
    )
  }

  // Each title marks the services either person saved.
  @Test func saysWhereEachSharedTitleStreams() throws {
    let page = try page("screen/watch-together/default")
    let orchard = try #require(page.titles.first { $0.title.name == "The Quiet Orchard" })
    let meridian = try #require(page.titles.first { $0.title.name == "Glass Meridian" })

    let lines = { (title: SharedTitle) in
      title.viewing.lines(matchingServices: title.matchingServiceIds, savedBy: .eitherPerson)
    }
    #expect(orchard.title.kindAndYear == "Movie · 2025")
    #expect(
      lines(orchard) == [
        .offers(.subs, [ListedService(name: "Hulu", saved: true)]),
        .includesSavedServices(.eitherPerson),
      ]
    )
    #expect(
      lines(orchard).map(\.text) == ["On Hulu", "Included in either person’s saved services"]
    )
    #expect(meridian.title.kindAndYear == "Movie · 2022")
    #expect(lines(meridian).map(\.text) == ["Viewing options unknown."])
  }
}
