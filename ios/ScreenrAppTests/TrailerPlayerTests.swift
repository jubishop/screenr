import Foundation
import ScreenrKit
import SwiftUI
import Synchronization
import Testing
import UIKit
import WebKit

@testable import Screenr

// A trailer's player keeps its web page until it closes, as it does once
// nothing on its title page could stop it, and while it shows, full-screen
// video may turn to landscape. Any player's showing counts for that, so one
// test shows one at a time.
@Suite(.serialized)
@MainActor
struct TrailerPlayerTests {
  private let trailer: Trailer

  init() throws {
    trailer = try Self.trailer(key: "nightCross1")
  }

  @Test(.timeLimit(.hang))
  func closingLetsGoOfThePageAndReturnsToPortrait() async throws {
    let player = TrailerPlayer()
    let (released, release) = AsyncStream.makeStream(of: Never.self)
    play(trailer, on: player, loading: .untilReleased(release))
    let (hidden, hide) = AsyncStream.makeStream(of: Never.self)
    let window = try await show(player) { hide.finish() }
    // Full-screen video shows in a window of its own.
    let video = UIWindow(windowScene: try #require(window.windowScene))
    #expect(TrailerOrientation.shared.orientations(for: video) == .allButUpsideDown)

    player.close()

    #expect(player.page(for: trailer) == nil)
    for await _ in released {}
    for await _ in hidden {}
    #expect(TrailerOrientation.shared.orientations(for: video) == .portrait)
  }

  // The member's one tap, on the app's button, plays the trailer with sound,
  // once YouTube's player is ready, though WebKit refuses sound that a page
  // starts without a tap in it. Closing ends the sound, though a page that
  // plays it can outlive the player, as this test's does.
  @Test(.timeLimit(.hang))
  func playsWithSoundFromTheFirstTapUntilClosed() async throws {
    let player = TrailerPlayer()
    let (loading, sounds) = Self.sounding()
    var heard = sounds.makeAsyncIterator()
    play(trailer, on: player, loading: loading)
    let window = try await show(player)
    let page = try #require(player.page(for: trailer))

    #expect(await heard.next() == "ready")
    try #require(await heard.next() == "playing")
    #expect(await page.mediaPlaybackState() == .playing)

    player.close()

    #expect(await heard.next() == "pause")
    #expect(await page.mediaPlaybackState() != .playing)
    withExtendedLifetime(window) {}
  }

  // WebKit refuses to start a page that closed before YouTube's player was
  // ready, though the page outlives the player.
  @Test(.timeLimit(.hang))
  func neverStartsOnceClosed() async throws {
    let player = TrailerPlayer()
    let (loading, sounds) = Self.sounding()
    var heard = sounds.makeAsyncIterator()
    play(trailer, on: player, loading: loading)
    let page = try #require(player.page(for: trailer))

    player.close()

    #expect(await heard.next() == "ready")
    #expect(await heard.next() == "NotAllowedError")
    #expect(await page.mediaPlaybackState() != .playing)
  }

  enum Hiding: CaseIterable {
    case failedRead
    case anotherScreen
    case anotherTab
    case notificationsSheet
  }

  // Whatever hides the title page ends its trailer's sound, and the trailer
  // stays closed as the page returns.
  @Test(.timeLimit(.hang), arguments: Hiding.allCases)
  func closesOnceItsTitlePageIsHidden(by hiding: Hiding) async throws {
    let title = try await HostedTitle()
    let (page, sounds) = try await playSound(on: title.player)
    var heard = sounds.makeAsyncIterator()
    // A read that succeeds leaves it playing.
    await title.model.refresh()
    #expect(await page.mediaPlaybackState() == .playing)

    switch hiding {
    case .failedRead: await title.failRead()
    case .anotherScreen: title.place.stack = [.people]
    case .anotherTab: title.place.tab = .friends
    case .notificationsSheet: title.shell.router.sheet = .notifications
    }

    #expect(await heard.next() == "pause")
    #expect(title.player.page(for: trailer) == nil)

    switch hiding {
    case .failedRead: await title.model.refresh()
    case .anotherScreen:
      title.place.stack = []
      await title.waitUntilItAppears()
    case .anotherTab:
      title.place.tab = .find
      await title.waitUntilItAppears()
    case .notificationsSheet: title.shell.router.sheet = nil
    }
    #expect(title.player.page(for: trailer) == nil)
    #expect(await page.mediaPlaybackState() != .playing)
  }

  // Full-screen video shows over a failed read's error, with controls of its
  // own, so it plays on until it leaves full screen.
  @Test(.timeLimit(.hang))
  func playsOnInFullScreenThroughAFailedRead() async throws {
    let title = try await HostedTitle()
    let (page, sounds) = try await playSound(on: title.player)
    var heard = sounds.makeAsyncIterator()
    try await enterFullScreen(page)

    await title.failRead()

    #expect(title.player.page(for: trailer) != nil)
    #expect(await page.mediaPlaybackState() == .playing)

    try await page.callJavaScript("await document.exitFullscreen()")

    #expect(await heard.next() == "pause")
    #expect(title.player.page(for: trailer) == nil)
  }

  // Another screen, such as one a tapped notification opens, ends full screen
  // too, since the video would otherwise stay over it.
  @Test(.timeLimit(.hang))
  func leavesFullScreenForAnotherScreen() async throws {
    let title = try await HostedTitle()
    let (page, _) = try await playSound(on: title.player)
    try await enterFullScreen(page)

    title.place.stack = [.people]

    for await state in Observations({ page.fullscreenState }) where state == .notInFullscreen {
      break
    }
    #expect(title.player.page(for: trailer) == nil)
  }

  @Test func closesOnceTheTitleHasAnotherTrailerOrNone() throws {
    for next in [try Self.trailer(key: "nightCross2"), nil] {
      let player = TrailerPlayer()
      play(trailer, on: player, loading: .recording { _ in })
      player.keep(only: trailer)
      #expect(player.page(for: trailer) != nil)
      player.keep(only: next)
      #expect(player.page(for: trailer) == nil)
    }
  }

  // Loads a stand-in for YouTube's IFrame Player API whose player plays a
  // silent file, and gives what it says of that: `ready`, then `playing` and
  // `pause`, or `NotAllowedError` for a refusal. It says each by asking for a
  // page, such as `https://sound.example/1/playing`. WebKit asks about each page
  // in a task of its own, and those can run in another order, so the pages are
  // numbered from 0, and each waits for the ones before it.
  private static func sounding() -> (TrailerLoading, AsyncStream<String>) {
    let (sounds, sound) = AsyncStream.makeStream(of: String.self)
    let api = playerAPI(sound: silence)
    let reports = Mutex((next: 0, early: [Int: String]()))
    let loading = TrailerLoading.recording(playerAPI: api) { url in
      let place = url.deletingLastPathComponent().lastPathComponent
      guard url.host() == "sound.example", let number = Int(place) else { return }
      reports.withLock { reports in
        reports.early[number] = url.lastPathComponent
        while let next = reports.early.removeValue(forKey: reports.next) {
          sound.yield(next)
          reports.next += 1
        }
      }
    }
    return (loading, sounds)
  }

  private static func playerAPI(sound: String) -> String {
    let script = """
      let told = 0
      const tell = what => {
        const frame = document.createElement("iframe")
        frame.src = `https://sound.example/${told++}/${what}`
        document.body.append(frame)
      }
      const sound = new Audio("\(sound)")
      sound.loop = true
      sound.onplaying = sound.onpause = event => tell(event.type)
      window.YT = {
        Player: class {
          constructor(id, { events }) {
            setTimeout(() => { events.onReady(); tell("ready") })
          }
          playVideo() { sound.play().catch(error => tell(error.name)) }
        }
      }
      onYouTubeIframeAPIReady()
      """
    return "data:text/javascript;base64," + Data(script.utf8).base64EncodedString()
  }

  // A second of silence, as a WAV file's data URL: 8,000 samples of 8 bits.
  private static var silence: String {
    let samples = 8_000
    var file = Data("RIFF".utf8)
    let append = { (number: Int, bytes: Int) in
      for byte in 0..<bytes { file.append(UInt8(truncatingIfNeeded: number >> (8 * byte))) }
    }
    append(36 + samples, 4)
    file.append(Data("WAVEfmt ".utf8))
    for (number, bytes) in [(16, 4), (1, 2), (1, 2), (samples, 4), (samples, 4), (1, 2), (8, 2)] {
      append(number, bytes)
    }
    file.append(Data("data".utf8))
    append(samples, 4)
    file.append(Data(repeating: 0x80, count: samples))
    return "data:audio/wav;base64," + file.base64EncodedString()
  }

  // Shows the player in a window of its own, as a title page does.
  private func show(
    _ player: TrailerPlayer,
    onDisappear: @escaping () -> Void = {}
  ) async throws -> UIWindow {
    let scene = try #require(
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    )
    let window = UIWindow(windowScene: scene)
    let host = AppearingHost(
      rootView: OpenTrailer(trailer: trailer, player: player, onDisappear: onDisappear)
    )
    window.rootViewController = host
    window.makeKeyAndVisible()
    // UIKit warns about a window that goes away before its content appears.
    await host.waitUntilItAppears()
    return window
  }

