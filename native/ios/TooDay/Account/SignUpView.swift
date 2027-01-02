import SwiftUI

struct SignUpView: View {
  @ObservedObject var model: SignUpModel
  let onSignedUp: () -> Void
  let onSignIn: () -> Void

  var body: some View {
    Form {
      Section {
        TextField("이름", text: $model.name)
          .textContentType(.name)
        TextField("이메일", text: $model.email)
          .textContentType(.username)
          .keyboardType(.emailAddress)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
        SecureField("비밀번호(\(SignUpModel.minPasswordLength)자 이상)", text: $model.password)
          .textContentType(.newPassword)
      } header: {
        Text("회원가입")
      } footer: {
        if let message = model.message {
          Text(message.text).foregroundStyle(.red).accessibilityAddTraits(.updatesFrequently)
        }
      }
      Button {
        Task { if await model.submit() { onSignedUp() } }
      } label: {
        if model.isSubmitting { ProgressView() } else { Text("가입하기") }
      }
      .disabled(model.isSubmitting)
      Button("이미 계정이 있나요? 로그인", action: onSignIn)
    }
  }
}
