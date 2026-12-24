import SwiftUI

// A list's heading, such as "From your circle", as the section's first row:
// section headers are too faint and do not grow with Dynamic Type.
struct ListHeader: View {
  let title: String

  init(_ title: String) {
    self.title = title
  }

  var body: some View {
    Text(title)
      .font(.headline)
  }
}

// A titled section's first row: its heading and what the section holds.
struct ListSectionIntroduction: View {
  let heading: String
  let description: String

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      ListHeader(heading)
      Text(description)
        .font(.subheadline)
        .foregroundStyle(.muted)
    }
  }
}

// A symbol before a few words, as one line of text that wraps and grows with
// Dynamic Type, unlike a label's fixed symbol column in a list row. The
// symbol is decorative.
struct SymbolText: View {
  let title: String
  let systemImage: String

  init(_ title: String, systemImage: String) {
    self.title = title
    self.systemImage = systemImage
  }

  var body: some View {
    Text("\(Image(systemName: systemImage)) \(title)")
      .accessibilityLabel(title)
  }
}

// A list row's action, such as Clear date, as text that follows Dynamic Type,
// which a plain titled button in a list did not for the accessibility audit.
// A destructive one is red. The whole row takes the tap.
struct ActionRowText: View {
  let title: String
  var role: ButtonRole?

  init(_ title: String, role: ButtonRole? = nil) {
    self.title = title
    self.role = role
  }

  var body: some View {
    let row = Text(title)
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(.rect)
    if role == .destructive {
      row.foregroundStyle(.danger)
    } else {
      row
    }
  }
}
