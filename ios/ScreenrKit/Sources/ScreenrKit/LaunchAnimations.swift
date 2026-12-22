// Whether Screenr Dev animates UIKit's views. UI tests turn it off, since
// XCTest waits for each animation to end and can miss one's end:
//
//   -ScreenrAnimations off
//
// Release builds ignore it.
public enum LaunchAnimations {
  public static func areEnabled(
    in arguments: [String],
    variant: AppConfiguration.Variant
  ) -> Bool {
    guard variant == .dev, let index = arguments.firstIndex(of: "-ScreenrAnimations") else {
      return true
    }
    let valueIndex = arguments.index(after: index)
    guard arguments.indices.contains(valueIndex) else { return true }
    return arguments[valueIndex] != "off"
  }
}