  // Plays the trailer on a page that shows it, until its sound starts, and
  // gives what it says after that.
  private func playSound(on player: TrailerPlayer) async throws -> (WebPage, AsyncStream<String>) {
    let (loading, sounds) = Self.sounding()
    play(trailer, on: player, loading: loading)
    for await sound in sounds {
      if sound == "playing" { break }
      try #require(sound == "ready")
    }
    return (try #require(player.page(for: trailer)), sounds)
  }

  // Goes full screen as YouTube's own button does.
  private func enterFullScreen(_ page: WebPage) async throws {
    try await page.callJavaScript("await document.documentElement.requestFullscreen()")
    for await state in Observations({ page.fullscreenState }) where state == .inFullscreen { break }
  }

  private static func trailer(key: String) throws -> Trailer {
    let json = #"{"key":"\#(key)","name":"Official Trailer"}"#
    return try ScreenrJSON.decoder().decode(Trailer.self, from: Data(json.utf8))
  }

  private func play(_ trailer: Trailer, on player: TrailerPlayer, loading: TrailerLoading) {
    player.play(trailer, loading: loading, openURL: OpenURLAction { _ in .handled })
  }
}

private struct OpenTrailer: View {
  let trailer: Trailer
  let player: TrailerPlayer
  let onDisappear: () -> Void

