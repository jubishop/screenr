import ScreenrKit
import SwiftUI

extension EnvironmentValues {
  // Where the launch shows the audit probe, if anywhere.
  @Entry var auditProbe: AuditProbe?
}

// The audit probe's text at `place`, or nothing unless the launch shows it
// there. Its contrast, 4.48:1, falls just short of the 4.5:1 the audit asks
// for, and one line cuts it off at its width.
struct AuditProbeView: View {
  let place: AuditProbe
  @Environment(\.auditProbe) private var probe

  var body: some View {
    if probe == place {
      Text("Audit probe: faint text cut off at its width")
        .foregroundStyle(Color(red: 119 / 255, green: 119 / 255, blue: 119 / 255))
        .lineLimit(1)
        .frame(width: 120)
        .padding(8)
        .background(Color.white)
        .allowsHitTesting(false)
    }
  }
}
