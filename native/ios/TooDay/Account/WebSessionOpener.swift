import WebKit

@MainActor
final class WebSessionOpener: NSObject, WKNavigationDelegate {
  nonisolated static let path = "/auth/web-session"
  nonisolated static let ticketHeader = "X-Web-Ticket"

  private let target: URL
  var targetURL: URL { target }
  let dataStore: WKWebsiteDataStore
  var timeout: Duration
  private var webView: WKWebView?
  private var waiting: CheckedContinuation<Bool, Never>?
  private var accepted = false
  private var attempt = 0
  private var requested = false

  init?(bffOrigin: URL, dataStore: WKWebsiteDataStore = .default(), timeout: Duration = .seconds(10)) {
    guard var parts = URLComponents(url: bffOrigin.appending(path: "auth/web-session"), resolvingAgainstBaseURL: false)
    else { return nil }
    parts.query = nil
    parts.fragment = nil
    guard let target = parts.url else { return nil }
    self.target = target
    self.dataStore = dataStore
    self.timeout = timeout
  }

  func open(ticket: String) async -> Bool {
    guard waiting == nil else { return false }
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = dataStore
    let webView = WKWebView(frame: .zero, configuration: configuration)
    webView.navigationDelegate = self
    self.webView = webView
    accepted = false
    requested = false
    var request = URLRequest(url: target, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData)
    request.setValue(ticket, forHTTPHeaderField: Self.ticketHeader)
    attempt += 1
    let current = attempt
    let timeout = self.timeout
    let deadline = Task { [weak self] in
      do {
        try await Task.sleep(for: timeout)
      } catch {
        return
      }
      guard let self, self.attempt == current else { return }
      self.finish()
    }
    let opened = await withCheckedContinuation { continuation in
      waiting = continuation
      webView.load(request)
    }
    deadline.cancel()
    return opened
  }

  private func finish() {
    guard let waiting else { return }
    self.waiting = nil
    webView?.stopLoading()
    webView?.navigationDelegate = nil
    webView = nil
    waiting.resume(returning: accepted)
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    guard !requested, navigationAction.request.url == target else {
      decisionHandler(.cancel)
      finish()
      return
    }
    requested = true
    decisionHandler(.allow)
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationResponse: WKNavigationResponse,
    decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
  ) {
    let response = navigationResponse.response as? HTTPURLResponse
    accepted = navigationResponse.isForMainFrame && response?.url == target && response?.statusCode == 200
    decisionHandler(accepted ? .allow : .cancel)
    if !accepted { finish() }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    finish()
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    finish()
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    finish()
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    finish()
  }
}
