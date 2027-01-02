import Combine
import Foundation

enum AccountFormMessage: Equatable {
  case currentRequired
  case passwordRequired
  case passwordTooLong
  case newTooShort
  case newTooLong
  case invalidPassword
  case passwordUnchanged
  case passwordTooCommon
  case rateLimited
  case serverBusy
  case unexpected

  var text: String {
    switch self {
    case .currentRequired: "현재 비밀번호를 입력해 주세요."
    case .passwordRequired: "비밀번호를 입력해 주세요."
    case .passwordTooLong: LoginModel.Message.passwordTooLong.text
    case .newTooShort: "새 비밀번호는 \(SignUpModel.minPasswordLength)자 이상 입력해 주세요."
    case .newTooLong: "새 비밀번호는 \(SignUpModel.maxPasswordLength)자 이하로 입력해 주세요."
    case .invalidPassword: "비밀번호가 올바르지 않아요."
    case .passwordUnchanged: "새 비밀번호가 현재 비밀번호와 같아요."
    case .passwordTooCommon: SignUpModel.Message.passwordTooCommon.text
    case .rateLimited: LoginModel.Message.rateLimited.text
    case .serverBusy: LoginModel.Message.serverBusy.text
    case .unexpected: "문제가 발생했어요. 잠시 후 다시 시도해 주세요."
    }
  }

  static func of(_ error: Error) -> Self {
    switch error {
    case AccountAPIError.rejected(_, code: "INVALID_PASSWORD"): .invalidPassword
    case AccountAPIError.rejected(_, code: "RATE_LIMITED"): .rateLimited
    case AccountAPIError.rejected(_, code: "PASSWORD_UNCHANGED"): .passwordUnchanged
    case AccountAPIError.rejected(_, code: "PASSWORD_TOO_COMMON"): .passwordTooCommon
    case AccountAPIError.rejected(_, code: "SERVER_BUSY"): .serverBusy
    case AccountAPIError.rejected(status: 403, _): .invalidPassword
    case AccountAPIError.rejected(status: 429, _): .rateLimited
    case AccountAPIError.rejected(status: 422, _): .passwordUnchanged
    case AccountAPIError.rejected(status: 503, _): .serverBusy
    default: .unexpected
    }
  }
}

enum AccountFormResult: Equatable {
  case done
  case stay
  case signedOut
}

@MainActor
final class ChangePasswordModel: ObservableObject {
  @Published var current = ""
  @Published var new = ""
  @Published private(set) var message: AccountFormMessage?
  @Published private(set) var isSubmitting = false

  private let change: (String, String) async throws -> Void

  init(change: @escaping (String, String) async throws -> Void) {
    self.change = change
  }

  func submit() async -> AccountFormResult {
    guard !isSubmitting else { return .stay }
    if let problem = Self.problem(current: current, new: new) {
      message = problem
      return .stay
    }
    isSubmitting = true
    defer { isSubmitting = false }
    do {
      try await change(current, new)
      message = nil
      current = ""
      new = ""
      return .done
    } catch AccountActionError.signedOut {
      return .signedOut
    } catch {
      message = AccountFormMessage.of(error)
      return .stay
    }
  }

  static func problem(current: String, new: String) -> AccountFormMessage? {
    if current.isEmpty { return .currentRequired }
    if current.utf16.count > LoginModel.maxPasswordLength { return .passwordTooLong }
    if new.utf16.count < SignUpModel.minPasswordLength { return .newTooShort }
    if new.utf16.count > SignUpModel.maxPasswordLength { return .newTooLong }
    return nil
  }
}

@MainActor
final class DeleteAccountModel: ObservableObject {
  enum Step: Equatable {
    case warning
    case confirm
  }

  @Published private(set) var step: Step = .warning
  @Published var password = ""
  @Published private(set) var message: AccountFormMessage?
  @Published private(set) var isSubmitting = false

  private let delete: (String) async throws -> Void

  init(delete: @escaping (String) async throws -> Void) {
    self.delete = delete
  }

  func proceed() {
    step = .confirm
  }

  func submit() async -> AccountFormResult {
    guard step == .confirm, !isSubmitting else { return .stay }
    if password.isEmpty {
      message = .passwordRequired
      return .stay
    }
    if password.utf16.count > LoginModel.maxPasswordLength {
      message = .passwordTooLong
      return .stay
    }
    isSubmitting = true
    defer { isSubmitting = false }
    do {
      try await delete(password)
      message = nil
      password = ""
      return .done
    } catch AccountActionError.signedOut {
      return .signedOut
    } catch {
      message = AccountFormMessage.of(error)
      return .stay
    }
  }
}
