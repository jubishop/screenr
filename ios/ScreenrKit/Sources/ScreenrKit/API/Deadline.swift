import Foundation
import Synchronization

extension ScreenrAPI {
  // Sends a request that gives up once `deadline` passes on `clock`, failing
  // as `.timedOut` with the request's ID.
  func send<Response>(
    _ request: APIRequest<Response>,
    within deadline: Duration,
    clock: any Clock<Duration>
  ) async -> Result<Response, APIError> {
    let expiry = RequestExpiry(deadline: deadline)
    let request = request.expiring(with: expiry)
    return await withTaskGroup(of: DeadlineOutcome<Response>.self) { group in
      group.addTask {
        do throws(APIError) {
          return .response(.success(try await send(request)))
        } catch {
          return .response(.failure(error))
        }
      }
      group.addTask {
        do {
          try await clock.sleep(for: deadline)
          return .expired
        } catch {
          return .stopped
        }
      }
      while let outcome = await group.next() {
        switch outcome {
        case .response(let result):
          group.cancelAll()
          guard expiry.hasPassed, case .failure(let error) = result, error.kind == .cancelled
          else { return result }
          return .failure(APIError(kind: .timedOut, requestID: error.requestID))
        case .expired:
          expiry.pass()
          group.cancelAll()
        case .stopped:
          continue
        }
      }
      return .failure(APIError(kind: .cancelled, requestID: ""))
    }
  }
}

// A request's deadline, which the client gives the transport, and whether it
// passed. Giving up cancels the request, and a cancelled task can't say why, so
// the request carries this for the client to record a timeout rather than a
// call the member left.
final class RequestExpiry: Sendable {
  let deadline: Duration
  private let passed = Mutex(false)

  init(deadline: Duration) {
    self.deadline = deadline
  }

  var hasPassed: Bool { passed.withLock { $0 } }

  func pass() {
    passed.withLock { $0 = true }
  }
}

private enum DeadlineOutcome<Response: Sendable>: Sendable {
  case response(Result<Response, APIError>)
  case expired
  case stopped
}
