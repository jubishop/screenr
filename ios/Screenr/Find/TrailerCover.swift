import ScreenrKit
import SwiftUI

extension View {
  // Plays a card's trailer full screen over the app, in a window of its own, as
  // full-screen video has, so it may turn to landscape while the screens stay
  // upright beneath it. A list that turned too would lose the reader's place.
  func trailerCover(_ card: Binding<CardTrailer?>) -> some View {
    modifier(TrailerCovering(card: card))
  }
}

private struct TrailerCovering: ViewModifier {
  @Binding var card: CardTrailer?
  @State private var stage: TrailerStage?
  // The window has an environment of its own.
  @Environment(\.trailerLoading) private var loading
  @Environment(\.openURL) private var openURL

  func body(content: Content) -> some View {
    content
      .onChange(of: card) { _, card in
        close()
        if let card { open(card) }
      }
      // Another screen took this one's place, as when a link opens.
      .onDisappear {
        card = nil
        close()
      }
  }

  private func open(_ card: CardTrailer) {
    let cover = TrailerCover(card: card) { self.card = nil }
      .environment(\.trailerLoading, loading)
      .environment(\.openURL, openURL)
    stage = TrailerStage(cover: UIHostingController(rootView: cover))
    stage?.open()
  }

  private func close() {
    stage?.close()
    stage = nil
  }
}

// The cover's window, empty but for the cover, which slides in and back out.
private final class TrailerStage: UIViewController {
  private let cover: UIViewController
  // Keeps the stage, its root, until the cover has gone.
  private var window: UIWindow?

  init(cover: UIViewController) {
    self.cover = cover
    super.init(nibName: nil, bundle: nil)
    cover.modalPresentationStyle = .overFullScreen
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { nil }

  func open() {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard let screens = scenes.compactMap(\.keyWindow).first, let scene = screens.windowScene
    else { return }
    // The keyboard would show over the cover.
    screens.endEditing(true)
    let window = TrailerWindow(windowScene: scene)
    window.overrideUserInterfaceStyle = screens.overrideUserInterfaceStyle
    // So a UI test's audit reads the cover, not the screens beneath it.
    window.accessibilityViewIsModal = true
    window.rootViewController = self
    window.isHidden = false
    self.window = window
  }

  func close() {
    guard presentedViewController != nil else {
      removeWindow()
      return
    }
    dismiss(animated: true) { self.removeWindow() }
  }

  private func removeWindow() {
    window?.isHidden = true
    window = nil
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    guard window != nil else { return }
    present(cover, animated: true)
  }
}

private final class TrailerWindow: UIWindow {
  // The key window's screens turn with the phone, so the app's stay key.
  override var canBecomeKey: Bool { false }
}

// The player, which starts as the cover opens, over the trailer's name and
// what else to try. In landscape the player takes the screen.
private struct TrailerCover: View {
  let card: CardTrailer
  let dismiss: () -> Void
  @State private var player = TrailerPlayer()
  @Environment(\.trailerLoading) private var loading
  @Environment(\.openURL) private var openURL
  @Environment(\.verticalSizeClass) private var height

  var body: some View {
    let isLandscape = height == .compact
    // The same views either way, so turning the phone keeps the player.
    let layout =
      isLandscape
      ? AnyLayout(HStackLayout(alignment: .top, spacing: 0))
      : AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
    layout {
      Button("Close", systemImage: "xmark", role: .close, action: close)
        .labelStyle(.iconOnly)
        .buttonStyle(.glass)
        .buttonBorderShape(.circle)
        .controlSize(.large)
        .padding(8)
      GeometryReader { room in
        ScrollView {
          VStack(spacing: 12) {
            video
              .frame(maxWidth: room.size.height * 16 / 9)
            if !isLandscape {
              Group {
                Text("\(card.name) · \(card.trailer.name)")
                TrailerElsewhere(trailer: card.trailer)
              }
              .multilineTextAlignment(.center)
              .padding(.horizontal)
            }
          }
          // Large text scrolls instead of narrowing the player.
          .fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, minHeight: room.size.height)
        }
        .scrollBounceBehavior(.basedOnSize)
      }
    }
    .onAppear { player.play(card.trailer, loading: loading, openURL: openURL) }
    .onDisappear { player.close() }
  }

  private func close() {
    // Ends the sound at once, not when the cover has gone.
    player.close()
    dismiss()
  }

  @ViewBuilder private var video: some View {
    if let page = player.page(for: card.trailer) {
      TrailerVideo(page: page)
    } else {
      Color.black
        .aspectRatio(16 / 9, contentMode: .fit)
    }
  }
}
