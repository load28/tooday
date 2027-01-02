import SwiftUI
import Testing
import WebKit

@testable import TooDay

extension WebKitTests {
  @MainActor
  struct RootViewSafeAreaTests {
    @Test func keepsTheWebViewInsideTheSafeArea() async throws {
      let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
      let model = AppModel(account: .signedInStub)
      await model.start(protectedDataAvailable: true)
      let origin = try #require(WebOrigin(configuration: "https://app.example.com"))
      let window = UIWindow(windowScene: scene)
      window.rootViewController = UIHostingController(rootView: RootView(model: model, webOrigin: origin) { _ in })
      window.makeKeyAndVisible()
      defer { window.isHidden = true }
      try await waitUntil { window.firstDescendant(of: WKWebView.self) != nil }
      let webView = try #require(window.firstDescendant(of: WKWebView.self))
      window.layoutIfNeeded()

      #expect(window.safeAreaInsets.top > 0)
      #expect(window.safeAreaInsets.bottom > 0)
      #expect(webView.convert(webView.bounds, to: window) == window.safeAreaLayoutGuide.layoutFrame)
    }
  }
}

extension AppModel.Account {
  static var signedInStub: Self {
    Self(
      forgetIfFreshInstall: {},
      isSignedIn: { true },
      signIn: { _, _ in },
      signUp: { _ in },
      webTicket: { .unavailable },
      openWebSession: { _ in false },
      signOut: {},
      renewIfExpiring: { nil },
      isTooOld: { false },
      changePassword: { _, _ in },
      deleteAccount: { _ in },
      clearWebData: {}
    )
  }
}
