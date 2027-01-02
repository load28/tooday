import Combine
import Foundation

@MainActor
final class SignUpModel: ObservableObject {
  enum Message: Equatable {
    case nameRequired
    case nameTooLong
    case emailInvalid
    case emailTooLong
    case passwordTooShort
    case passwordTooLong
    case emailTaken
    case passwordTooCommon
    case rateLimited
    case serverBusy
    case unexpected

    var text: String {
      switch self {
      case .nameRequired: "이름을 입력해 주세요."
      case .nameTooLong: "이름은 \(SignUpModel.maxNameLength)자 이하로 입력해 주세요."
      case .emailInvalid: "올바른 이메일을 입력해 주세요."
      case .emailTooLong: "이메일은 \(LoginModel.maxEmailLength)자 이하로 입력해 주세요."
      case .passwordTooShort: "비밀번호는 \(SignUpModel.minPasswordLength)자 이상 입력해 주세요."
      case .passwordTooLong: "비밀번호는 \(SignUpModel.maxPasswordLength)자 이하로 입력해 주세요."
      case .emailTaken: "이미 가입된 이메일입니다."
      case .passwordTooCommon: "너무 흔하거나 추측하기 쉬운 비밀번호입니다. 다른 비밀번호를 사용해 주세요."
      case .rateLimited: LoginModel.Message.rateLimited.text
      case .serverBusy: LoginModel.Message.serverBusy.text
      case .unexpected: LoginModel.Message.unexpected.text
      }
    }
  }

  nonisolated static let maxNameLength = 50
  nonisolated static let minPasswordLength = 8
  nonisolated static let maxPasswordLength = 128
  nonisolated static let emailPattern = #"^[A-Za-z0-9_+-]+(?:\.[A-Za-z0-9_+-]+)*@[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*\.[A-Za-z]{2,}$"#

  @Published var name = ""
  @Published var email = ""
  @Published var password = ""
  @Published private(set) var message: Message?
  @Published private(set) var isSubmitting = false

  private let signUp: (SignUpRequest) async throws -> Void
  private let newKey: () -> String
  private var keys: [[String]: String] = [:]

  init(signUp: @escaping (SignUpRequest) async throws -> Void, newKey: @escaping () -> String = { UUID().uuidString.lowercased() }) {
    self.signUp = signUp
    self.newKey = newKey
  }

  func submit() async -> Bool {
    guard !isSubmitting else { return false }
    let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    let email = email.trimmingCharacters(in: .whitespacesAndNewlines)
    if let problem = Self.problem(name: name, email: email, password: password) {
      message = problem
      return false
    }
    let content = [name, email, password]
    let key = keys[content] ?? newKey()
    keys[content] = key
    isSubmitting = true
    defer { isSubmitting = false }
    do {
      try await signUp(SignUpRequest(name: name, email: email, password: password, key: key))
      keys[content] = nil
      message = nil
      password = ""
      return true
    } catch {
      if case AccountAPIError.rejected(_, code: "EMAIL_TAKEN") = error { keys[content] = nil }
      message = Self.message(for: error)
      return false
    }
  }

  static func problem(name: String, email: String, password: String) -> Message? {
    if name.isEmpty { return .nameRequired }
    if name.utf16.count > maxNameLength { return .nameTooLong }
    if email.utf16.count > LoginModel.maxEmailLength { return .emailTooLong }
    if email.range(of: emailPattern, options: .regularExpression) == nil { return .emailInvalid }
    if password.utf16.count < minPasswordLength { return .passwordTooShort }
    if password.utf16.count > maxPasswordLength { return .passwordTooLong }
    return nil
  }

  static func message(for error: Error) -> Message {
    switch error {
    case AccountAPIError.rejected(_, code: "EMAIL_TAKEN"), AccountAPIError.rejected(status: 409, _): .emailTaken
    case AccountAPIError.rejected(_, code: "PASSWORD_TOO_COMMON"): .passwordTooCommon
    case AccountAPIError.rejected(status: 429, _), AccountAPIError.rejected(_, code: "RATE_LIMITED"): .rateLimited
    case AccountAPIError.rejected(status: 503, _), AccountAPIError.rejected(_, code: "SERVER_BUSY"): .serverBusy
    default: .unexpected
    }
  }
}
