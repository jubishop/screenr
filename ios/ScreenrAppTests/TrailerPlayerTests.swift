import Foundation
import ScreenrKit
import SwiftUI
import Testing
import UIKit
import WebKit

@testable import Screenr

// A trailer's player keeps its web page until it closes, and while it shows,
// full-screen video may turn to landscape. Any player's showing counts for
// that, so one test shows one at a time.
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
    let (sounds, sound) = AsyncStream.makeStream(of: String.self)
    var heard = sounds.makeAsyncIterator()
    let api = Self.playerAPI(sound: Self.silence)
    let loading = TrailerLoading.recording(playerAPI: api) { url in
      if url.host() == "sound.example" { sound.yield(url.lastPathComponent) }
    }
    play(trailer, on: player, loading: loading)
    let window = try await show(player)
    let page = try #require(player.page(for: trailer))

    try #require(await heard.next() == "playing")
    #expect(await page.mediaPlaybackState() == .playing)

    player.close()

    #expect(await heard.next() == "pause")
    #expect(await page.mediaPlaybackState() != .playing)
    withExtendedLifetime(window) {}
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

  // A stand-in for YouTube's IFrame Player API whose player plays `sound`. It
  // says what became of that by asking for a page, such as
  // `https://sound.example/playing`, or `NotAllowedError` for a refusal.
  private static func playerAPI(sound: String) -> String {
    let script = """
      const tell = what => {
        const frame = document.createElement("iframe")
        frame.src = "https://sound.example/" + what
        document.body.append(frame)
      }
      const sound = new Audio("\(sound)")
      sound.loop = true
      sound.onplaying = sound.onpause = event => tell(event.type)
      window.YT = {
        Player: class {
          constructor(id, { events }) { setTimeout(events.onReady) }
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
