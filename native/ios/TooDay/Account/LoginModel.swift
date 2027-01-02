import Foundation
import Combine

@MainActor
final class LoginModel: ObservableObject {
  enum Message: Equatable {
    case emailRequired
    case passwordRequired
    case invalidCredentials
    case rateLimited
    case unavailable

    var text: String {
      switch self {
      case .emailRequired: "이메일을 입력해 주세요."
      case .passwordRequired: "비밀번호를 입력해 주세요."
      case .invalidCredentials: "이메일 또는 비밀번호가 올바르지 않습니다."
      case .rateLimited: "시도가 너무 많아요. 잠시 후 다시 시도해 주세요."
      case .unavailable: "연결하지 못했어요. 잠시 후 다시 시도해 주세요."
      }
    }
  }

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
    guard !email.isEmpty else {
      message = .emailRequired
      return false
    }
    guard !password.isEmpty else {
      message = .passwordRequired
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

  static func message(for error: Error) -> Message {
    switch error {
    case AccountAPIError.rejected(status: 429, _), AccountAPIError.rejected(_, code: "RATE_LIMITED"): .rateLimited
    case AccountAPIError.rejected(status: 401, _), AccountAPIError.rejected(status: 400, _): .invalidCredentials
    default: .unavailable
    }
  }
}
