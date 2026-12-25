import Foundation
import ObjectiveC

// Leaves SpringBoard's animations out of what XCTest waits for. Around each
// step, XCTest waits up to a minute for an app's animations to end, by counting
// their starts and stops, and can miss a stop. SpringBoard keeps its count
// until it restarts, so one lost there would take a minute from every later
// step on it, in later tests too, and a banner would leave before its tap.
// XCTest still waits for SpringBoard's main thread to go idle.
//
// XCTest has no public setting for this. It creates this class, the test
// bundle's principal class, once, as it loads the tests.
@objc(SpringBoardWaits)
final class SpringBoardWaits: NSObject {
  override init() {
    super.init()
    let wait = Selector(("waitForQuiescenceIncludingAnimationsIdle:usingActivity:isPreEvent:"))
    guard
      let method = unsafe class_getInstanceMethod(
        NSClassFromString("XCUIApplicationProcess"),
        wait
      ),
      let types = unsafe method_getTypeEncoding(method),
      unsafe String(cString: types) == "v28@0:8B16B20B24"
    else {
      fatalError("This Xcode's XCTest waits for apps another way; update SpringBoardWaits.")
    }
    typealias Wait = @convention(c) (NSObject, Selector, Bool, Bool, Bool) -> Void
    let original = unsafe unsafeBitCast(method_getImplementation(method), to: Wait.self)
    let replacement: @convention(block) (NSObject, Bool, Bool, Bool) -> Void = {
      app,
      animations,
      activity,
      isPreEvent in
      let isSpringBoard = app.value(forKey: "bundleID") as? String == "com.apple.springboard"
      original(app, wait, animations && !isSpringBoard, activity, isPreEvent)
    }
    unsafe method_setImplementation(method, imp_implementationWithBlock(replacement))
  }
}
