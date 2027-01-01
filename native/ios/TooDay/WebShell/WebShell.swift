import WebKit

@MainActor
final class WebShell: NSObject, WKNavigationDelegate {
  let webView: WKWebView
  private let webOrigin: WebOrigin
  private let policy: LinkPolicy
  private let openExternally: (URL) -> Void

  init(webOrigin: WebOrigin, openExternally: @escaping (URL) -> Void, handlers: [BridgeHandler]) {
    let transport = WebViewTransport(webOrigin: webOrigin, dispatcher: Dispatcher(handlers: handlers))
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()
    configuration.userContentController.add(transport, contentWorld: .page, name: WebViewTransport.name)

    webView = WKWebView(frame: .zero, configuration: configuration)
    transport.webView = webView
    #if DEBUG
      webView.isInspectable = true
    #endif

    self.webOrigin = webOrigin
    policy = LinkPolicy(webOrigin: webOrigin)
    self.openExternally = openExternally
    super.init()
    webView.navigationDelegate = self
  }

  func start() {
    guard let url = webOrigin.url else { return }
    webView.load(URLRequest(url: url))
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
    let frame = LinkFrame(navigationAction.targetFrame)

    switch policy.decide(url, in: frame) {
    case .open where frame == .newWindow:
      decisionHandler(.cancel)
      webView.load(navigationAction.request)
    case .open:
      decisionHandler(.allow)
    case .openExternally:
      decisionHandler(.cancel)
      openExternally(url)
    case .block:
      decisionHandler(.cancel)
    }
  }
}

extension LinkFrame {
  @MainActor
  fileprivate init(_ target: WKFrameInfo?) {
    guard let target else {
      self = .newWindow
      return
    }
    self = target.isMainFrame ? .main : .sub
  }
}
