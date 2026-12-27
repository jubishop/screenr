import ScreenrKit
import SwiftUI

// Where a title streams in the US, under a title in a list: "On Netflix,
// Hulu", "Free on Tubi TV", and an upcoming show's "Coming to HBO Max", with
// the saved services marked, or why there is nothing to show.
struct ViewingLinesView: View {
  let viewing: TitleViewing
  // The saved services that offer the title or that it is coming to, which
  // the server sent.
  let matchingServiceIds: [String]
  // The services an upcoming show is coming to, which the server sent.
  let comingServices: [ComingService]

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      ForEach(
        viewing.lines(
          matchingServices: matchingServiceIds,
          comingServices: comingServices
        ),
        id: \.self
      ) { line in
        text(line)
      }
    }
    .font(.footnote)
  }

  private func text(_ line: ViewingLine) -> Text {
    switch line {
    case .offers(let key, let services):
      return names(ViewingLine.prefix(of: key), services)
    case .coming(let services):
      return names(ViewingLine.comingPrefix, services)
    default:
      return Text(line.text).foregroundStyle(.muted)
    }
  }

  private func names(_ prefix: String, _ services: [ListedService]) -> Text {
    var text = Text(prefix)
    for (index, service) in services.enumerated() {
      let separator = index == 0 ? "" : ", "
      text = Text("\(text)\(separator)\(name(service))")
    }
    return text
  }

  private func name(_ service: ListedService) -> Text {
    guard service.saved else { return Text(service.name) }
    // Named, so UI tests can tell a marked service in a row's label.
    let mark = Text(Image(systemName: "checkmark.circle.fill"))
      .accessibilityLabel("saved service")
    return Text("\(service.name) \(mark)")
      .bold()
      .foregroundStyle(.tint)
  }
}
