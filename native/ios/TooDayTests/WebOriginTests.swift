import Foundation
import Testing

@testable import TooDay

struct WebOriginTests {
  @Test(arguments: [
    ("https://app.example.com", "https", "app.example.com", 443),
    ("HTTPS://App.Example.COM", "https", "app.example.com", 443),
    ("https://app.example.com:443", "https", "app.example.com", 443),
    ("https://app.example.com:8443", "https", "app.example.com", 8443),
    ("http://localhost:3000", "http", "localhost", 3000),
    ("http://localhost", "http", "localhost", 80),
  ])
  func readsConfiguration(value: String, scheme: String, host: String, port: Int) throws {
    let origin = try #require(WebOrigin(configuration: value))
    #expect(origin.scheme == scheme)
    #expect(origin.host == host)
    #expect(origin.port == port)
  }

  @Test(arguments: [
    "",
    "app.example.com",
    "https://",
    "http:",
    "http://app.example.com",
    "http://localhost.example.com",
    "http://127.0.0.1:3000",
    "ftp://app.example.com",
    "https://app.example.com/",
    "https://app.example.com/tasks",
    "https://app.example.com?a=1",
    "https://app.example.com#a",
    "https://user@app.example.com",
    "https://user:word@app.example.com",
  ])
  func rejectsConfiguration(value: String) {
    #expect(WebOrigin(configuration: value) == nil)
  }

  @Test(arguments: [
    "https://app.example.com",
    "https://APP.example.com/tasks?a=1#b",
    "https://app.example.com:443/",
  ])
  func sameOrigin(value: String) throws {
    let url = try #require(URL(string: value))
    #expect(WebOrigin(of: url) == WebOrigin(configuration: "https://app.example.com"))
  }

  @Test(arguments: [
    "https://app.example.com:8443/",
    "https://api.example.com/",
    "https://example.com/",
    "https://app.example.com./",
  ])
  func otherOrigin(value: String) throws {
    let url = try #require(URL(string: value))
    #expect(WebOrigin(of: url) != WebOrigin(configuration: "https://app.example.com"))
  }

  @Test
  func schemeIsPartOfTheOrigin() {
    #expect(WebOrigin(configuration: "http://localhost:3000") != WebOrigin(configuration: "https://localhost:3000"))
  }

  @Test(arguments: ["https://app.example.com", "http://localhost:3000"])
  func urlHasTheSameOrigin(value: String) throws {
    let origin = try #require(WebOrigin(configuration: value))
    let url = try #require(origin.url)
    #expect(WebOrigin(of: url) == origin)
  }
}
