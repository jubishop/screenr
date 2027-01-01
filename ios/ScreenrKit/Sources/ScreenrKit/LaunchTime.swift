import Foundation

// A time that Screenr Dev shows activity's times against, in place of the
// clock's, so UI tests lay out the fixtures' activity the same on any date:
//
//   -ScreenrTime 2026-10-15T12:00:00Z
//
// Release builds ignore it.
public enum LaunchTime {
  public static func fixed(
    in arguments: [String],
    variant: AppConfiguration.Variant
  ) throws -> Date? {
    guard variant == .dev, let index = arguments.firstIndex(of: "-ScreenrTime") else {
      return nil
    }
    let valueIndex = arguments.index(after: index)
    guard arguments.indices.contains(valueIndex) else { return nil }
    return try Date(arguments[valueIndex], strategy: .iso8601)
  }
}
