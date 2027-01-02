import Foundation
import Testing
import WebKit

@testable import TooDay

extension WebKitTests {
  @MainActor
  @Suite(.timeLimit(.minutes(1)))
  struct WebShellRecoveryTests {
    final class Events {
      var crashes = 0
      var failures = 0
      var reload = true
    }

    let events = Events()

    func shell(_ origin: URL) throws -> WebShell {
      let webOrigin = try #require(WebOrigin(configuration: origin.absoluteString))
      let events = self.events
      return WebShell(
        webOrigin: webOrigin,
        openExternally: { _ in },
        handlers: [],
        onCrash: {
          events.crashes += 1
          return events.reload
        },
        onLoadFailure: { events.failures += 1 }
      )
    }

    func serving() async throws -> (LocalHTTPServer, URL) {
      let server = try LocalHTTPServer { _ in .init(status: 200, headers: ["Content-Type": "text/html", "Cache-Control": "no-store"]) }
      return (server, try await server.start())
    }

    func kill(_ webView: WKWebView) throws {
      let selector = NSSelectorFromString("_killWebContentProcess")
      try #require(webView.responds(to: selector))
      webView.perform(selector)
    }

    func settle() async throws {
      try await Task.sleep(for: .milliseconds(500))
    }

    @Test func reloadsThePageWhenTheWebContentProcessIsGone() async throws {
      let (server, origin) = try await serving()
      defer { server.stop() }
      let shell = try shell(origin)
      shell.start()
      try await waitUntil { server.requests.count == 1 && !shell.webView.isLoading }
      try kill(shell.webView)
      try await waitUntil { events.crashes == 1 && server.requests.count == 2 }
      #expect(shell.webView.url?.absoluteString == origin.absoluteString + "/")
      #expect(events.failures == 0)
    }

    @Test func reloadsThePathItWasOnWhenTheProcessDied() async throws {
      let (server, origin) = try await serving()
      defer { server.stop() }
      let shell = try shell(origin)
      shell.start()
      try await waitUntil { server.requests.count == 1 && !shell.webView.isLoading }
      shell.webView.load(URLRequest(url: origin.appending(path: "next")))
      try await waitUntil { server.requests.count == 2 && !shell.webView.isLoading }
      try kill(shell.webView)
      try await waitUntil { events.crashes == 1 && server.requests.count == 3 }
      #expect(server.requests.last?.path == "/next")
    }

    @Test func doesNotReportARedirectTheAppSendsOutside() async throws {
      let server = try LocalHTTPServer { request in
        request.path == "/away"
          ? .init(status: 302, headers: ["Location": "https://other.example/"])
          : .init(status: 200, headers: ["Content-Type": "text/html", "Cache-Control": "no-store"])
      }
      let origin = try await server.start()
      defer { server.stop() }
      let shell = try shell(origin)
      shell.start()
      try await waitUntil { server.requests.count == 1 && !shell.webView.isLoading }
      _ = try await shell.webView.evaluateJavaScript("location.href = '/away'; true")
      try await waitUntil { server.requests.count == 2 }
      try await settle()
      #expect(events.failures == 0)
      #expect(shell.webView.url?.path() == "/")
    }

    @Test func staysWhenTheAppDoesNotWantAReload() async throws {
      let (server, origin) = try await serving()
      defer { server.stop() }
      events.reload = false
      let shell = try shell(origin)
      shell.start()
      try await waitUntil { server.requests.count == 1 && !shell.webView.isLoading }
      try kill(shell.webView)
      try await waitUntil { events.crashes == 1 }
      try await settle()
      #expect(server.requests.count == 1)
    }

    @Test func reportsAMainDocumentThatCannotBeReached() async throws {
      let (server, origin) = try await serving()
      server.stop()
      let shell = try shell(origin)
      shell.start()
      try await waitUntil { events.failures == 1 }
      #expect(events.crashes == 0)
    }

    @Test func doesNotReportANavigationReplacedByAnother() async throws {
      let server = try LocalHTTPServer { request in
        request.path == "/slow" ? nil : .init(status: 200, headers: ["Content-Type": "text/html"])
      }
      let origin = try await server.start()
      defer { server.stop() }
      let shell = try shell(origin)
      shell.webView.load(URLRequest(url: origin.appending(path: "slow")))
      try await waitUntil { server.requests.count == 1 }
      shell.start()
      try await waitUntil { server.requests.count == 2 && !shell.webView.isLoading }
      try await settle()
      #expect(events.failures == 0)
    }

    @Test func doesNotReportALinkOpenedOutside() async throws {
      let (server, origin) = try await serving()
      defer { server.stop() }
      let shell = try shell(origin)
      shell.start()
      try await waitUntil { server.requests.count == 1 && !shell.webView.isLoading }
      _ = try await shell.webView.evaluateJavaScript("location.href = 'https://other.example/'; true")
      try await settle()
      #expect(events.failures == 0)
    }
  }
}
