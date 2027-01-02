import SwiftUI
import WebKit

struct WebShellView: UIViewRepresentable {
  let webOrigin: WebOrigin
  let openExternally: (URL) -> Void
  var handlers: [BridgeHandler] = []

  func makeCoordinator() -> WebShell {
    WebShell(webOrigin: webOrigin, openExternally: openExternally, handlers: handlers)
  }

  func makeUIView(context: Context) -> WKWebView {
    context.coordinator.start()
    return context.coordinator.webView
  }

  func updateUIView(_ webView: WKWebView, context: Context) {}
}
