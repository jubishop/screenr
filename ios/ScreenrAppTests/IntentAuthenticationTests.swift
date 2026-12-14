import AppIntents
import Testing

@testable import Screenr

// The Siri and Shortcuts actions that change what friends see or reveal
// what they recommend run only once the iPhone is unlocked, so whoever holds
// a locked one can't use them. Opening Friends recommend opens the app, which
// already needs an unlock.
struct IntentAuthenticationTests {
  @Test func addingToWantToWatchNeedsAnUnlock() {
    #expect(AddToWantToWatchIntent.authenticationPolicy == .requiresAuthentication)
  }

  @Test func hearingFriendsRecommendNeedsAnUnlock() {
    #expect(FriendsRecommendIntent.authenticationPolicy == .requiresAuthentication)
  }
}
