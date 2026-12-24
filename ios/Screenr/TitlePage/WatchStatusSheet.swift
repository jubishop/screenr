import ScreenrKit
import SwiftUI

// The status button's choices: Want to watch, Watching, Caught up for TV,
// Finished, Stopped watching, and Not interested, with the current one
// checked, and Clear status. Choosing one closes the sheet and saves it;
// Finished records today. While a progress status exists, Last finished
// changes or clears the date. Switching a top 10 title to Want to watch or
// Not interested asks here first. A feed entry's sheet starts with the
// friends to watch the title with, whose lists it leads to.
struct WatchStatusSheet: View {
  let header: TitleHeader
  let model: TitlePageModel
  @State private var date: Date
  // The friends' lists above the choices, while they show.
  @State private var path: [TitlePicks.Step] = []

  init(header: TitleHeader, model: TitlePageModel) {
    self.header = header
    self.model = model
    var start = Date.now
    if let finishedOn = header.finishedOn, let stored = CalendarDay.date(from: finishedOn) {
      start = stored
    }
    _date = State(initialValue: start)
  }

  var body: some View {
    NavigationStack(path: $path) {
      List {
        if let picks = model.statusSheetPicks(header) {
          Section {
            PickRow(picks: picks, header: header, model: model, path: $path)
          }
        }
        Section {
          ForEach(header.statusOptions, id: \.self) { status in
            choice(status.label, chosen: status == header.status) { choose(status) }
              .accessibilityIdentifier("status-\(status.rawValue)")
          }
          if header.status != nil {
            choice("Clear status", chosen: false) { choose(nil) }
          }
        }
        if let leaving = model.leaving, leaving.switchesStatus {
          Section {
            Text(leaving.message)
            Button(role: .destructive) {
              Task { await model.confirm(leaving, for: header) }
            } label: {
              ActionRowText(leaving.action, role: .destructive)
            }
            Button {
              model.leaving = nil
            } label: {
              ActionRowText("Cancel")
            }
          }
        }
        if header.showsFinishedDate {
          Section {
            DatePicker(
              "Last finished",
              selection: $date,
              in: earliest...Date.now,
              displayedComponents: .date
            )
            // Save date shows once the chosen day differs from the stored one.
            if CalendarDay.string(from: date) != header.finishedOn {
              Button {
                Task { await model.saveFinishedDate(CalendarDay.string(from: date), for: header) }
              } label: {
                ActionRowText("Save date")
              }
            }
            if header.finishedOn != nil {
              Button {
                Task { await model.saveFinishedDate(nil, for: header) }
              } label: {
                ActionRowText("Clear date")
              }
            }
          }
        }
      }
      .disabled(model.write == .saving)
      .navigationTitle("Watch status")
      .toolbarTitleDisplayMode(.inline)
      .toolbar { CloseButton() }
      .navigationDestination(for: TitlePicks.Step.self) { step in
        PickStepList(step: step, header: header, model: model)
      }
    }
    .keyboardSafeNavigation(path)
  }

  private var earliest: Date {
    CalendarDay.date(from: CalendarDay.earliest) ?? .distantPast
  }

  private func choose(_ status: WatchStatus?) {
    Task { await model.choose(status, for: header, today: CalendarDay.today()) }
  }

  private func choice(_ label: String, chosen: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack {
        Text(label)
        Spacer()
        if chosen {
          Image(systemName: "checkmark")
            .foregroundStyle(.tint)
        }
      }
      .contentShape(Rectangle())
    }
  }
}
