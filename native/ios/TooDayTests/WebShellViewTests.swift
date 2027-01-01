import SwiftUI
import Testing
import WebKit

@testable import TooDay

@MainActor
struct WebShellViewTests {
  private static let page = "https://localhost:59999/"

  @Test
  func opensAnotherOriginOutside() async throws {
    let shell = try await Shell(page: Self.page)
    try await shell.run("location.href = 'https://other.example/path?a=1'")
    try await shell.waitForDecision()

    #expect(shell.decisions == [Decision(url: "https://other.example/path?a=1", policy: .cancel)])
    #expect(shell.openedOutside == ["https://other.example/path?a=1"])
    #expect(shell.url == Self.page)
  }

  @Test
  func opensAnotherOriginOutsideFromANewWindow() async throws {
    let shell = try await Shell(page: Self.page)
    try await shell.clickNewWindowLink(to: "https://other.example/")
    try await shell.waitForDecision()

    #expect(shell.decisions == [Decision(url: "https://other.example/", policy: .cancel)])
    #expect(shell.openedOutside == ["https://other.example/"])
    #expect(shell.url == Self.page)
  }

  @Test
  func opensTheWebOriginFromANewWindowInTheSameWebView() async throws {
    let shell = try await Shell(page: Self.page)
    try await shell.clickNewWindowLink(to: "/#new")
    try await shell.waitForURL(Self.page + "#new")

    #expect(shell.decisions.first == Decision(url: Self.page + "#new", policy: .cancel))
    #expect(shell.openedOutside.isEmpty)
  }

  @Test
  func blocksAnotherOriginInASubframe() async throws {
    let shell = try await Shell(page: Self.page)
    try await shell.run("document.body.innerHTML = '<iframe src=\"https://other.example/\"></iframe>'")
    try await shell.waitForDecision()

    #expect(shell.decisions == [Decision(url: "https://other.example/", policy: .cancel)])
    #expect(shell.openedOutside.isEmpty)
  }

  @Test
  func staysInsideTheSafeArea() async throws {
    let shell = try await Shell(page: Self.page)
    #expect(shell.window.safeAreaInsets.top > 0)
    #expect(shell.window.safeAreaInsets.bottom > 0)
    #expect(shell.webView.convert(shell.webView.bounds, to: shell.window) == shell.window.safeAreaLayoutGuide.layoutFrame)
  }
}

private struct Decision: Equatable {
  let url: String?
  let policy: WKNavigationActionPolicy
}

private final class DecisionRecorder: NSObject, WKNavigationDelegate {
  private let navigator: any WKNavigationDelegate
  private(set) var decisions: [Decision] = []

  init(_ navigator: any WKNavigationDelegate) {
    self.navigator = navigator
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    navigator.webView?(webView, decidePolicyFor: action) { policy in
      self.decisions.append(Decision(url: action.request.url?.absoluteString, policy: policy))
      decisionHandler(policy)
    }
  }
}

@MainActor
private final class Shell {
  let window: UIWindow
  let webView: WKWebView
  private let recorder: DecisionRecorder
  private let outside: Outside

  private final class Outside {
    var urls: [String] = []
  }

  var decisions: [Decision] { recorder.decisions }
  var openedOutside: [String] { outside.urls }
  var url: String? { webView.url?.absoluteString }

  init(page: String) async throws {
    let outside = Outside()
    let url = try #require(URL(string: page))
    let origin = try #require(WebOrigin(of: url))
    let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
    let window = UIWindow(windowScene: scene)
    window.rootViewController = UIHostingController(
      rootView: WebShellView(webOrigin: origin) { outside.urls.append($0.absoluteString) }
    )
    window.isHidden = false
    window.layoutIfNeeded()

    self.outside = outside
    self.window = window
    webView = try #require(window.firstDescendant(of: WKWebView.self))
    recorder = DecisionRecorder(try #require(webView.navigationDelegate))

    webView.loadHTMLString("<title>ready</title><body></body>", baseURL: url)
    try await wait { self.webView.title == "ready" && !self.webView.isLoading }
    webView.navigationDelegate = recorder
  }

  func run(_ script: String) async throws {
    _ = try await webView.evaluateJavaScript(script + "; true")
  }

  func clickNewWindowLink(to href: String) async throws {
    try await run("document.body.innerHTML = '<a target=\"_blank\" href=\"\(href)\"></a>'; document.querySelector('a').click()")
  }

  func waitForURL(_ value: String) async throws {
    try await wait { self.url == value }
  }

  func waitForDecision() async throws {
    try await wait { !self.decisions.isEmpty }
  }

  private func wait(until condition: () -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(20)
    while !condition() {
      try #require(ContinuousClock.now < deadline, "url: \(url ?? "nil")")
      try await Task.sleep(for: .milliseconds(20))
    }
  }
}

extension UIView {
  fileprivate func firstDescendant<T: UIView>(of type: T.Type) -> T? {
    for subview in subviews {
      if let match = subview as? T ?? subview.firstDescendant(of: type) { return match }
    }
    return nil
  }
}
