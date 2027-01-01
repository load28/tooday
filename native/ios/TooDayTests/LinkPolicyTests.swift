import Foundation
import Testing

@testable import TooDay

struct LinkPolicyTests {
  private func decide(_ value: String, in frame: LinkFrame, webOrigin: String = "https://app.example.com") throws -> LinkDecision {
    let origin = try #require(WebOrigin(configuration: webOrigin))
    let url = try #require(URL(string: value))
    return LinkPolicy(webOrigin: origin).decide(url, in: frame)
  }

  @Test(
    arguments: [LinkFrame.main, .newWindow, .sub],
    ["https://app.example.com/", "https://APP.example.com:443/tasks/1?a=1#b"]
  )
  func opensTheWebOrigin(frame: LinkFrame, value: String) throws {
    #expect(try decide(value, in: frame) == .open)
  }

  @Test(arguments: [
    "https://example.com/",
    "https://api.example.com/",
    "https://app.example.com:8443/",
    "https://app.example.com.evil.com/",
    "https://evil-app.example.com/",
    "https://app.example.com@evil.com/",
    "https://evil.com/?u=https://app.example.com",
    "https://evil.com/#https://app.example.com",
  ])
  func opensOtherHttpsOutsideUnlessInSubframe(value: String) throws {
    #expect(try decide(value, in: .main) == .openExternally)
    #expect(try decide(value, in: .newWindow) == .openExternally)
    #expect(try decide(value, in: .sub) == .block)
  }

  @Test(
    arguments: [LinkFrame.main, .newWindow, .sub],
    [
      "http://app.example.com/",
      "http://evil.com/",
      "http://localhost:3000/",
      "javascript:alert(1)",
      "data:text/html,a",
      "about:blank",
      "blob:https://app.example.com/1",
      "file:///etc/hosts",
      "tooday://app.example.com/",
      "tel:0100000000",
    ]
  )
  func blocksTheRest(frame: LinkFrame, value: String) throws {
    #expect(try decide(value, in: frame) == .block)
  }

  @Test
  func comparesSchemeAndPortOnLocalhost() throws {
    let webOrigin = "http://localhost:3000"
    #expect(try decide("http://localhost:3000/tasks", in: .main, webOrigin: webOrigin) == .open)
    #expect(try decide("http://localhost:3001/", in: .main, webOrigin: webOrigin) == .block)
    #expect(try decide("https://localhost:3000/", in: .main, webOrigin: webOrigin) == .openExternally)
  }
}
