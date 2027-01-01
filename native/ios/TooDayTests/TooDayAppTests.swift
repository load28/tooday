import Testing
import UIKit
import WebKit

@MainActor
struct TooDayAppTests {
  @Test
  func keepsTheWebViewInsideTheSafeArea() async throws {
    let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
    try await waitUntil { scene.keyWindow?.firstDescendant(of: WKWebView.self) != nil }
    let window = try #require(scene.keyWindow)
    let webView = try #require(window.firstDescendant(of: WKWebView.self))

    #expect(window.safeAreaInsets.top > 0)
    #expect(window.safeAreaInsets.bottom > 0)
    #expect(webView.convert(webView.bounds, to: window) == window.safeAreaLayoutGuide.layoutFrame)
  }
}
