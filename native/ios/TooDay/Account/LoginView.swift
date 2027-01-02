import SwiftUI

struct LoginView: View {
  @ObservedObject var model: LoginModel
  let onSignedIn: () -> Void
  let onSignUp: () -> Void

  var body: some View {
    Form {
      Section {
        TextField("이메일", text: $model.email)
          .textContentType(.username)
          .keyboardType(.emailAddress)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
        SecureField("비밀번호", text: $model.password)
          .textContentType(.password)
      } header: {
        Text("로그인")
      } footer: {
        if let message = model.message {
          Text(message.text).foregroundStyle(.red)
        }
      }
      Button {
        Task { if await model.submit() { onSignedIn() } }
      } label: {
        if model.isSubmitting { ProgressView() } else { Text("로그인") }
      }
      .disabled(model.isSubmitting)
      Button("아직 계정이 없나요? 가입하기", action: onSignUp)
    }
  }
}
