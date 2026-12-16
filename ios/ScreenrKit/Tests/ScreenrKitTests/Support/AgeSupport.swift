import Foundation
import ScreenrKit
import Testing

// Apple's Declared Age Range service, as a script: answers as the test sets
// it up, and records each gate the check asks about.
@MainActor
final class FakeAgeAssurance: AgeAssurance {
  struct Failure: Error {}

  var required: Result<Bool, Failure>
  var answers: [Result<DeclaredAge, Failure>]
  // Runs as each age range is answered, such as to cancel the check's task.
  var answering: () -> Void = {}
  private(set) var gates: [Int] = []

  init(required: Result<Bool, Failure> = .success(true), answers: [DeclaredAge] = []) {
    self.required = required
    self.answers = answers.map { .success($0) }
  }

  func isRequired() async throws -> Bool {
    try Task.checkCancellation()
    return try required.get()
  }

  func declaredAge(gate: Int) async throws -> DeclaredAge {
    gates.append(gate)
    guard !answers.isEmpty else {
      Issue.record("The check asked for an age range more times than the test expected")
      throw Failure()
    }
    answering()
    return try answers.removeFirst().get()
  }
}
