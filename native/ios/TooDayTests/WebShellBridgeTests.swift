import Foundation
import Testing
import WebKit

@testable import TooDay

extension WebKitTests {
  @MainActor
  struct WebShellBridgeTests {
    private static let webOrigin = "https://localhost:59999"
    private static let page = webOrigin + "/"
    private static let otherPortPage = "https://localhost:59998/"

    private final class Calls {
      var ids: [String] = []
    }

    private struct Record: Codable {
      let id: String
    }

    private static func recording(into calls: Calls) -> BridgeHandler {
      BridgeHandler("test.record") { (record: Record) in
        calls.ids.append(record.id)
        return record
      }
    }

    @Test
    func registersTheHandlerBeforeTheFirstDocumentRuns() async throws {
      let page = try BridgePage(webOrigin: Self.webOrigin)
      try await page.load(at: Self.page)
      #expect(try await page.value("window.handlerType") as? String == "object")
    }

    @Test
    func releasesTheWebViewWithTheShell() async throws {
      weak var webView: WKWebView?
      do {
        let page = try BridgePage(webOrigin: Self.webOrigin)
        try await page.load(at: Self.page)
        webView = page.webView
      }
      try await waitUntil { webView == nil }
    }

    @Test(arguments: [("https://localhost:59999", "https://localhost:59999/"), ("https://localhost", "https://localhost/")])
    func answersInitializeWithAnEvent(webOrigin: String, url: String) async throws {
      let page = try BridgePage(webOrigin: webOrigin)
      try await page.load(at: url)
      try await page.post(BridgeText.initialize(id: "hello"))

      let answers = try await page.waitForAnswers(1)
      #expect(
        answers == [
          .object([
            "jsonrpc": .string("2.0"),
            "id": .string("hello"),
            "result": .object(["protocol": .number(1), "capabilities": .array([])]),
          ])
        ]
      )
    }

    @Test
    func ignoresASubframeOfTheSameOrigin() async throws {
      let page = try BridgePage(webOrigin: Self.webOrigin)
      let frameScript = """
        <script>
        parent.frameHandlerType = typeof window.webkit?.messageHandlers?.tooday;
        window.webkit.messageHandlers.tooday.postMessage(JSON.stringify({ jsonrpc: '2.0', id: 'frame', method: 'initialize', params: { protocol: 1 } }));
        parent.framePosted = true;
        </script>
        """
      try await page.load(at: Self.page, body: "<iframe srcdoc=\"\(frameScript)\"></iframe>")
      try await waitUntilTrue(page, "window.framePosted === true")
      #expect(try await page.value("window.frameHandlerType") as? String == "object")

      try await page.post(BridgeText.initialize(id: "main"))
      _ = try await page.waitForAnswers(1)
      #expect(try await page.answerIds() == ["main"])
    }

    @Test
    func ignoresAnOriginThatDiffersOnlyInPort() async throws {
      let calls = Calls()
      let page = try BridgePage(webOrigin: Self.webOrigin, handlers: [Self.recording(into: calls)])
      try await page.load(at: Self.otherPortPage)
      #expect(try await page.value("window.handlerType") as? String == "object")
      try await page.post(BridgeText.request("test.record", id: "other", params: #"{"id":"other"}"#))
      try await page.post(BridgeText.initialize(id: "other-initialize"))

      try await page.load(at: Self.page)
      try await page.post(BridgeText.request("test.record", id: "main", params: #"{"id":"main"}"#))
      _ = try await page.waitForAnswers(1)
      #expect(calls.ids == ["main"])
      #expect(try await page.answerIds() == ["main"])
    }

    @Test
    func answersUpToTheByteLimit() async throws {
      let page = try BridgePage(webOrigin: Self.webOrigin)
      try await page.load(at: Self.page)

      try await page.post(try BridgeText.initialize(id: "over", bytes: 65_537))
      try await page.post(BridgeText.initialize(id: "hangul", hangul: 22_000))
      try await page.post(try BridgeText.initialize(id: "limit", bytes: 65_536))
      _ = try await page.waitForAnswers(1)
      #expect(try await page.answerIds() == ["limit"])
    }

    @Test
    func dropsBodiesThatAreNotAVersion2String() async throws {
      let page = try BridgePage(webOrigin: Self.webOrigin)
      try await page.load(at: Self.page)

      try await page.run(
        "window.webkit.messageHandlers.tooday.postMessage({ jsonrpc: '2.0', id: 'object', method: 'initialize', params: { protocol: 1 } })"
      )
      try await page.post(#"{"jsonrpc":"1.0","id":"old","method":"initialize","params":{"protocol":1}}"#)
      try await page.post(BridgeText.initialize(id: "ok"))
      _ = try await page.waitForAnswers(1)
      #expect(try await page.answerIds() == ["ok"])
    }

    @Test
    func answersWithTheRegisteredCapabilities() async throws {
      let page = try BridgePage(
        webOrigin: Self.webOrigin,
        handlers: [BridgeHandler("test.echo") { (record: Record) in record }]
      )
      try await page.load(at: Self.page)
      try await page.post(BridgeText.initialize(id: "caps"))

      let answer = try #require(try await page.waitForAnswers(1).first)
      #expect(answer.object?["result"] == .object(["protocol": .number(1), "capabilities": .array([.string("test.echo")])]))
    }

    @Test
    func answersALateReplyOnTheWebOrigin() async throws {
      let gate = Gate()
      let page = try BridgePage(webOrigin: Self.webOrigin, handlers: [Self.slow(gate)])
      try await page.load(at: Self.page)
      try await page.post(BridgeText.request("test.slow", id: "late", params: #"{"id":"late"}"#))
      try await waitUntil { gate.isWaiting }

      gate.open()
      _ = try await page.waitForAnswers(1)
      #expect(try await page.answerIds() == ["late"])
    }

    @Test
    func dropsALateReplyAfterLeavingTheWebOrigin() async throws {
      let gate = Gate()
      let page = try BridgePage(webOrigin: Self.webOrigin, handlers: [Self.slow(gate)])
      try await page.load(at: Self.page)
      try await page.post(BridgeText.request("test.slow", id: "late", params: #"{"id":"late"}"#))
      try await waitUntil { gate.isWaiting }

      try await page.load(at: Self.otherPortPage)
      gate.open()
      for _ in 0..<50 {
        try await Task.sleep(for: .milliseconds(20))
        #expect(try await page.answers().isEmpty)
      }
    }

    private static func slow(_ gate: Gate) -> BridgeHandler {
      BridgeHandler("test.slow") { (record: Record) in
        await gate.wait()
        return record
      }
    }

    private func waitUntilTrue(_ page: BridgePage, _ expression: String) async throws {
      let deadline = ContinuousClock.now + .seconds(20)
      while try await page.value(expression) as? Bool != true {
        try #require(ContinuousClock.now < deadline)
        try await Task.sleep(for: .milliseconds(20))
      }
    }
  }
}
