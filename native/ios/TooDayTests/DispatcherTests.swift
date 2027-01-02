import Foundation
import Testing

@testable import TooDay

@MainActor
struct DispatcherTests {
  private struct Echo: Codable, Equatable {
    let text: String
  }

  private struct Failure: Error {}

  private static func request(_ method: String, id: String = "1", params: JSONValue = .object([:])) -> JSONValue {
    .object(["jsonrpc": .string("2.0"), "id": .string(id), "method": .string(method), "params": params])
  }

  private static let initialize = request("initialize", params: .object(["protocol": .number(1)]))

  @Test
  func listsRegisteredHandlersAsCapabilities() async throws {
    let dispatcher = Dispatcher(handlers: [BridgeHandler("test.echo") { (echo: Echo) in echo }])
    let answer = try await #require(dispatcher.answer(to: Self.initialize))
    #expect(answer.object?["result"] == .object(["protocol": .number(1), "capabilities": .array([.string("test.echo")])]))
  }

  @Test(arguments: [
    ([], nil),
    (["test.a", "test.b"], nil),
    (["test.a", "initialize"], "initialize"),
    (["initialize"], "initialize"),
    (["test.a", "test.b", "test.a"], "test.a"),
    (["test.a", "test.b", "test.b", "test.a"], "test.b"),
  ] as [([String], String?)])
  func findsAMethodThatCannotBeRegistered(methods: [String], conflict: String?) {
    #expect(Dispatcher.conflictingMethod(in: methods) == conflict)
  }

  @Test
  func passesParamsAndResultThroughAHandler() async throws {
    let dispatcher = Dispatcher(handlers: [BridgeHandler("test.echo") { (echo: Echo) in echo }])
    let answer = try await dispatcher.answer(to: Self.request("test.echo", params: .object(["text": .string("a")])))
    #expect(answer?.object?["result"] == .object(["text": .string("a")]))
  }

  @Test(arguments: [
    ("initialize", JSONValue.object(["protocol": .string("1")]), -32602),
    ("initialize", JSONValue.null, -32602),
    ("test.echo", JSONValue.object([:]), -32602),
    ("test.failing", JSONValue.object([:]), -32603),
    ("test.busy", JSONValue.object([:]), 3),
    ("test.missing", JSONValue.object([:]), -32601),
  ])
  func answersErrorsWithTheRequestId(method: String, params: JSONValue, code: Int) async throws {
    let dispatcher = Dispatcher(handlers: [
      BridgeHandler("test.echo") { (echo: Echo) in echo },
      BridgeHandler("test.failing") { (_: [String: String]) -> Echo in throw Failure() },
      BridgeHandler("test.busy") { (_: [String: String]) -> Echo in throw BridgeErrorCode.busy },
    ])
    let answer = try await #require(dispatcher.answer(to: Self.request(method, id: "req-7", params: params)))
    let expected = BridgeErrorCode(rawValue: code)
    #expect(
      answer
        == .object([
          "jsonrpc": .string("2.0"),
          "id": .string("req-7"),
          "error": .object(["code": .number(Double(code)), "message": .string(expected.message)]),
        ])
    )
  }

  @Test(arguments: [
    "",
    "not json",
    "[]",
    #"{"jsonrpc":"1.0","id":"1","method":"initialize","params":{"protocol":1}}"#,
    #"{"id":"1","method":"initialize","params":{"protocol":1}}"#,
    #"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocol":1}}"#,
    #"{"jsonrpc":"2.0","id":null,"method":"initialize","params":{"protocol":1}}"#,
    #"{"jsonrpc":"2.0","method":"initialize","params":{"protocol":1}}"#,
  ])
  func dropsWhatIsNotARequest(text: String) async {
    #expect(await Dispatcher(handlers: []).receive(text) == nil)
  }

  @Test
  func acceptsUpToTheByteLimit() async throws {
    let dispatcher = Dispatcher(handlers: [])
    #expect(await dispatcher.receive(try BridgeText.initialize(bytes: 65_536)) != nil)
    #expect(await dispatcher.receive(try BridgeText.initialize(bytes: 65_537)) == nil)
    #expect(await dispatcher.receive(BridgeText.initialize(hangul: 22_000)) == nil)
  }

  @Test
  func passesAnEventWithoutAnIdToItsHandlerWithoutAnswering() async throws {
    var heard: [JSONValue] = []
    let dispatcher = Dispatcher(handlers: [], events: ["test.event": { heard.append($0) }])
    let event = JSONValue.object(["jsonrpc": .string("2.0"), "method": .string("test.event"), "params": .object(["a": .number(1)])])
    #expect(try await dispatcher.answer(to: event) == nil)
    #expect(heard == [.object(["a": .number(1)])])
  }

  @Test(arguments: [
    #"{"jsonrpc":"2.0","id":null,"method":"test.event","params":{}}"#,
    #"{"jsonrpc":"2.0","id":1,"method":"test.event","params":{}}"#,
    #"{"jsonrpc":"1.0","method":"test.event","params":{}}"#,
    #"{"jsonrpc":"2.0","method":"future.event","params":{}}"#,
  ])
  func doesNotRunAnEventHandlerForWhatIsNotThatEvent(text: String) async {
    var heard = 0
    let dispatcher = Dispatcher(handlers: [], events: ["test.event": { _ in heard += 1 }])
    #expect(await dispatcher.receive(text) == nil)
    #expect(heard == 0)
  }

  @Test
  func answersAnEventNameSentWithAnIdAsAnUnknownMethod() async throws {
    var heard = 0
    let dispatcher = Dispatcher(handlers: [], events: ["test.event": { _ in heard += 1 }])
    let answer = try await dispatcher.answer(to: Self.request("test.event"))
    #expect(answer?.object?["error"]?.object?["code"] == .number(-32601))
    #expect(heard == 0)
  }

  @Test
  func addsTheTabBarHeightToEachInitializeAnswerOnlyWhenThereIsOne() async throws {
    var height: Double?
    var initializations = 0
    let dispatcher = Dispatcher(handlers: []) {
      initializations += 1
      return height
    }
    let without = try await #require(dispatcher.answer(to: Self.initialize))
    #expect(without.object?["result"] == .object(["protocol": .number(1), "capabilities": .array([])]))

    height = 49
    let with = try await #require(dispatcher.answer(to: Self.initialize))
    #expect(with.object?["result"]?.object?["tabBarHeight"] == .number(49))
    #expect(initializations == 2)
  }
}
