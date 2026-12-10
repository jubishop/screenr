import ScreenrKit
import SwiftUI

// People named in a line of text, each name opening their profile, such as
// "Mutual friends: Ben Ortiz (@ben), Cam Rivera (@cam)". Buttons keep each
// name at a tappable hit area even when a wide window fits the line on one row.
struct ProfileLinksText: View {
  var prefix = ""
  let people: [Person]
  let separator: String
  var name: KeyPath<Person, String> = \.displayName
  @Environment(ShellModel.self) private var shell

  var body: some View {
    FlowLayout(spacing: 0, lineSpacing: 0) {
      if !prefix.isEmpty {
        Text(prefix)
      }
      ForEach(Array(people.enumerated()), id: \.element.id) { index, person in
        HStack(alignment: .lastTextBaseline, spacing: 0) {
          Button {
            shell.router.open(.profile(username: person.username))
          } label: {
            Text(person[keyPath: name])
              .multilineTextAlignment(.leading)
              .frame(minWidth: 44, minHeight: 44, alignment: .leading)
              .contentShape(.rect)
          }
          .buttonStyle(.borderless)
          if index + 1 < people.count {
            Text(separator)
          }
        }
      }
    }
  }
}
