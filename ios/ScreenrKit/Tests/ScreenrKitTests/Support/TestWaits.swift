import Testing

// Bounds that only a hang reaches. Parallel checks and Simulators booting
// beside the tests have starved the whole test process for over a minute, so a
// bound sized for an idle Mac fails healthy tests.
enum TestWaits {
  // How long a test waits for something outside it, such as an envelope that
  // Sentry sends from its own queues.
  static let hang: Duration = .seconds(180)
}

extension TimeLimitTrait.Duration {
  // A test's time limit. It is longer than TestWaits.hang, so a bounded wait
  // that hangs fails first and says what it waited for.
  static let hang: Self = .minutes(5)
}
