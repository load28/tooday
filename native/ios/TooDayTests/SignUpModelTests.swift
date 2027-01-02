import Foundation
import Testing

@testable import TooDay

@MainActor
struct SignUpModelTests {
  final class Calls: @unchecked Sendable {
    var received: [SignUpRequest] = []
    var failures: [Error] = []
  }

  let calls = Calls()

  func model(keys: [String] = ["k-1", "k-2", "k-3"]) -> SignUpModel {
    let calls = self.calls
    var supply = keys
    return SignUpModel(
      signUp: { request in
        calls.received.append(request)
        if !calls.failures.isEmpty { throw calls.failures.removeFirst() }
      },
      newKey: { supply.removeFirst() })
  }

  func fill(_ model: SignUpModel, name: String = " 하나 ", email: String = " one@example.com ", password: String = "password-1") {
    model.name = name
    model.email = email
    model.password = password
  }

  @Test func signsUpWithTrimmedFieldsAndClearsThePassword() async {
    let model = model()
    fill(model)
    #expect(await model.submit())
    #expect(calls.received == [SignUpRequest(name: "하나", email: "one@example.com", password: "password-1", key: "k-1")])
    #expect(model.password == "")
    #expect(model.message == nil)
  }

  @Test(arguments: [
    ("   ", "one@example.com", "password-1", SignUpModel.Message.nameRequired),
    (String(repeating: "가", count: 51), "one@example.com", "password-1", .nameTooLong),
    ("하나", "not-an-email", "password-1", .emailInvalid),
    ("하나", "one@example", "password-1", .emailInvalid),
    ("하나", String(repeating: "a", count: 243) + "@example.com", "password-1", .emailTooLong),
    ("하나", "one@example.com", "short", .passwordTooShort),
    ("하나", "one@example.com", String(repeating: "p", count: 129), .passwordTooLong),
    ("하나", "one@example.com", String(repeating: "😀", count: 65), .passwordTooLong),
  ])
  func stopsInputTheServerWouldRefuse(name: String, email: String, password: String, expected: SignUpModel.Message) async {
    let model = model()
    fill(model, name: name, email: email, password: password)
    #expect(await model.submit() == false)
    #expect(model.message == expected)
    #expect(calls.received.isEmpty)
  }

  @Test func sendsTheSameKeyAgainWhenTheAnswerIsLost() async {
    let model = model()
    fill(model)
    calls.failures = [AccountAPIError.unavailable]
    #expect(await model.submit() == false)
    #expect(await model.submit())
    #expect(calls.received.map(\.key) == ["k-1", "k-1"])
  }

  @Test func usesANewKeyWhenTheContentChanges() async {
    let model = model()
    fill(model)
    calls.failures = [AccountAPIError.unavailable]
    #expect(await model.submit() == false)
    model.name = "둘"
    #expect(await model.submit())
    #expect(calls.received.map(\.key) == ["k-1", "k-2"])
  }

  @Test func usesANewKeyAfterTheEmailIsTaken() async {
    let model = model()
    fill(model)
    calls.failures = [AccountAPIError.rejected(status: 409, code: "EMAIL_TAKEN")]
    #expect(await model.submit() == false)
    #expect(model.message == .emailTaken)
    #expect(await model.submit())
    #expect(calls.received.map(\.key) == ["k-1", "k-2"])
  }

  @Test(arguments: [
    (AccountAPIError.rejected(status: 409, code: "EMAIL_TAKEN"), SignUpModel.Message.emailTaken),
    (AccountAPIError.rejected(status: 409, code: "CONFLICT"), .emailTaken),
    (AccountAPIError.rejected(status: 400, code: "PASSWORD_TOO_COMMON"), .passwordTooCommon),
    (AccountAPIError.rejected(status: 429, code: "TOO_MANY_REQUESTS"), .rateLimited),
    (AccountAPIError.rejected(status: 503, code: "SERVER_BUSY"), .serverBusy),
    (AccountAPIError.rejected(status: 400, code: "BAD_REQUEST"), .unexpected),
    (AccountAPIError.unavailable, .unexpected),
  ])
  func showsTheWebMessageForAFailure(error: AccountAPIError, expected: SignUpModel.Message) async {
    let model = model()
    fill(model)
    calls.failures = [error]
    #expect(await model.submit() == false)
    #expect(model.message == expected)
    #expect(model.password == "password-1")
  }

  @Test func everyMessageHasItsOwnText() {
    let all: [SignUpModel.Message] = [
      .nameRequired, .nameTooLong, .emailInvalid, .emailTooLong, .passwordTooShort, .passwordTooLong, .emailTaken,
      .passwordTooCommon, .rateLimited, .serverBusy, .unexpected,
    ]
    #expect(Set(all.map(\.text)).count == all.count)
  }
}
