import SwiftUI
import WebKit

struct WebShellView: UIViewRepresentable {
  let webOrigin: WebOrigin
  let openExternally: (URL) -> Void

  func makeCoordinator() -> WebShell {
    WebShell(webOrigin: webOrigin, openExternally: openExternally, handlers: [])
  }

  func makeUIView(context: Context) -> WKWebView {
    context.coordinator.start()
    return context.coordinator.webView
  }

  func updateUIView(_ webView: WKWebView, context: Context) {}
}
