import WebKit

@MainActor
final class WebShell: NSObject, WKNavigationDelegate {
  let webView: WKWebView
  let chrome: WebChromeModel
  var tabBarHeight: Double? {
    get { heights.value }
    set { heights.value = newValue }
  }
  private let heights: TabBarHeightBox
  private let transport: WebViewTransport
  private let webOrigin: WebOrigin
  private let policy: LinkPolicy
  private let openExternally: (URL) -> Void

  init(webOrigin: WebOrigin, openExternally: @escaping (URL) -> Void, handlers: [BridgeHandler]) {
    let chrome = WebChromeModel()
    let heights = TabBarHeightBox()
    let dispatcher = Dispatcher(
      handlers: handlers,
      events: [
        "initialized": { _ in chrome.webInitialized() },
        "chrome.changed": { chrome.receive($0) },
      ],
      initializing: {
        chrome.documentStarted()
        return heights.value
      }
    )
    let transport = WebViewTransport(webOrigin: webOrigin, dispatcher: dispatcher)
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()
    configuration.userContentController.add(transport, contentWorld: .page, name: WebViewTransport.name)

    webView = WKWebView(frame: .zero, configuration: configuration)
    transport.webView = webView
    #if DEBUG
      webView.isInspectable = true
    #endif

    self.chrome = chrome
    self.heights = heights
    self.transport = transport
    self.webOrigin = webOrigin
    policy = LinkPolicy(webOrigin: webOrigin)
    self.openExternally = openExternally
    super.init()
    webView.navigationDelegate = self
  }

  func notify(_ method: String, params: some Encodable) async {
    guard chrome.ready else { return }
    await transport.notify(method, params: params)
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

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    chrome.documentStarted()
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

@MainActor
private final class TabBarHeightBox {
  var value: Double?
}
