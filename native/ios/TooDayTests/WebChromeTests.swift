import Foundation
import Testing

@testable import TooDay

@MainActor
struct WebChromeModelTests {
  private static func chrome(_ tab: JSONValue, sheetOpen: JSONValue = .bool(false), canGoBack: JSONValue = .bool(false)) -> JSONValue {
    .object(["tab": tab, "sheetOpen": sheetOpen, "canGoBack": canGoBack])
  }

  @Test func ignoresTheStateUntilTheWebIsInitialized() {
    let model = WebChromeModel()
    model.receive(Self.chrome(.string("today")))
    #expect(model.chrome == .initial)
    #expect(!model.showsTabBar)

    model.webInitialized()
    model.receive(Self.chrome(.string("today")))
    #expect(model.chrome == WebChrome(tab: .today, sheetOpen: false, canGoBack: false))
    #expect(model.showsTabBar)
  }

  @Test func showsTheTabBarOnlyOnATabWithTheSheetClosed() {
    let model = WebChromeModel()
    model.webInitialized()
    model.receive(Self.chrome(.string("projects"), sheetOpen: .bool(true), canGoBack: .bool(true)))
    #expect(!model.showsTabBar)
    #expect(!model.allowsSwipeBack)

    model.receive(Self.chrome(.null, canGoBack: .bool(true)))
    #expect(model.chrome == WebChrome(tab: nil, sheetOpen: false, canGoBack: true))
    #expect(!model.showsTabBar)
    #expect(model.allowsSwipeBack)
  }

  @Test(arguments: [
    JSONValue.object(["tab": .string("settings"), "sheetOpen": .bool(false), "canGoBack": .bool(false)]),
    JSONValue.object(["sheetOpen": .bool(false), "canGoBack": .bool(false)]),
    JSONValue.object(["tab": .string("today"), "canGoBack": .bool(false)]),
    JSONValue.object(["tab": .string("today"), "sheetOpen": .string("false"), "canGoBack": .bool(false)]),
    JSONValue.object(["tab": .string("today"), "sheetOpen": .bool(false)]),
    JSONValue.null,
  ])
  func keepsTheLastStateWhenTheNewOneIsWrong(params: JSONValue) {
    let model = WebChromeModel()
    model.webInitialized()
    model.receive(Self.chrome(.string("insights")))
    model.receive(params)
    #expect(model.chrome == WebChrome(tab: .insights, sheetOpen: false, canGoBack: false))
  }

  @Test func acceptsUnknownFields() {
    let model = WebChromeModel()
    model.webInitialized()
    model.receive(.object(["tab": .string("today"), "sheetOpen": .bool(false), "canGoBack": .bool(true), "future": .number(1)]))
    #expect(model.chrome == WebChrome(tab: .today, sheetOpen: false, canGoBack: true))
  }

  @Test func forgetsEverythingWhenANewDocumentStarts() {
    let model = WebChromeModel()
    model.webInitialized()
    model.receive(Self.chrome(.string("today"), sheetOpen: .bool(true), canGoBack: .bool(true)))
    model.documentStarted()
    #expect(model.chrome == .initial)
    #expect(!model.ready)
    #expect(model.allowsSwipeBack)
  }
}

extension WebKitTests {
  @MainActor
  struct WebShellEventTests {
    private static let webOrigin = "https://localhost:59999"
    private static let page = webOrigin + "/"

    private struct Tab: Encodable {
      let tab: String
    }

    @Test
    func tellsTheWebTheTabBarHeightAndFollowsItsState() async throws {
      let page = try BridgePage(webOrigin: Self.webOrigin)
      page.shell.tabBarHeight = 49
      try await page.load(at: Self.page)
      try await page.post(BridgeText.initialize(id: "hello"))
      let answers = try await page.waitForAnswers(1)
      #expect(answers.first?.object?["result"]?.object?["tabBarHeight"] == .number(49))

      try await page.post(#"{"jsonrpc":"2.0","method":"initialized","params":{}}"#)
      try await page.post(#"{"jsonrpc":"2.0","method":"chrome.changed","params":{"tab":"projects","sheetOpen":false,"canGoBack":true}}"#)
      try await waitUntil { page.shell.chrome.chrome == WebChrome(tab: .projects, sheetOpen: false, canGoBack: true) }
      #expect(page.shell.chrome.showsTabBar)
    }

    @Test
    func sendsEventsOnlyAfterTheWebIsInitialized() async throws {
      let page = try BridgePage(webOrigin: Self.webOrigin)
      try await page.load(at: Self.page)
      try await page.post(BridgeText.initialize(id: "hello"))
      _ = try await page.waitForAnswers(1)

      await page.shell.notify("tab.selected", params: Tab(tab: "today"))
      try await page.post(#"{"jsonrpc":"2.0","method":"initialized","params":{}}"#)
      try await waitUntil { page.shell.chrome.ready }
      await page.shell.notify("tab.selected", params: Tab(tab: "insights"))

      let answers = try await page.waitForAnswers(2)
      #expect(
        answers.last
          == .object(["jsonrpc": .string("2.0"), "method": .string("tab.selected"), "params": .object(["tab": .string("insights")])])
      )
      #expect(try await page.answers().count == 2)
    }

    @Test
    func forgetsTheStateWhenTheWebAsksToInitializeAgain() async throws {
      let page = try BridgePage(webOrigin: Self.webOrigin)
      try await page.load(at: Self.page)
      try await page.post(BridgeText.initialize(id: "first"))
      try await page.post(#"{"jsonrpc":"2.0","method":"initialized","params":{}}"#)
      try await page.post(#"{"jsonrpc":"2.0","method":"chrome.changed","params":{"tab":"today","sheetOpen":true,"canGoBack":true}}"#)
      try await waitUntil { page.shell.chrome.chrome.sheetOpen }

      try await page.post(BridgeText.initialize(id: "second"))
      _ = try await page.waitForAnswers(2)
      #expect(page.shell.chrome.chrome == .initial)
      #expect(!page.shell.chrome.ready)
    }

    @Test
    func forgetsTheStateWhenANewDocumentIsCommitted() async throws {
      let server = try LocalHTTPServer { _ in .init(status: 200, headers: ["Content-Type": "text/html", "Cache-Control": "no-store"]) }
      let origin = try await server.start()
      defer { server.stop() }
      let webOrigin = try #require(WebOrigin(configuration: origin.absoluteString))
      let shell = WebShell(webOrigin: webOrigin, openExternally: { _ in }, handlers: [])
      shell.start()
      try await waitUntil { server.requests.count == 1 && !shell.webView.isLoading }
      for message in [
        #"{"jsonrpc":"2.0","method":"initialized","params":{}}"#,
        #"{"jsonrpc":"2.0","method":"chrome.changed","params":{"tab":"today","sheetOpen":false,"canGoBack":false}}"#,
      ] {
        _ = try await shell.webView.callAsyncJavaScript(
          "window.webkit.messageHandlers.tooday.postMessage(text)", arguments: ["text": message], in: nil, contentWorld: .page)
      }
      try await waitUntil { shell.chrome.showsTabBar }

      shell.webView.reload()
      try await waitUntil { server.requests.count == 2 }
      try await waitUntil { !shell.chrome.ready }
      #expect(shell.chrome.chrome == .initial)
    }
  }
}
