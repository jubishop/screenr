import XCTest

// Every change that can move a feed beneath its reader, on each page that shows
// one and at three text sizes, for work on how `FeedList` keeps the reader's
// place. Each measurement prints where things were and are, and a failure doesn't
// stop the rest. Each page has a class of its own, so that they run at once. A
// landing check runs them only when this file changes; ios/README.md says how to
// run them and compare two revisions.

final class CirclePlaceTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = true
  }

  @MainActor
  func testReadsAtTheTop() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.circle.measureReads(at: size, from: .top) }
  }

  @MainActor
  func testReadsAtAnEntry() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.circle.measureReads(at: size, from: .entry)
    }
  }

  @MainActor
  func testReadsAtAComment() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.circle.measureReads(at: size, from: .comment)
    }
  }

  @MainActor
  func testReadsAtAComposer() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.circle.measureReads(at: size, from: .composer)
    }
  }

  @MainActor
  func testReplyAboveAComment() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.circle.measureNestedReply(at: size) }
  }

  @MainActor
  func testOwnReply() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.circle.measureReply(at: size) }
  }

  @MainActor
  func testOwnCard() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.circle.measureCard(at: size) }
  }

  @MainActor
  func testOwnCardsComposer() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.circle.measureCardComposer(at: size) }
  }

  @MainActor
  func testTextSizes() throws {
    try MeasuredPage.circle.measureTextSizes(in: self)
  }

  @MainActor
  func testLinkedReply() {
    let link = "screenr-dev:///?item=\(FeedFixture.alicePost)&reply=8"
    let launch = FixtureLaunch(viewer: "hana", link: link)
    for size in MeasuredSize.allCases {
      MeasuredPage.measureLink("Circle", launch, showing: "8", at: size)
    }
  }

  @MainActor
  func testLinkedLongReply() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.circle.measureLongReply(at: size) }
  }

  @MainActor
  func testLinkedReplyFarDown() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.measureFarLink(toReply: "5", at: size) }
  }

  @MainActor
  func testLinkedEntryFarDown() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.measureFarLink(toReply: nil, at: size) }
  }

  @MainActor
  func testLinkedLastEntry() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.circle.measureEntryLink(toLast: true, at: size)
    }
  }

  @MainActor
  func testStartedConversation() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.measureStartedPost(at: size) }
  }
}

final class ProfilePlaceTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = true
  }

  @MainActor
  func testReadsAtTheTop() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.profile.measureReads(at: size, from: .top)
    }
  }

  @MainActor
  func testReadsAtAnEntry() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.profile.measureReads(at: size, from: .entry)
    }
  }

  @MainActor
  func testReadsAtAComment() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.profile.measureReads(at: size, from: .comment)
    }
  }

  @MainActor
  func testReadsAtAComposer() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.profile.measureReads(at: size, from: .composer)
    }
  }

  @MainActor
  func testReplyAboveAComment() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.profile.measureNestedReply(at: size) }
  }

  @MainActor
  func testOwnReply() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.profile.measureReply(at: size) }
  }

  @MainActor
  func testOwnCard() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.profile.measureCard(at: size) }
  }

  @MainActor
  func testOwnCardsComposer() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.profile.measureCardComposer(at: size) }
  }

  @MainActor
  func testTextSizes() throws {
    try MeasuredPage.profile.measureTextSizes(in: self)
  }
}

final class TitlePagePlaceTests: XCTestCase {
  override func setUp() {
    continueAfterFailure = true
  }

  @MainActor
  func testReadsAtTheTop() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.title.measureReads(at: size, from: .top) }
  }

  @MainActor
  func testReadsAtAnEntry() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.title.measureReads(at: size, from: .entry)
    }
  }

  @MainActor
  func testReadsAtAComment() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.title.measureReads(at: size, from: .comment)
    }
  }

  @MainActor
  func testReadsAtAComposer() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.title.measureReads(at: size, from: .composer)
    }
  }

  @MainActor
  func testReplyAboveAComment() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.title.measureNestedReply(at: size) }
  }

  @MainActor
  func testOwnReply() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.title.measureReply(at: size) }
  }

  @MainActor
  func testOwnCard() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.title.measureCard(at: size) }
  }

  @MainActor
  func testOwnCardsComposer() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.title.measureCardComposer(at: size) }
  }

  @MainActor
  func testTextSizes() throws {
    try MeasuredPage.title.measureTextSizes(in: self)
  }

  @MainActor
  func testLinkedReply() throws {
    for size in MeasuredSize.allCases {
      for isLong in [false, true] { try MeasuredPage.measureTitleLink(at: size, isLong: isLong) }
    }
  }

  @MainActor
  func testLinkedLongReply() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.title.measureLongReply(at: size) }
  }

  @MainActor
  func testLinkedEntry() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.title.measureEntryLink(toLast: false, at: size)
    }
  }

  @MainActor
  func testLinkedLastEntry() throws {
    for size in MeasuredSize.allCases {
      try MeasuredPage.title.measureEntryLink(toLast: true, at: size)
    }
  }

  @MainActor
  func testStartedConversation() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.measureStartedConversation(at: size) }
  }

  @MainActor
  func testFriendLine() throws {
    for size in MeasuredSize.allCases { try MeasuredPage.measureFriendLine(at: size) }
  }
}
