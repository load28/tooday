import Foundation
import Testing

@testable import TooDay

@MainActor
struct LoginModelTests {
  final class Calls: @unchecked Sendable {
    var received: [(String, String)] = []
  }

  let calls = Calls()

  func model(failing error: Error? = nil) -> LoginModel {
    let calls = self.calls
    return LoginModel { email, password in
      calls.received.append((email, password))
      if let error { throw error }
    }
  }

  @Test func signsInWithTheTrimmedEmailAndClearsThePassword() async {
    let model = model()
    model.email = "  one@example.com \n"
    model.password = "secret"
    #expect(await model.submit())
    #expect(calls.received.map(\.0) == ["one@example.com"])
    #expect(calls.received.map(\.1) == ["secret"])
    #expect(model.password == "")
    #expect(model.message == nil)
    #expect(model.isSubmitting == false)
  }

  @Test func asksForTheEmailFirst() async {
    let model = model()
    model.email = "   "
    #expect(await model.submit() == false)
    #expect(model.message == .emailRequired)
    #expect(calls.received.isEmpty)
  }

  @Test(arguments: [
    (String(repeating: "a", count: 243) + "@example.com", "secret", LoginModel.Message.emailTooLong),
    ("one@example.com", String(repeating: "p", count: 1025), .passwordTooLong),
  ])
  func stopsInputTheServerWouldRefuse(email: String, password: String, expected: LoginModel.Message) async {
    let model = model()
    model.email = email
    model.password = password
    #expect(await model.submit() == false)
    #expect(model.message == expected)
    #expect(calls.received.isEmpty)
  }

  @Test(arguments: [
    (String(repeating: "😀", count: 122) + "@example.com", "secret", LoginModel.Message.emailTooLong),
    ("one@example.com", String(repeating: "😀", count: 513), .passwordTooLong),
  ])
  func countsLengthsInUtf16UnitsLikeTheWeb(email: String, password: String, expected: LoginModel.Message) async {
    let model = model()
    model.email = email
    model.password = password
    #expect(await model.submit() == false)
    #expect(model.message == expected)
  }

  @Test func acceptsInputAtTheLimits() async {
    let model = model()
    model.email = String(repeating: "a", count: 242) + "@example.com"
    model.password = String(repeating: "p", count: 1024)
    #expect(await model.submit())
  }

  @Test func clearsAnEarlierMessageAfterSigningIn() async {
    let model = model()
    model.email = "one@example.com"
    #expect(await model.submit() == false)
    model.password = "secret"
    #expect(await model.submit())
    #expect(model.message == nil)
  }

  @Test func asksForThePassword() async {
    let model = model()
    model.email = "one@example.com"
    #expect(await model.submit() == false)
    #expect(model.message == .passwordRequired)
    #expect(calls.received.isEmpty)
  }

  @Test(arguments: [
    (AccountAPIError.rejected(status: 401, code: "INVALID_CREDENTIALS"), LoginModel.Message.invalidCredentials),
    (AccountAPIError.rejected(status: 401, code: "UNAUTHORIZED"), .invalidCredentials),
    (AccountAPIError.rejected(status: 400, code: "BAD_REQUEST"), .unexpected),
    (AccountAPIError.rejected(status: 429, code: "TOO_MANY_REQUESTS"), .rateLimited),
    (AccountAPIError.rejected(status: 403, code: "RATE_LIMITED"), .rateLimited),
    (AccountAPIError.rejected(status: 503, code: "SERVER_BUSY"), .serverBusy),
    (AccountAPIError.rejected(status: 503, code: "SERVICE_UNAVAILABLE"), .serverBusy),
    (AccountAPIError.rejected(status: 403, code: "FORBIDDEN"), .unexpected),
    (AccountAPIError.unavailable, .unexpected),
    (AccountAPIError.malformed, .unexpected),
  ])
  func showsAMessageForAFailure(error: AccountAPIError, expected: LoginModel.Message) async {
    let model = model(failing: error)
    model.email = "one@example.com"
    model.password = "secret"
    #expect(await model.submit() == false)
    #expect(model.message == expected)
    #expect(model.password == "secret")
    #expect(model.isSubmitting == false)
  }

  @Test func everyMessageHasText() {
    let all: [LoginModel.Message] = [
      .emailRequired, .emailTooLong, .passwordRequired, .passwordTooLong, .invalidCredentials, .rateLimited, .serverBusy,
      .unexpected,
    ]
    #expect(Set(all.map(\.text)).count == all.count)
  }
}

struct ConfiguredOriginTests {
  @Test func readsBothOriginsFromTheBundle() {
    let bundle = Bundle.main
    #expect(bundle.object(forInfoDictionaryKey: "BffOrigin") as? String == "http://localhost:3002")
    #expect(configuredOrigin(key: "BffOrigin", in: bundle).url?.absoluteString == "http://localhost:3002")
    #expect(configuredOrigin(key: "WebOrigin", in: bundle).url?.absoluteString == "http://localhost:3000")
  }
}
