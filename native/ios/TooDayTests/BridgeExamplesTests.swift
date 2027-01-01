import Foundation
import Testing

@testable import TooDay

@MainActor
struct BridgeExamplesTests {
  private struct Examples: Decodable {
    struct Request: Decodable {
      let message: JSONValue
    }

    struct ErrorExample: Decodable {
      let name: String
      let message: JSONValue
    }

    let requests: [Request]
    let webToNativeEvents: [JSONValue]
    let errors: [ErrorExample]
  }

  private static func examples() throws -> Examples {
    let url = URL(filePath: #filePath)
      .deletingLastPathComponent()
      .appending(path: "../../../packages/shared/src/native-bridge.examples.json")
      .standardized
    return try JSONDecoder().decode(Examples.self, from: Data(contentsOf: url))
  }

  private let dispatcher = Dispatcher(handlers: [])

  @Test
  func answersEveryRequestWithItsId() async throws {
    let examples = try Self.examples()
    let notFound = try #require(examples.errors.first { $0.name == "methodNotFound" }?.message.object)
    #expect(examples.requests.count >= 2)

    for request in examples.requests {
      let message = try #require(request.message.object)
      let answer = try await #require(dispatcher.answer(to: .object(message)))

      switch message["method"] {
      case .string("initialize"):
        #expect(
          answer
            == .object([
              "jsonrpc": .string("2.0"),
              "id": try #require(message["id"]),
              "result": .object(["protocol": .number(1), "capabilities": .array([])]),
            ])
        )
      default:
        #expect(answer == .object(notFound.merging(["id": try #require(message["id"])]) { $1 }))
      }
    }
  }

  @Test
  func everyAnswerCarriesOnlyResultOrError() async throws {
    for request in try Self.examples().requests {
      let answer = try await #require(dispatcher.answer(to: request.message))
      let keys = Set(try #require(answer.object).keys)
      #expect(keys == ["jsonrpc", "id", "result"] || keys == ["jsonrpc", "id", "error"])
      #expect(!answer.containsNull)
    }
  }

  @Test
  func eventsGetNoAnswer() async throws {
    let events = try Self.examples().webToNativeEvents
    #expect(!events.isEmpty)
    for event in events {
      #expect(try await dispatcher.answer(to: event) == nil)
    }
  }

  @Test
  func errorCodesMatchTheContract() throws {
    let errors = try Self.examples().errors
    #expect(errors.count == 6)
    for example in errors {
      let error = try #require(example.message.object?["error"]?.object)
      guard case .number(let raw) = error["code"] else { throw ExampleError.notANumber }
      let code = BridgeErrorCode(rawValue: Int(raw))
      #expect("\(code)" == example.name)
      #expect(error["message"] == .string(code.message))
    }
    #expect(BridgeErrorCode(rawValue: 99) == .unknown(99))
  }

  private enum ExampleError: Error {
    case notANumber
  }
}
