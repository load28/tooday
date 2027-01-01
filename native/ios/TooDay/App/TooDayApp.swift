import SwiftUI

@main
struct TooDayApp: App {
  private let webOrigin = configuredWebOrigin()

  var body: some Scene {
    WindowGroup {
      WebShellView(webOrigin: webOrigin) { UIApplication.shared.open($0) }
    }
  }
}

private func configuredWebOrigin() -> WebOrigin {
  let value = Bundle.main.object(forInfoDictionaryKey: "WebOrigin") as? String ?? ""
  guard let origin = WebOrigin(configuration: value) else {
    fatalError("WEB_ORIGIN must be an https origin, or http://localhost in Debug: \(value)")
  }
  return origin
}
