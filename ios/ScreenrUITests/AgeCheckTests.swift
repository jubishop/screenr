import XCTest

// The age check at launch, against the fixture launch's stand-in for Apple's
// Declared Age Range service, which writes each question the app asks it to
// the request log: `AGE required`, and `AGE range 18` where the law requires
// the check. ScreenrKit's AgeCheckTests cover the check's rules.
final class AgeCheckTests: XCTestCase {
  // The sign-out of a session saved before a refusal, the only request a
  // refused app sends.
  private static let signOut = "POST /api/auth/sign-out {}"

  // Every other UI test launches where the law doesn't require the check.
  @MainActor
  func testNeverAsksWhereTheLawDoesNotRequireIt() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file))

    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    XCTAssertEqual(try log.loggedLines().filter { $0.hasPrefix("AGE ") }, ["AGE required"])
  }

  @MainActor
  func testAnAdultReachesTheApp() throws {
    let log = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: log.file, age: .adult))

    XCTAssertTrue(app.navigationBars["Your circle"].waitForExistence(timeout: 10))
    XCTAssertEqual(
      try log.loggedLines().filter { $0.hasPrefix("AGE ") },
      ["AGE required", "AGE range 18"]
    )
  }

  // A minor gets no way in: not the signed-in member's screens, not sign-in,
  // and no request to the server but the sign-out of a session saved before
  // the check, which the share extension, notification actions, and
  // shortcuts would otherwise use.
  @MainActor
  func testRefusesAMinor() throws {
    let expected: [(FixtureLaunch.Session, [String])] = [
      (.signedIn, [Self.signOut]),
      (.signedOut, []),
    ]
    for (session, requests) in expected {
      let log = RequestLog.temporary()
      let app = XCUIApplication()
      app.launch(with: FixtureLaunch(session: session, requestLog: log.file, age: .minor))

      XCTAssertTrue(app.staticTexts["Screenr is for adults"].waitForExistence(timeout: 10))
      XCTAssertTrue(app.staticTexts["You must be 18 or older to use Screenr."].exists)
      XCTAssertFalse(app.buttons["Try again"].exists)
      XCTAssertFalse(app.tabBars.firstMatch.exists)
      XCTAssertFalse(app.textFields["Email address"].exists)
      try expectOnly(requests, in: log, "\(session)")
      try app.performScreenrAudit()
      app.terminate()
    }
  }

  // Someone who declined to share, or whose check failed, can check again;
  // the fixture answers the same each time. A decline signs out the saved
  // session, once, and a failure, usually passing, keeps it.
  @MainActor
  func testChecksAgainAfterADeclineOrAFailure() throws {
    let explanations: [(FixtureLaunch.Age, String, [String])] = [
      (.declined, "Personal Information", [Self.signOut]),
      (.failing, "couldn’t check your age range", []),
    ]
    for (age, explanation, requests) in explanations {
      let log = RequestLog.temporary()
      let app = XCUIApplication()
      app.launch(with: FixtureLaunch(requestLog: log.file, age: age))

      XCTAssertTrue(app.staticTexts["Screenr is for adults"].waitForExistence(timeout: 10))
      let message = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", explanation))
      XCTAssertTrue(message.firstMatch.exists, "\(age)")
      try app.performScreenrAudit()
      // The sign-out goes before Try again, so the next refusal finds the
      // session gone.
      for request in requests {
        wait(for: [log.logged(request)], timeout: 10)
      }

      app.buttons["Try again"].tap()
      let askedAgain = XCTNSPredicateExpectation(
        predicate: NSPredicate { _, _ in
          do {
            return try log.loggedLines().filter { $0 == "AGE range 18" }.count == 2
          } catch {
            return false
          }
        },
        object: nil
      )
      wait(for: [askedAgain], timeout: 10)
      XCTAssertTrue(app.buttons["Try again"].waitForExistence(timeout: 10), "\(age)")
      XCTAssertFalse(app.tabBars.firstMatch.exists)
      try expectOnly(requests, in: log, "\(age)")
      app.terminate()
    }
  }

  // A tapped notification, here one that launched the app, waits for the
  // check, as a link does: an adult's opens its item once the check lets
  // them in, and a refusal drops it, so the app neither reads it nor marks it
  // read.
  @MainActor
  func testATappedNotificationWaitsForTheCheck() throws {
    let lookup = "GET /api/screenr/notification?id=19"
    let adultLog = RequestLog.temporary()
    let app = XCUIApplication()
    app.launch(with: FixtureLaunch(requestLog: adultLog.file, pushTap: "19", age: .adult))

    XCTAssertTrue(app.navigationBars["Harbor Lights"].waitForExistence(timeout: 10))
    wait(for: [adultLog.logged(#"POST /api/screenr/read-notification {"id":"19"}"#)], timeout: 10)
    let lines = try adultLog.loggedLines()
    let asked = try XCTUnwrap(lines.firstIndex(of: "AGE range 18"))
    XCTAssertLessThan(asked, try XCTUnwrap(lines.firstIndex(of: lookup)))
    app.terminate()

    let minorLog = RequestLog.temporary()
    app.launch(with: FixtureLaunch(requestLog: minorLog.file, pushTap: "19", age: .minor))

    XCTAssertTrue(app.staticTexts["Screenr is for adults"].waitForExistence(timeout: 10))
    try expectOnly([Self.signOut], in: minorLog, "minor")
  }

  // Waits for `requests`, then a moment more for any other, and checks that
  // the app sent exactly those, apart from the age check's questions.
  @MainActor
  private func expectOnly(
    _ requests: [String],
    in log: RequestLog,
    _ message: String
  ) throws {
    let sent = { @Sendable () throws -> [String] in
      try log.loggedLines().filter { !$0.hasPrefix("AGE ") }
    }
    for request in requests {
      wait(for: [log.logged(request)], timeout: 10)
    }
    let another = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        do {
          return try sent().count > requests.count
        } catch {
          return false
        }
      },
      object: nil
    )
    another.isInverted = true
    wait(for: [another], timeout: 3)
    XCTAssertEqual(try sent(), requests, message)
  }
}
