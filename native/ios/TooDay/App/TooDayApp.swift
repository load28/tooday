import SwiftUI

@main
struct TooDayApp: App {
  private let webOrigin = configuredOrigin(key: "WebOrigin")

  var body: some Scene {
    WindowGroup {
      WebShellView(webOrigin: webOrigin) { UIApplication.shared.open($0) }
    }
  }
}

func configuredOrigin(key: String, in bundle: Bundle = .main) -> WebOrigin {
  let value = bundle.object(forInfoDictionaryKey: key) as? String ?? ""
  guard let origin = WebOrigin(configuration: value) else {
    fatalError("\(key) must be an https origin, or http://localhost in Debug: \(value)")
  }
  return origin
}
