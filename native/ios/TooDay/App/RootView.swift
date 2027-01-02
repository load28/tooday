import SwiftUI

struct RootView: View {
  @ObservedObject var model: AppModel
  let webOrigin: WebOrigin
  let openExternally: (URL) -> Void

  var body: some View {
    switch model.screen {
    case .starting, .openingWeb:
      ProgressView()
    case .signIn:
      LoginView(model: model.login, onSignedIn: { Task { await model.signedIn() } }, onSignUp: { model.showSignUp() })
    case .signUp:
      SignUpView(model: model.registration, onSignedUp: { Task { await model.signedIn() } }, onSignIn: { model.showSignIn() })
    case .web:
      WebShellView(
        webOrigin: webOrigin,
        openExternally: openExternally,
        handlers: model.bridgeHandlers,
        onCrash: { model.webCrashed() },
        onLoadFailure: { model.webFailedToLoad() }
      )
        .sheet(item: Binding(get: { model.accountScreen }, set: { if $0 == nil { model.cancelAccount() } })) { screen in
          AccountSheet(model: model, screen: screen)
        }
    case .updateRequired:
      VStack(spacing: 16) {
        Text("새 버전이 필요해요.")
        Text("App Store에서 TooDay를 업데이트해 주세요.")
      }
      .multilineTextAlignment(.center)
      .padding()
    case .failed:
      VStack(spacing: 16) {
        Text("연결하지 못했어요.")
        Button("다시 시도") { Task { await model.retry() } }
      }
    }
  }
}
