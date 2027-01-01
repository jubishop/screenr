import ScreenrKit
import SwiftUI

// Text with a time such as "2h", which follows the clock. Each keeps its own
// minute, so a new one renders this text alone: rendering a feed entry again
// replaces its open menu, which loses a tap in progress.
struct RelativeTimeText: View {
  @Environment(\.minutes) private var minutes
  @Environment(\.fixedTime) private var fixedTime
  private let date: Date
  private let text: @Sendable (String) -> Text

  // `text` places the time among other words. SwiftUI doesn't say which thread
  // it starts a minute on, and off the main one, a closure on the main actor
  // crashes the app.
  init(_ date: Date, text: @escaping @Sendable (String) -> Text = { Text($0) }) {
    self.date = date
    self.text = text
  }

  var body: some View {
    TimelineView(minutes) { @Sendable [date, text, fixedTime] context in
      text(RelativeTime.label(date, now: fixedTime ?? context.date))
    }
  }
}

extension EnvironmentValues {
  // When each minute starts: with the clock's, except in a test, which can have
  // one start sooner than the clock's would.
  @Entry var minutes = PeriodicTimelineSchedule(
    from: Date(timeIntervalSinceReferenceDate: 0),
    by: 60
  )
  // The time that the launch shows times against in place of the clock's, if any.
  @Entry var fixedTime: Date?
}
