import WebKit

@MainActor
final class WebViewTransport: NSObject, WKScriptMessageHandler {
  static let name = "tooday"

  weak var webView: WKWebView?
  private let webOrigin: WebOrigin
  private let dispatcher: Dispatcher

  init(webOrigin: WebOrigin, dispatcher: Dispatcher) {
    self.webOrigin = webOrigin
    self.dispatcher = dispatcher
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard
      message.frameInfo.isMainFrame,
      WebOrigin(message.frameInfo.securityOrigin) == webOrigin,
      let text = message.body as? String
    else { return }

    Task {
      guard let answer = await dispatcher.receive(text) else { return }
      await send(answer)
    }
  }

  func notify(_ method: String, params: some Encodable) async {
    guard
      let params = try? JSONValue(encoding: params),
      let data = try? JSONEncoder().encode(JSONValue.object(["jsonrpc": .string("2.0"), "method": .string(method), "params": params]))
    else { return }
    await send(String(decoding: data, as: UTF8.self))
  }

  private func send(_ text: String) async {
    guard let webView, let url = webView.url, WebOrigin(of: url) == webOrigin else { return }
    _ = try? await webView.callAsyncJavaScript(
      "window.dispatchEvent(new CustomEvent('tooday:native', { detail: message }))",
      arguments: ["message": text],
      in: nil,
      contentWorld: .page
    )
  }
}
