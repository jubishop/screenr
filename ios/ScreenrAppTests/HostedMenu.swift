import UIKit

// Menus in a test's window.
extension UIWindow {
  // Opens a button's menu. SwiftUI replaces the menu's list as it opens, and can
  // again for a read in the same frame, so this waits for the opening's
  // animations to end.
  func openMenu(of button: UIButton) async {
    await withCheckedContinuation { opened in
      CATransaction.begin()
      CATransaction.setCompletionBlock { opened.resume() }
      button.performPrimaryAction()
      layoutIfNeeded()
      CATransaction.commit()
    }
  }
}

extension UIView {
  // The views of a kind beneath this one, from the front of each branch's
  // order to its end.
  func descendants<Kind: UIView>(_ kind: Kind.Type) -> [Kind] {
    subviews.flatMap { view in
      (view as? Kind).map { [$0] } ?? view.descendants(kind)
    }
  }
}
