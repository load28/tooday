import Foundation
import Combine

@MainActor
final class LoginModel: ObservableObject {
  enum Message: Equatable {
    case emailRequired
    case emailTooLong
    case passwordRequired
    case passwordTooLong
    case invalidCredentials
    case rateLimited
    case serverBusy
    case unexpected

    var text: String {
      switch self {
      case .emailRequired: "이메일을 입력해 주세요."
      case .emailTooLong: "이메일은 \(LoginModel.maxEmailLength)자 이하로 입력해 주세요."
      case .passwordRequired: "비밀번호를 입력해 주세요."
      case .passwordTooLong: "비밀번호는 \(LoginModel.maxPasswordLength)자 이하로 입력해 주세요."
      case .invalidCredentials: "이메일 또는 비밀번호가 올바르지 않습니다."
      case .rateLimited: "시도가 너무 많아요. 잠시 후 다시 시도해 주세요."
      case .serverBusy: "지금 요청이 몰려 있어요. 잠시 후 다시 시도해 주세요."
      case .unexpected: "문제가 발생했습니다. 잠시 후 다시 시도해 주세요."
      }
    }
  }

  nonisolated static let maxEmailLength = 254
  nonisolated static let maxPasswordLength = 1024

  @Published var email = ""
  @Published var password = ""
  @Published private(set) var message: Message?
  @Published private(set) var isSubmitting = false

  private let signIn: (String, String) async throws -> Void

  init(signIn: @escaping (String, String) async throws -> Void) {
    self.signIn = signIn
  }

  func submit() async -> Bool {
    guard !isSubmitting else { return false }
    let email = email.trimmingCharacters(in: .whitespacesAndNewlines)
    if let problem = Self.problem(email: email, password: password) {
      message = problem
      return false
    }
    isSubmitting = true
    defer { isSubmitting = false }
    do {
      try await signIn(email, password)
      message = nil
      password = ""
      return true
    } catch {
      message = Self.message(for: error)
      return false
    }
  }

  static func problem(email: String, password: String) -> Message? {
    if email.isEmpty { return .emailRequired }
    if email.utf16.count > maxEmailLength { return .emailTooLong }
    if password.isEmpty { return .passwordRequired }
    if password.utf16.count > maxPasswordLength { return .passwordTooLong }
    return nil
  }

  static func message(for error: Error) -> Message {
    switch error {
    case AccountAPIError.rejected(_, code: "INVALID_CREDENTIALS"), AccountAPIError.rejected(status: 401, _): .invalidCredentials
    case AccountAPIError.rejected(status: 429, _), AccountAPIError.rejected(_, code: "RATE_LIMITED"): .rateLimited
    case AccountAPIError.rejected(status: 503, _), AccountAPIError.rejected(_, code: "SERVER_BUSY"): .serverBusy
    default: .unexpected
    }
  }
}
