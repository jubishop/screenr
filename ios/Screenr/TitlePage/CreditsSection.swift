import ScreenrKit
import SwiftUI

// A title's cast and crew, as the server sends them: one row that scrolls
// sideways to the screen's edges, with each person's round photo over their
// name and role. A person opens the page of their movies and shows.
struct CreditsSection: View {
  let people: [CreditedPerson]
  // The page's margin on each side, which the row scrolls through.
  let margin: CGFloat
  @ScaledMetric private var photo = 68.0
  @ScaledMetric private var column = 76.0

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Cast and crew")
        .font(.title3.bold())
      SidewaysRow(items: people, picture: photo, column: column, margin: margin) { person in
        NavigationLink(value: person.destination) {
          CreditedPersonLabel(person: person, photo: photo)
        }
        .buttonStyle(.plain)
      } words: { person in
        CreditedPersonName(name: person.name.wordPerLine, role: person.role?.wordPerLine)
      }
      .padding(.horizontal, -margin)
    }
  }
}

private struct CreditedPersonLabel: View {
  let person: CreditedPerson
  let photo: CGFloat

  var body: some View {
    VStack(spacing: 6) {
      PersonPhoto(path: person.photoPath, name: person.name, width: photo)
      CreditedPersonName(name: person.name, role: person.role)
    }
    .frame(maxWidth: .infinity)
    .contentShape(.rect)
  }
}

private struct CreditedPersonName: View {
  let name: String
  let role: String?

  var body: some View {
    VStack(spacing: 2) {
      Text(name)
        .fontWeight(.semibold)
      if let role {
        Text(role)
          .foregroundStyle(.muted)
      }
    }
    .font(.footnote)
    .multilineTextAlignment(.center)
    .fixedSize(horizontal: false, vertical: true)
  }
}
