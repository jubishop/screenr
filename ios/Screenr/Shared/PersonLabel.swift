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
  // What to call them, such as "You", or nil for their display name.
  var name: String?
  var detail = Detail.username

  var body: some View {
    HStack(spacing: 12) {
      Avatar(person, size: 40)
      PersonName(person: person, name: name, detail: detail)
    }
  }
}

// The words of a `PersonLabel`.
struct PersonName: View {
  let person: Person
  var name: String?
  var detail = PersonLabel.Detail.username

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(name ?? person.displayName)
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
