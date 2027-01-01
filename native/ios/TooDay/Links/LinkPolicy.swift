import Foundation

enum LinkFrame: Sendable {
  case main
  case newWindow
  case sub
}

enum LinkDecision: Sendable {
  case open
  case openExternally
  case block
}

struct LinkPolicy: Sendable {
  let webOrigin: WebOrigin

  func decide(_ url: URL, in frame: LinkFrame) -> LinkDecision {
    guard let origin = WebOrigin(of: url) else { return .block }
    if origin == webOrigin { return .open }

    switch frame {
    case .main, .newWindow: return origin.scheme == "https" ? .openExternally : .block
    case .sub: return .block
    }
  }
}
