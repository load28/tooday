import Foundation
import Testing
import WebKit

@testable import TooDay

extension JSONValue {
  var object: [String: JSONValue]? {
    guard case .object(let value) = self else { return nil }
    return value
  }

  var containsNull: Bool {
    switch self {
    case .null: true
    case .array(let values): values.contains { $0.containsNull }
    case .object(let values): values.values.contains { $0.containsNull }
    case .bool, .number, .string: false
    }
  }

  var text: String {
    get throws { String(decoding: try JSONEncoder().encode(self), as: UTF8.self) }
  }

  init(text: String) throws {
    self = try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
  }
}

extension Dispatcher {
  func answer(to message: JSONValue) async throws -> JSONValue? {
    guard let answer = await receive(try message.text) else { return nil }
    return try JSONValue(text: answer)
  }
}

enum BridgeText {
  static func initialize(id: String = "size", pad: String) -> String {
    #"{"jsonrpc":"2.0","id":"\#(id)","method":"initialize","params":{"protocol":1,"pad":"\#(pad)"}}"#
  }

  static func initialize(id: String = "size", bytes: Int) throws -> String {
    let padding = bytes - initialize(id: id, pad: "").utf8.count
    try #require(padding > 0)
    return initialize(id: id, pad: String(repeating: "a", count: padding))
  }

  static func initialize(id: String = "size", hangul count: Int) -> String {
    initialize(id: id, pad: String(repeating: "가", count: count))
  }

  static func request(_ method: String, id: String, params: String = "{}") -> String {
    #"{"jsonrpc":"2.0","id":"\#(id)","method":"\#(method)","params":\#(params)}"#
  }

  static func initialize(id: String) -> String {
    request("initialize", id: id, params: #"{"protocol":1}"#)
  }
}

@MainActor
final class Gate {
  private var continuation: CheckedContinuation<Void, Never>?
  private(set) var isWaiting = false

  func wait() async {
    await withCheckedContinuation { continuation in
      self.continuation = continuation
      isWaiting = true
    }
  }

  func open() {
    continuation?.resume()
    continuation = nil
  }
}

@MainActor
final class BridgePage {
  let shell: WebShell
  var webView: WKWebView { shell.webView }

  init(webOrigin: String, handlers: [BridgeHandler] = []) throws {
    let origin = try #require(WebOrigin(configuration: webOrigin))
    shell = WebShell(webOrigin: origin, openExternally: { _ in }, handlers: handlers)
    shell.webView.navigationDelegate = nil
  }

  func load(at page: String, body: String = "") async throws {
    let url = try #require(URL(string: page))
    let title = UUID().uuidString
    webView.loadHTMLString(
      """
      <!doctype html><html><head><script>
      window.handlerType = typeof window.webkit?.messageHandlers?.tooday;
      window.answers = [];
      window.addEventListener('tooday:native', (event) => window.answers.push(event.detail));
      </script><title>\(title)</title></head><body>\(body)</body></html>
      """,
      baseURL: url
    )
    try await waitUntil { self.webView.title == title && !self.webView.isLoading }
  }

  func post(_ text: String) async throws {
    _ = try await webView.callAsyncJavaScript(
      "window.webkit.messageHandlers.tooday.postMessage(text)",
      arguments: ["text": text],
      in: nil,
      contentWorld: .page
    )
  }

  func run(_ script: String) async throws {
    _ = try await webView.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page)
  }

  func value(_ expression: String) async throws -> Any? {
    try await webView.callAsyncJavaScript("return \(expression)", arguments: [:], in: nil, contentWorld: .page)
  }

  func answers() async throws -> [JSONValue] {
    let texts = try #require(try await value("window.answers") as? [String])
    return try texts.map(JSONValue.init(text:))
  }

  func answerIds() async throws -> [String] {
    try await answers().map { answer in
      guard case .string(let id) = answer.object?["id"] else { return "" }
      return id
    }
  }

  func waitForAnswers(_ count: Int) async throws -> [JSONValue] {
    let deadline = ContinuousClock.now + .seconds(20)
    while try await answers().count < count {
      try #require(ContinuousClock.now < deadline)
      try await Task.sleep(for: .milliseconds(20))
    }
    return try await answers()
  }
}
