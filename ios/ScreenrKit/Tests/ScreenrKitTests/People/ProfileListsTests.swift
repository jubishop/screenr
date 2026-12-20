import Foundation
import Testing

@testable import ScreenrKit

// A profile's Want to watch page At home, Watching, and Recommends: every
// title in one list, the All, Movies, and TV and My services filters, the
// count, and the empty states, in the web's words, from the checked-in
// fixtures.
struct ProfileListsTests {
  private func page(_ fixture: String) throws -> (ProfileListPage, viewer: String) {
    let screen = try screen(fixture)
    guard let page = ProfileListPage(screen.content) else {
      throw FeedFixtureError(description: "\(fixture) is not a profile title list")
    }
    return (page, screen.user.userId)
  }

  private static let myServices = {
    var filters = ProfileListFilters()
    filters.services = .myServices
    return filters
  }()

  private static func filters(_ kind: TitleKindFilter, _ services: ServiceFilter)
    -> ProfileListFilters
  {
    var filters = ProfileListFilters()
    filters.kind = kind
    filters.services = services
    return filters
  }

  // Every title shows, whatever the viewer can watch, and the filters start
  // at All and off.
  @Test func listsEveryOneOfTheViewersOwnWantToWatchTitles() throws {
    let (page, viewer) = try page("screen/want-to-watch/own")
    let filters = ProfileListFilters()

    #expect(filters == Self.filters(.all, .allServices))
    #expect(page.list == .wantToWatch)
    #expect(page.introduction(viewer: viewer) == "Titles you want to watch, newest first.")
    let titles = page.titles(filters)
    #expect(titles.map(\.title.name) == ["Glass Meridian", "The Quiet Orchard"])
    #expect(titles.map(\.access) == [.unknown, .available])
    #expect(titles.last?.release?.text == "In theaters · Digital Nov 20")
    #expect(titles.last?.tmdbScore?.text == "73%")
    #expect(titles.first?.tmdbScore == nil)
    #expect(titles.allSatisfy { $0.mark == nil })
    #expect(page.count(filters) == "2 titles")
    #expect(page.unknownViewingNotice(filters) == nil)
    #expect(page.empty(filters, viewer: viewer) == nil)
    #expect(page.viewerHasServices)
  }

