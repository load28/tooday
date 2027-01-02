import Foundation
import Testing
import WebKit

@testable import TooDay

extension WebKitTests {
  @MainActor
  struct WebSessionOpenerTests {
    let ticket = String(repeating: "ab", count: 32)

    private func serve(_ respond: @escaping @Sendable (LocalHTTPServer.Request) -> LocalHTTPServer.Reply) async throws
      -> (LocalHTTPServer, URL)
    {
      let server = try LocalHTTPServer(respond: respond)
      return (server, try await server.start())
    }

    private func cookies(in store: WKWebsiteDataStore) async -> [HTTPCookie] {
      await store.httpCookieStore.allCookies()
    }

    @Test func sendsTheTicketInAHeaderAndKeepsTheCookie() async throws {
      let (server, origin) = try await serve { request in
        request.path == WebSessionOpener.path
          ? .init(status: 200, headers: ["Set-Cookie": "session=web; Path=/; HttpOnly", "Cache-Control": "no-store"])
          : .init(status: 404)
      }
      defer { server.stop() }
      let store = WKWebsiteDataStore.nonPersistent()
      let opener = try #require(WebSessionOpener(bffOrigin: origin, dataStore: store))
      #expect(await opener.open(ticket: ticket))
      let request = try #require(server.requests.first)
      #expect(request.path == WebSessionOpener.path)
      #expect(request.headers["x-web-ticket"] == ticket)
      #expect(await cookies(in: store).contains { $0.name == "session" && $0.value == "web" })
    }

    @Test(arguments: [401, 429, 500])
    func reportsARejectedTicket(status: Int) async throws {
      let (server, origin) = try await serve { _ in .init(status: status) }
      defer { server.stop() }
      let opener = try #require(WebSessionOpener(bffOrigin: origin, dataStore: .nonPersistent()))
      #expect(await opener.open(ticket: ticket) == false)
    }

    @Test func doesNotFollowARedirectWithTheTicket() async throws {
      let (server, origin) = try await serve { request in
        request.path == WebSessionOpener.path ? .init(status: 302, headers: ["Location": "/elsewhere"]) : .init(status: 200)
      }
      defer { server.stop() }
      let opener = try #require(WebSessionOpener(bffOrigin: origin, dataStore: .nonPersistent()))
      #expect(await opener.open(ticket: ticket) == false)
      try await Task.sleep(for: .milliseconds(200))
      #expect(server.requests.map(\.path) == [WebSessionOpener.path])
    }

    @Test func givesUpWhenTheServerIsGone() async throws {
      let (server, origin) = try await serve { _ in .init(status: 200) }
      server.stop()
      let opener = try #require(WebSessionOpener(bffOrigin: origin, dataStore: .nonPersistent(), timeout: .seconds(3)))
      #expect(await opener.open(ticket: ticket) == false)
    }

    @Test func opensTheSessionPathOnTheOriginOnly() throws {
      let origin = try #require(URL(string: "https://bff.example.com/some/path?x=1#y"))
      let opener = try #require(WebSessionOpener(bffOrigin: origin, dataStore: .nonPersistent()))
      #expect(opener.targetURL.absoluteString == "https://bff.example.com/auth/web-session")
    }
  }
}
