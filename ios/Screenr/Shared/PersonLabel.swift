import ScreenrKit
import SwiftUI

// A member in a list: their photo or initial, display name, and @username
// beneath.
struct PersonLabel: View {
  enum Detail {
    case username
    // A blocked person shows only their name, since blocking hides the
    // profile.
    case nameOnly
  }

  let person: Person
  var detail = Detail.username

  var body: some View {
    HStack(spacing: 12) {
      Avatar(person, size: 40)
      PersonName(person: person, detail: detail)
    }
  }
}

// The words of a `PersonLabel`.
struct PersonName: View {
  let person: Person
  var detail = PersonLabel.Detail.username

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(person.displayName)
        .font(.body.weight(.semibold))
      if detail == .username {
        Text("@" + person.username)
          .font(.subheadline)
          .foregroundStyle(.muted)
      }
    }
    .multilineTextAlignment(.leading)
  }
}