  // My services keeps the titles on the viewer's services or free, and
  // counts those it hides because their viewing options are unknown.
  @Test func myServicesKeepsTitlesTheViewerCanWatch() throws {
    let (page, viewer) = try page("screen/want-to-watch/own")

    #expect(page.titles(Self.myServices).map(\.title.name) == ["The Quiet Orchard"])
    #expect(page.count(Self.myServices) == "1 title on your services or free")
    #expect(
      page.unknownViewingNotice(Self.myServices)
        == "1 title has unknown viewing options. Turn off My services to see it."
    )
    #expect(page.empty(Self.myServices, viewer: viewer) == nil)
  }

  // With Count free services off, a title free only on services the viewer
  // hasn't saved no longer counts, and the wording names only their services.
  @Test func myServicesWithoutFreeServicesNamesOnlyTheirServices() throws {
    let (page, viewer) = try page("screen/recommends/without-free")

    #expect(!page.countsFreeServices)
    #expect(page.titles(Self.myServices).map(\.title.name) == ["Night Crossing"])
    #expect(page.count(Self.myServices) == "1 title on your services")
    #expect(
      page.empty(Self.filters(.tv, .myServices), viewer: viewer)
        == ProfileListEmpty(
          title: "No TV shows on your services.",
          message: "Turn off My services to see all TV shows.",
          action: nil
        )
    )
    #expect(try self.page("screen/recommends/own").0.countsFreeServices)
  }

  // A friend's page names them, and the viewer's own services decide.
  @Test func namesTheOwnerOfAFriendsPage() throws {
    let (page, viewer) = try page("screen/want-to-watch/friend")

    #expect(page.owner.displayName == "Ben Ortiz")
    #expect(page.introduction(viewer: viewer) == "Titles Ben Ortiz wants to watch, newest first.")
    #expect(page.count(ProfileListFilters()) == "3 titles")
    #expect(
      page.titles(Self.myServices).map(\.title.name) == ["The Quiet Orchard", "Winter Garden"]
    )
    #expect(page.count(Self.myServices) == "2 titles on your services or free")
  }

  @Test func filtersByKind() throws {
    let (page, viewer) = try page("screen/want-to-watch/own")
    let movies = Self.filters(.movies, .allServices)
    let tv = Self.filters(.tv, .allServices)

    #expect(page.titles(movies).count == 2)
    #expect(page.count(movies) == "2 titles")
    #expect(page.titles(tv).isEmpty)
    #expect(page.count(tv) == "0 titles")
    #expect(
      page.empty(tv, viewer: viewer)
        == ProfileListEmpty(
          title: "No TV shows on this list.",
          message: "Try All to see the other titles.",
          action: nil
        )
    )
    // The type comes first, so My services has nothing to hide.
    #expect(
      page.empty(Self.filters(.tv, .myServices), viewer: viewer)?.title
        == "No TV shows on this list."
    )
    #expect(page.unknownViewingNotice(Self.filters(.tv, .myServices)) == nil)
    #expect(TitleKindFilter.allCases.map(\.label) == ["All", "Movies", "TV"])
  }

  // The server lists the titles the viewer can't watch now as unmatched, and
  // My services hides them.
  @Test func saysWhenMyServicesLeavesNoTitles() throws {
    let (page, viewer) = try page("screen/want-to-watch/nothing-to-watch")

    #expect(page.titles(ProfileListFilters()).map(\.access) == [.unmatched])
    #expect(page.count(ProfileListFilters()) == "1 title")
    #expect(page.empty(ProfileListFilters(), viewer: viewer) == nil)
    #expect(!page.viewerHasServices)
    #expect(page.titles(Self.myServices).isEmpty)
    #expect(page.count(Self.myServices) == "0 titles on your services or free")
    #expect(page.unknownViewingNotice(Self.myServices) == nil)
    #expect(
      page.empty(Self.myServices, viewer: viewer)
        == ProfileListEmpty(
          title: "No titles on your services or free.",
          message: "Turn off My services to see all titles.",
          action: nil
        )
    )
    #expect(
      page.empty(Self.filters(.movies, .myServices), viewer: viewer)
        == ProfileListEmpty(
          title: "No movies on your services or free.",
          message: "Turn off My services to see all movies.",
          action: nil
        )
    )
  }

  // When every Want to watch title is a movie only in theaters, At home
  // lists none and points to In theaters, whatever the filters.
  @Test func pointsToInTheatersWhenEveryTitleIsOnlyInTheaters() throws {
    let (page, viewer) = try page("screen/want-to-watch/theaters-only")

    #expect(page.hasTitles)
    #expect(page.titles(ProfileListFilters()).isEmpty)
    #expect(page.count(ProfileListFilters()) == "0 titles")
    let empty = ProfileListEmpty(
      title: "Only in theaters right now.",
      message:
        "Hana Ito’s Want to watch movies are in US theaters now, with no way to watch them at home "
        + "yet.",
      action: .inTheaters
    )
    #expect(page.empty(ProfileListFilters(), viewer: viewer) == empty)
    #expect(page.empty(Self.filters(.tv, .myServices), viewer: viewer) == empty)
    #expect(
      page.empty(ProfileListFilters(), viewer: "user-hana")?.message
        == "Your Want to watch movies are in US theaters now, with no way to watch them at home yet."
    )
  }

  @Test func saysWhenTheOwnerHasNoWantToWatchTitles() throws {
    let (page, viewer) = try page("screen/want-to-watch/empty")

    #expect(page.titles(ProfileListFilters()).isEmpty)
    #expect(page.count(ProfileListFilters()) == "0 titles")
    #expect(!page.viewerHasServices)
    #expect(
      page.empty(ProfileListFilters(), viewer: viewer)
        == ProfileListEmpty(
          title: "No Want to watch titles yet.",
          message: "When you add titles to Want to watch, they appear here.",
          action: .findTitle
        )
    )
    // Another member's empty page names them and offers no search, whatever
    // the filters.
    #expect(
      page.empty(Self.filters(.tv, .myServices), viewer: "user-alice")
        == ProfileListEmpty(
          title: "No Want to watch titles yet.",
          message: "When Nora Quinn adds titles to Want to watch, they appear here.",
          action: nil
        )
    )
    #expect(
      ProfileListPage.servicesPrompt
        == "Save your streaming services to see what you can watch right now."
    )
  }

  // Watching lists Caught up shows among the Watching titles, each marked.
  @Test func marksCaughtUpShowsOnAWatchingPage() throws {
    let (page, viewer) = try page("screen/watching/friend")

    #expect(page.list == .watching)
    #expect(
      page.introduction(viewer: viewer)
        == "Titles Cam Rivera is watching or caught up on, newest first."
    )
    let titles = page.titles(ProfileListFilters())
    #expect(titles.map(\.title.name) == ["Harbor Lights", "Signal Fire"])
    #expect(titles.map(\.status) == [.caughtUp, .watching])
    #expect(titles.map(\.mark) == ["Caught up", nil])
    #expect(page.count(ProfileListFilters()) == "2 titles")
    #expect(page.titles(Self.myServices).map(\.title.name) == ["Signal Fire"])
    #expect(page.count(Self.myServices) == "1 title on your services or free")
  }

  @Test func namesTheViewersOwnWatchingPage() throws {
    let (page, viewer) = try page("screen/watching/own")

    #expect(
      page.introduction(viewer: viewer) == "Titles you’re watching or caught up on, newest first."
    )
    #expect(page.titles(ProfileListFilters()).map(\.title.name) == ["The Long Winter"])
    #expect(page.titles(ProfileListFilters()).map(\.mark) == [nil])
    #expect(
      page.empty(Self.myServices, viewer: viewer)
        == ProfileListEmpty(
          title: "No titles on your services or free.",
          message: "Turn off My services to see all titles.",
          action: nil
        )
    )
  }

  @Test func saysWhenTheOwnerHasNoWatchingTitles() throws {
    let (page, viewer) = try page("screen/watching/empty")

    #expect(
      page.empty(ProfileListFilters(), viewer: viewer)
        == ProfileListEmpty(
          title: "No Watching titles yet.",
          message: "When you mark a title Watching or Caught up, it appears here.",
          action: .findTitle
        )
    )
    #expect(
      page.empty(ProfileListFilters(), viewer: "user-alice")?.message
        == "When Nora Quinn marks a title Watching or Caught up, it appears here."
    )
  }

  @Test func listsRecommends() throws {
    let (own, viewer) = try page("screen/recommends/own")
    let (friend, _) = try page("screen/recommends/friend")

    #expect(own.list == .recommends)
    #expect(own.introduction(viewer: viewer) == "Titles you recommend, newest first.")
    #expect(
      own.titles(ProfileListFilters()).map(\.title.name)
        == ["Harbor Lights", "Paper Lanterns", "Night Crossing"]
    )
    // A free title counts as one the viewer can watch.
    #expect(
      own.titles(Self.myServices).map(\.title.name) == ["Paper Lanterns", "Night Crossing"]
    )
    #expect(friend.introduction(viewer: viewer) == "Titles Ben Ortiz recommends, newest first.")
    #expect(
      friend.titles(Self.filters(.movies, .allServices)).map(\.title.name) == ["Night Crossing"]
    )
  }

  @Test func saysWhenTheOwnerRecommendsNothing() throws {
    let (page, viewer) = try page("screen/recommends/empty")

    #expect(
      page.empty(ProfileListFilters(), viewer: viewer)
        == ProfileListEmpty(
          title: "No recommended titles yet.",
          message: "When you recommend a title, it appears here.",
          action: .findTitle
        )
    )
    #expect(
      page.empty(ProfileListFilters(), viewer: "user-alice")?.message
        == "When Nora Quinn recommends a title, it appears here."
    )
  }

  // In theaters is its own list, and other screens are none.
  @Test func readsOnlyProfileTitleLists() throws {
    #expect(ProfileListPage(try screen("screen/want-to-watch/theaters-own").content) == nil)
    #expect(ProfileListPage(try screen("screen/profile/own").content) == nil)
  }

  // A title opens its page without a list's surface, so a Want to watch save
  // there reports `title`, as on the web.
  @Test(arguments: ["screen/want-to-watch/friend", "screen/watching/friend"])
  func opensTitlesWithTheTitleSurface(fixture: String) throws {
    let (page, _) = try page(fixture)
    let title = try #require(page.titles.last)

    let destination = ProfileListPage.destination(of: title)
    #expect(destination == .title(id: title.id))
    #expect(destination.path == "/titles/" + title.id.replacingOccurrences(of: ":", with: "/"))
    #expect(destination.saveSurface == .title)
  }

  // Each title marks only the viewer's own saved services.
  @Test func saysWhereEachTitleStreams() throws {
    let (page, _) = try page("screen/want-to-watch/friend")
    let garden = try #require(page.titles.first { $0.title.name == "Winter Garden" })

    #expect(garden.title.kindAndYear == "Movie · 2019")
    #expect(
      garden.viewing.lines(matchingServices: garden.matchingServiceIds, savedBy: .viewer)
        .map(\.text)
        == ["On Netflix", "Included in your saved services"]
    )
  }

  // A show whose premiere is ahead counts as on the saved service its network
  // belongs to, which the server names before TMDB lists it, so My services
  // keeps it.
  @Test func marksAShowComingToASavedService() throws {
    let (page, _) = try page("screen/want-to-watch/coming")
    let winter = try #require(page.titles.first { $0.title.name == "The Long Winter" })

    #expect(winter.access == .available)
    #expect(winter.matchingServiceIds == ["service:hulu"])
    #expect(winter.comingServices == [ComingService(id: "service:hulu", name: "Hulu")])
    #expect(winter.release?.text == "Premieres Nov 4 on Hulu")
    #expect(
      page.titles(Self.myServices).map(\.title.name) == ["The Long Winter", "Night Crossing"]
    )
    #expect(page.count(Self.myServices) == "2 titles on your services or free")
    let lines = winter.viewing.lines(
      matchingServices: winter.matchingServiceIds,
      comingServices: winter.comingServices
    )
    #expect(
      lines == [
        .coming([ListedService(name: "Hulu", saved: true)]),
        .includesSavedServices(.viewer),
      ]
    )
    #expect(lines.map(\.text) == ["Coming to Hulu", "Included in your saved services"])
    // Every viewer sees the line; only those who saved the service see it
    // marked.
    #expect(
      winter.viewing.lines(matchingServices: [], comingServices: winter.comingServices)
        == [.coming([ListedService(name: "Hulu", saved: false)])]
    )
    // A build without the line still marks the saved service, above the
    // empty listing, which is true too.
    #expect(
      winter.viewing.lines(matchingServices: winter.matchingServiceIds).map(\.text) == [
        "Included in your saved services", "No subscription or free options listed.",
      ]
    )
    let crossing = try #require(page.titles.first { $0.title.name == "Night Crossing" })
    #expect(crossing.comingServices.isEmpty)
  }
}
