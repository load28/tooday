import SwiftUI

@main
struct TooDayApp: App {
  private let webOrigin = configuredOrigin(key: "WebOrigin")
  @StateObject private var model = AppModel(account: .live(bffOrigin: configuredURL(key: "BffOrigin")))

  var body: some Scene {
    WindowGroup {
      RootView(model: model, webOrigin: webOrigin) { UIApplication.shared.open($0) }
        .task { await model.start(protectedDataAvailable: UIApplication.shared.isProtectedDataAvailable) }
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

func configuredURL(key: String, in bundle: Bundle = .main) -> URL {
  guard let url = configuredOrigin(key: key, in: bundle).url else { fatalError("\(key) has no URL") }
  return url
}
