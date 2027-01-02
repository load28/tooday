import SwiftUI

struct AccountSheet: View {
  @ObservedObject var model: AppModel
  let screen: AppModel.AccountScreen

  var body: some View {
    NavigationStack {
      Group {
        switch screen {
        case .changePassword:
          if let form = model.changePassword {
            ChangePasswordView(model: form) { Task { await model.submitChangePassword() } }
          }
        case .deleteAccount:
          if let form = model.deleteAccount {
            DeleteAccountView(model: form) { Task { await model.submitDeleteAccount() } }
          }
        }
      }
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("취소") { model.cancelAccount() }
            .disabled(model.accountBusy)
        }
      }
    }
    .interactiveDismissDisabled()
  }
}

struct ChangePasswordView: View {
  @ObservedObject var model: ChangePasswordModel
  let onSubmit: () -> Void

  var body: some View {
    Form {
      Section {
        SecureField("현재 비밀번호", text: $model.current)
          .textContentType(.password)
        SecureField("새 비밀번호", text: $model.new)
          .textContentType(.newPassword)
      } header: {
        Text("비밀번호 변경")
      } footer: {
        VStack(alignment: .leading, spacing: 8) {
          Text("변경하면 이 기기를 뺀 모든 기기에서 로그아웃돼요.")
          if let message = model.message {
            Text(message.text).foregroundStyle(.red).accessibilityAddTraits(.updatesFrequently)
          }
        }
      }
      Button(action: onSubmit) {
        if model.isSubmitting { ProgressView() } else { Text("변경하기") }
      }
      .disabled(model.isSubmitting)
    }
  }
}

struct DeleteAccountView: View {
  @ObservedObject var model: DeleteAccountModel
  let onSubmit: () -> Void

  var body: some View {
    Form {
      switch model.step {
      case .warning:
        Section {
          Text("모든 태스크와 프로젝트가 함께 삭제되고 되돌릴 수 없어요.")
        } header: {
          Text("계정을 삭제할까요?")
        }
        Button("계속") { model.proceed() }
      case .confirm:
        Section {
          SecureField("비밀번호", text: $model.password)
            .textContentType(.password)
        } header: {
          Text("비밀번호를 한 번 더 입력해 주세요")
        } footer: {
          VStack(alignment: .leading, spacing: 8) {
            Text("확인되면 계정과 모든 데이터가 바로 삭제돼요.")
            if let message = model.message {
              Text(message.text).foregroundStyle(.red).accessibilityAddTraits(.updatesFrequently)
            }
          }
        }
        Button(role: .destructive, action: onSubmit) {
          if model.isSubmitting { ProgressView() } else { Text("영구 삭제") }
        }
        .disabled(model.isSubmitting)
      }
    }
  }
}
