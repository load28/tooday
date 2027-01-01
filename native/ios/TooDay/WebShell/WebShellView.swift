import SwiftUI
import WebKit

struct WebShellView: UIViewRepresentable {
  let webOrigin: WebOrigin
  let openExternally: (URL) -> Void

  func makeCoordinator() -> WebNavigator {
    WebNavigator(policy: LinkPolicy(webOrigin: webOrigin), openExternally: openExternally)
  }

  func makeUIView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()

    let webView = WKWebView(frame: .zero, configuration: configuration)
    webView.navigationDelegate = context.coordinator
    #if DEBUG
      webView.isInspectable = true
    #endif
    if let url = webOrigin.url {
      webView.load(URLRequest(url: url))
    }
    return webView
  }

  func updateUIView(_ webView: WKWebView, context: Context) {}
}
