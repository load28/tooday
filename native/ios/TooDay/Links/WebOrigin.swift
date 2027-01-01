import Foundation
import WebKit

struct WebOrigin: Equatable, Sendable {
  let scheme: String
  let host: String
  let port: Int

  init?(configuration: String) {
    guard
      let components = URLComponents(string: configuration),
      components.percentEncodedUser == nil,
      components.percentEncodedPassword == nil,
      components.percentEncodedPath.isEmpty,
      components.percentEncodedQuery == nil,
      components.percentEncodedFragment == nil
    else { return nil }
    self.init(components)
  }

  init?(of url: URL) {
    guard let components = URLComponents(url: url, resolvingAgainstBaseURL: true) else { return nil }
    self.init(components)
  }

  @MainActor
  init?(_ securityOrigin: WKSecurityOrigin) {
    var components = URLComponents()
    components.scheme = securityOrigin.protocol
    components.host = securityOrigin.host
    components.port = securityOrigin.port == 0 ? nil : securityOrigin.port
    self.init(components)
  }

  private init?(_ components: URLComponents) {
    guard
      let scheme = components.scheme?.lowercased(),
      let host = components.encodedHost?.lowercased(), !host.isEmpty
    else { return nil }

    switch (scheme, host) {
    case ("https", _): port = components.port ?? 443
    #if DEBUG
      case ("http", "localhost"): port = components.port ?? 80
    #endif
    default: return nil
    }
    self.scheme = scheme
    self.host = host
  }

  var url: URL? {
    var components = URLComponents()
    components.scheme = scheme
    components.encodedHost = host
    components.port = port
    return components.url
  }
}
