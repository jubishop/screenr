import ScreenrKit
import SwiftUI
import WebKit

// A title page's open trailer: the player over what else to try.
// `TrailerPoster` opens and closes it.
struct TrailerView: View {
  let trailer: Trailer
  let page: WebPage

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      TrailerVideo(page: page)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .id(TrailerPlace())
      TrailerElsewhere(trailer: trailer)
    }
  }
}

// YouTube's embedded player, inline, which can play full screen.
struct TrailerVideo: View {
  let page: WebPage

  var body: some View {
    WebView(page)
      .webViewElementFullscreenBehavior(.enabled)
      // Black, as the page is, while the page loads.
      .webViewContentBackground(.hidden)
      .background(.black)
      .aspectRatio(16 / 9, contentMode: .fit)
      .frame(minHeight: 200)
      .accessibilityIdentifier("trailer-player")
      .onAppear { TrailerOrientation.shared.playerAppeared() }
      .onDisappear { TrailerOrientation.shared.playerDisappeared() }
  }
}

// The trailer on YouTube, for when it can't play in the app.
struct TrailerElsewhere: View {
  let trailer: Trailer

  var body: some View {
    if let watch = TrailerLinks.watch(trailer) {
      Link(destination: watch) {
        Label("Watch on YouTube", systemImage: "arrow.up.right.square")
      }
      .buttonStyle(.feedText)
    }
    Text("If the trailer cannot play here, watch it on YouTube.")
      .font(.footnote)
      .foregroundStyle(.muted)
  }
}

// The open player's place in the page.
struct TrailerPlace: Hashable {}

// The open trailer's web page, which belongs to one trailer. The view that
// opened it keeps it, so it survives reads.
@Observable
final class TrailerPlayer {
  private var key: String?
  private var page: WebPage?

  func page(for trailer: Trailer) -> WebPage? {
    key == trailer.key ? page : nil
  }

  // Whether the video fills the screen, or is still leaving it.
  var isFullScreen: Bool {
    guard let page else { return false }
    return page.fullscreenState != .notInFullscreen
  }

  // Loads the app's page around YouTube's embed, which plays inline and may
  // then play full screen.
  func play(_ trailer: Trailer, loading: TrailerLoading, openURL: OpenURLAction) {
    guard let embed = TrailerLinks.embed(trailer) else { return }
    var configuration = WebPage.Configuration()
    configuration.mediaPlaybackBehavior = .allowsInlinePlayback
    let start = TrailerStart()
    configuration.userContentController.add(start, name: TrailerStart.ready)
    let page = WebPage(
      configuration: configuration,
      navigationDecider: TrailerNavigationDecider(loading: loading, openURL: openURL)
    )
    start.page = page
    page.load(
      html: TrailerPage.html(embed: embed, playerAPI: loading.playerAPI),
      baseURL: TrailerLinks.page
    )
    self.page = page
    key = trailer.key
  }

  // Silences the page as well as letting go of it, since a page that plays
  // sound can outlive this, and ends full screen, whose window would otherwise
  // stay over the app.
  func close() {
    if let page {
      Task {
        await page.setAllMediaPlaybackSuspended(true)
        await page.closeAllMediaPresentations()
      }
    }
    page = nil
    key = nil
  }

  // Closes a player whose trailer the title no longer has, since nothing on
  // the page could stop it then.
  func keep(only trailer: Trailer?) {
    guard let key, key != trailer?.key else { return }
    close()
  }
}

// The app's page around YouTube's embed, which YouTube's IFrame Player API
// needs. It says when the embed's player is ready. Without the script, as when
// it fails to load, the embed still plays from its own button.
private enum TrailerPage {
  static func html(embed: URL, playerAPI: String) -> String {
    let source = embed.absoluteString.replacingOccurrences(of: "&", with: "&amp;")
    return """
      <!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        html, body { height: 100%; margin: 0; background: #000; }
        iframe { display: block; width: 100%; height: 100%; border: 0; }
      </style>
      <iframe id="embed" src="\(source)" allowfullscreen
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"></iframe>
      <script>
        let player
        function onYouTubeIframeAPIReady() {
          const onReady = () => webkit.messageHandlers.\(TrailerStart.ready).postMessage(null)
          player = new YT.Player("embed", { events: { onReady } })
        }
      </script>
      <script async src="\(playerAPI)"></script>
      """
  }
}

// Starts the trailer once YouTube's player is ready. WebKit lets a page start
// sound only after a tap within it, and the member's was on the app's own
// button, so the page can't. A script the app runs counts as a tap.
private final class TrailerStart: NSObject, WKScriptMessageHandler {
  // The message handler's name in the page.
  static let ready = "ready"

  weak var page: WebPage?

  func userContentController(
    _ controller: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    guard let page else { return }
    Task {
      do {
        try await page.callJavaScript("player.playVideo()")
      } catch {
        Log.app.warning("The trailer didn't start", .error(error))
      }
    }
  }
}

// Keeps the player on the app's page and the embed in it: links out of the
// embed open outside the app.
private struct TrailerNavigationDecider: WebPage.NavigationDeciding {
  let loading: TrailerLoading
  let openURL: OpenURLAction

  func decidePolicy(
    for action: WebPage.NavigationAction,
    preferences: inout WebPage.NavigationPreferences
  ) async -> WKNavigationActionPolicy {
    let isMainFrame = action.target?.isMainFrame ?? true
    switch loading.decide(action.request.url, isMainFrame: isMainFrame) {
    case .load:
      return .allow
    case .openOutside(let url):
      openURL(url)
      return .cancel
    case .cancel:
      return .cancel
    }
  }
}