  var body: some View {
    if let page = player.page(for: trailer) {
      TrailerView(trailer: trailer, page: page)
        .onDisappear(perform: onDisappear)
    }
  }
}

extension TrailerLoading {
  // Loads nothing, and finishes the stream once the page that holds this is
  // gone.
  fileprivate static func untilReleased(
    _ stream: AsyncStream<Never>.Continuation
  ) -> TrailerLoading {
    let page = Lifetime(stream)
    return .recording { _ in withExtendedLifetime(page) {} }
  }
}

private final class Lifetime: Sendable {
  private let stream: AsyncStream<Never>.Continuation

  init(_ stream: AsyncStream<Never>.Continuation) {
    self.stream = stream
  }

  deinit { stream.finish() }
}

// The movie page whose trailer the tests play, at the root of a tab's stack.
@MainActor
private final class HostedTitle {
  let player = TrailerPlayer()
  let place = Place()
  let model: ScreenModel
  let shell: ShellModel
  private let api: ScriptedTitle
  private let window: UIWindow
  // Each time the title page appears.
  private let appearances: AsyncStream<Void>

  init() async throws {
    api = try ScriptedTitle()
    model = ScreenModel(path: "/titles/movie/101", api: api)
    shell = ShellModel(api: api)
    await model.refresh()
    let (appearances, appeared) = AsyncStream.makeStream(of: Void.self)
    self.appearances = appearances
    let scene = try #require(
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    )
    window = UIWindow(windowScene: scene)
    let title = TitleView(model: model, destination: .title(id: "movie:101"), player: player)
      .onAppear { appeared.yield() }
    let host = AppearingHost(
      rootView: Tabs(place: place, title: title)
        .environment(shell)
        .environment(\.screenrAPI, api)
    )
    window.rootViewController = host
    window.makeKeyAndVisible()
    // UIKit warns about a window that goes away before its content appears.
    await host.waitUntilItAppears()
    await waitUntilItAppears()
  }

  func failRead() async {
    api.fails = true
    await model.refresh()
    api.fails = false
  }

  func waitUntilItAppears() async {
    for await _ in appearances { return }
  }

  // Where the member is.
  @Observable
  final class Place {
    var tab = AppTab.find
    var stack: [Destination] = []
  }

  private struct Tabs<Title: View>: View {
    @Bindable var place: Place
    let title: Title

    var body: some View {
      TabView(selection: $place.tab) {
        Tab("Find a title", systemImage: "magnifyingglass", value: AppTab.find) {
          NavigationStack(path: $place.stack) {
            title.navigationDestination(for: Destination.self) { _ in Text("Another screen") }
          }
        }
        Tab("Friends", systemImage: "person.2", value: AppTab.friends) { Text("Another tab") }
      }
    }
  }
}

// Answers each read with the fixture movie page, or fails it.
@MainActor
private final class ScriptedTitle: ScreenrAPI {
  var fails = false
  private let screen: Screen

  init() throws {
    let file = RecordedPush.directory.appending(path: "screen/title/movie.json")
    let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any]
    let response = try #require(fixture?["response"] as? [String: Any])
    let body = try JSONSerialization.data(withJSONObject: try #require(response["body"]))
    screen = try ScreenrJSON.decoder().decode(Screen.self, from: body)
  }

  func send<Response>(_ request: APIRequest<Response>) async throws(APIError) -> Response {
    guard await !fails, let screen = screen as? Response else {
      throw APIError(kind: .server(status: 502), message: nil, requestID: "request-1")
    }
    return screen
  }
}
