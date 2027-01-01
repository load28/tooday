import WebKit

final class WebNavigator: NSObject, WKNavigationDelegate {
  private let policy: LinkPolicy
  private let openExternally: (URL) -> Void

  init(policy: LinkPolicy, openExternally: @escaping (URL) -> Void) {
    self.policy = policy
    self.openExternally = openExternally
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
