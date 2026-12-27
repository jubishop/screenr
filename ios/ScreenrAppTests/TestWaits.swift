import Testing

extension TimeLimitTrait.Duration {
  // A test's time limit, which only a hang reaches: ScreenrKit's tests' own,
  // which this target can't import.
  static let hang: Self = .minutes(5)
}
