// Faint, cut-off text that Screenr Dev shows in one place, so a UI test can
// check that its accessibility audits still fail a real problem there:
//
//   -ScreenrAuditProbe findResults
//
// Release builds ignore it.
public enum AuditProbe: String, Hashable, Sendable {
  // Over every screen.
  case everyScreen
  // A row of Find a title's search results.
  case findResults
  // The bottom of the Notifications sheet, over the tab bar's place.
  case notificationsBottom

  public static func launch(in arguments: [String], variant: AppConfiguration.Variant)
    -> AuditProbe?
  {
    guard variant == .dev, let index = arguments.firstIndex(of: "-ScreenrAuditProbe") else {
      return nil
    }
    let valueIndex = arguments.index(after: index)
    guard arguments.indices.contains(valueIndex) else { return nil }
    return AuditProbe(rawValue: arguments[valueIndex])
  }
}
