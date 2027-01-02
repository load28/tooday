import WebKit

@MainActor
final class WebShell: NSObject, WKNavigationDelegate {
  let webView: WKWebView
  private let webOrigin: WebOrigin
  private let policy: LinkPolicy
  private let openExternally: (URL) -> Void
  private let onCrash: () -> Bool
  private let onLoadFailure: () -> Void

  init(
    webOrigin: WebOrigin,
    openExternally: @escaping (URL) -> Void,
    handlers: [BridgeHandler],
    onCrash: @escaping () -> Bool = { true },
    onLoadFailure: @escaping () -> Void = {}
  ) {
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
    self.onCrash = onCrash
    self.onLoadFailure = onLoadFailure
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

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    guard onCrash() else { return }
    if webView.url == nil { start() } else { webView.reload() }
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if !Self.isInterruption(error) { onLoadFailure() }
  }

  private static func isInterruption(_ error: Error) -> Bool {
    let error = error as NSError
    return (error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled)
      || (error.domain == webKitErrorDomain && error.code == frameLoadInterruptedByPolicyChange)
  }

  private static let webKitErrorDomain = "WebKitErrorDomain"
  private static let frameLoadInterruptedByPolicyChange = 102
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
