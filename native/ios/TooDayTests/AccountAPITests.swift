import Foundation
import Testing

@testable import TooDay

final class StubHTTP: HTTPClient, @unchecked Sendable {
  var reply: (Int, String) = (200, "{}")
  var failure: Error?
  private(set) var requests: [URLRequest] = []

  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    requests.append(request)
    if let failure { throw failure }
    let response = HTTPURLResponse(url: request.url!, statusCode: reply.0, httpVersion: nil, headerFields: nil)!
    return (Data(reply.1.utf8), response)
  }

  func body(_ index: Int = 0) throws -> [String: String] {
    let data = try #require(requests[index].httpBody)
    return try #require(try JSONSerialization.jsonObject(with: data) as? [String: String])
  }
}

struct AccountAPITests {
  let http = StubHTTP()
  var api: AccountAPI { AccountAPI(bffOrigin: URL(string: "https://bff.example.com")!, http: http) }
  let ticket = String(repeating: "ab", count: 32)

  static func error(_ status: Int, _ code: String, appCode: String? = nil) -> String {
    let app = appCode.map { #","appCode":"\#($0)""# } ?? ""
    return #"{"error":{"message":"x","code":-32001,"data":{"code":"\#(code)","httpStatus":\#(status)\#(app)}}}"#
  }

  @Test func logsInAsANativeClientAndReturnsTheTokens() async throws {
    http.reply = (200, #"{"result":{"data":{"user":{"id":"u"},"accessToken":"a1","refreshToken":"r1"}}}"#)
    let tokens = try await api.login(email: "one@example.com", password: "secret")
    #expect(tokens == AppTokens(accessToken: "a1", refreshToken: "r1"))
    let request = try #require(http.requests.first)
    #expect(request.url?.absoluteString == "https://bff.example.com/trpc/auth.login")
    #expect(request.httpMethod == "POST")
    #expect(request.value(forHTTPHeaderField: "X-Client") == "native")
    #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
    #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
    #expect(try http.body() == ["email": "one@example.com", "password": "secret"])
  }

  @Test func signsUpWithTheKeyAndReturnsTheTokens() async throws {
    http.reply = (200, #"{"result":{"data":{"user":{"id":"u"},"accessToken":"a1","refreshToken":"r1"}}}"#)
    let request = SignUpRequest(name: "하나", email: "one@example.com", password: "password-1", key: "k-1")
    #expect(try await api.signUp(request) == AppTokens(accessToken: "a1", refreshToken: "r1"))
    #expect(http.requests.first?.url?.lastPathComponent == "auth.signup")
    #expect(try http.body() == ["name": "하나", "email": "one@example.com", "password": "password-1", "signupKey": "k-1"])
  }

  @Test func readsTheMinimumIOSVersionWithAGet() async throws {
    http.reply = (200, #"{"result":{"data":{"version":"0.0.0","minSupportedAppVersion":{"ios":"1.2.0","android":"2.0.0"},"features":{"projects":true,"timeline":true}}}}"#)
    #expect(await api.minimumIOSVersion() == "1.2.0")
    let request = try #require(http.requests.first)
    #expect(request.httpMethod == "GET")
    #expect(request.url?.absoluteString == "https://bff.example.com/trpc/pub.appConfig")
  }

  @Test(arguments: [(500, "oops"), (200, "not json"), (200, #"{"result":{"data":{}}}"#)])
  func readsNoMinimumWhenTheAnswerIsUnusable(status: Int, body: String) async {
    http.reply = (status, body)
    #expect(await api.minimumIOSVersion() == nil)
  }

  @Test func readsNoMinimumWhenOffline() async {
    http.failure = URLError(.notConnectedToInternet)
    #expect(await api.minimumIOSVersion() == nil)
  }

  @Test func treatsALoginWithoutTokensAsMalformed() async throws {
    http.reply = (200, #"{"result":{"data":{"user":{"id":"u"}}}}"#)
    await #expect(throws: AccountAPIError.malformed) { try await api.login(email: "e", password: "p") }
  }

  @Test func reportsARejectedLoginWithItsCode() async throws {
    http.reply = (401, Self.error(401, "UNAUTHORIZED", appCode: "INVALID_CREDENTIALS"))
    await #expect(throws: AccountAPIError.rejected(status: 401, code: "INVALID_CREDENTIALS")) {
      try await api.login(email: "e", password: "p")
    }
  }

  @Test(arguments: [500, 502])
  func reportsServerErrorsAsUnavailable(status: Int) async throws {
    http.reply = (status, "oops")
    await #expect(throws: AccountAPIError.unavailable) { try await api.login(email: "e", password: "p") }
  }

  @Test func keepsTheBusyAnswerSoTheScreenCanSayWhy() async throws {
    http.reply = (503, Self.error(503, "SERVICE_UNAVAILABLE", appCode: "SERVER_BUSY"))
    await #expect(throws: AccountAPIError.rejected(status: 503, code: "SERVER_BUSY")) {
      try await api.login(email: "e", password: "p")
    }
    #expect(await api.refresh(refreshToken: "r1", refreshKey: "key") == .unavailable)
  }

  @Test func reportsNetworkFailuresAsUnavailable() async throws {
    http.failure = URLError(.notConnectedToInternet)
    await #expect(throws: AccountAPIError.unavailable) { try await api.login(email: "e", password: "p") }
  }

  @Test func refreshSendsTheTokenAndKeyAndReturnsTheNewTokens() async throws {
    http.reply = (200, #"{"result":{"data":{"ok":true,"accessToken":"a2","refreshToken":"r2"}}}"#)
    let outcome = await api.refresh(refreshToken: "r1", refreshKey: "key")
    #expect(outcome == .renewed(AppTokens(accessToken: "a2", refreshToken: "r2")))
    #expect(http.requests.first?.url?.lastPathComponent == "auth.refresh")
    #expect(try http.body() == ["refreshToken": "r1", "refreshKey": "key"])
  }

  @Test(arguments: [
    (401, "UNAUTHORIZED", nil, RefreshOutcome.signedOut),
    (409, "CONFLICT", "REFRESH_SUPERSEDED", RefreshOutcome.superseded),
    (409, "CONFLICT", nil, RefreshOutcome.unavailable),
    (429, "TOO_MANY_REQUESTS", nil, RefreshOutcome.unavailable),
    (500, "INTERNAL_SERVER_ERROR", nil, RefreshOutcome.unavailable),
  ] as [(Int, String, String?, RefreshOutcome)])
  func refreshSortsTheAnswer(status: Int, code: String, appCode: String?, expected: RefreshOutcome) async throws {
    http.reply = (status, Self.error(status, code, appCode: appCode))
    #expect(await api.refresh(refreshToken: "r1", refreshKey: "key") == expected)
  }

  @Test(arguments: [
    #"{"result":{"data":{"user":{"id":"u"},"accessToken":"","refreshToken":"r1"}}}"#,
    #"{"result":{"data":{"user":{"id":"u"},"accessToken":"a1","refreshToken":""}}}"#,
  ])
  func treatsEmptyTokensAsMalformed(body: String) async throws {
    http.reply = (200, body)
    await #expect(throws: AccountAPIError.malformed) { try await api.login(email: "e", password: "p") }
  }

  @Test func refreshWithoutTokensIsUnavailable() async throws {
    http.reply = (200, #"{"result":{"data":{"ok":true}}}"#)
    #expect(await api.refresh(refreshToken: "r1", refreshKey: "key") == .unavailable)
  }

  @Test func issuesAWebTicketWithTheBearerTokenAndNoBody() async throws {
    http.reply = (200, #"{"result":{"data":{"ticket":"\#(ticket)"}}}"#)
    #expect(try await api.issueWebTicket(accessToken: "a1") == ticket)
    let request = try #require(http.requests.first)
    #expect(request.url?.lastPathComponent == "auth.issueWebTicket")
    #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer a1")
    #expect(request.value(forHTTPHeaderField: "X-Client") == "native")
    #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
    #expect(request.httpBody == nil)
  }

  @Test(arguments: [
    "short", String(repeating: "AB", count: 32), String(repeating: "zz", count: 32), String(repeating: "ab", count: 33),
  ])
  func rejectsATicketOfTheWrongShape(value: String) async throws {
    http.reply = (200, #"{"result":{"data":{"ticket":"\#(value)"}}}"#)
    await #expect(throws: AccountAPIError.malformed) { try await api.issueWebTicket(accessToken: "a1") }
  }

  @Test func logsOutWithTheRefreshToken() async throws {
    http.reply = (200, #"{"result":{"data":{"ok":true}}}"#)
    try await api.logout(accessToken: "a1", refreshToken: "r1")
    #expect(http.requests.first?.url?.lastPathComponent == "auth.logout")
    #expect(http.requests.first?.value(forHTTPHeaderField: "Authorization") == "Bearer a1")
    #expect(try http.body() == ["refreshToken": "r1"])
  }

  @Test func changesThePasswordWithTheBearerTokenAndReturnsTheNewTokens() async throws {
    http.reply = (200, #"{"result":{"data":{"ok":true,"tokens":{"accessToken":"a3","refreshToken":"r3"}}}}"#)
    #expect(try await api.changePassword(accessToken: "a1", current: "old-pass", new: "new-pass-1") == AppTokens(accessToken: "a3", refreshToken: "r3"))
    let request = try #require(http.requests.first)
    #expect(request.url?.absoluteString == "https://bff.example.com/trpc/auth.changePassword")
    #expect(request.httpMethod == "POST")
    #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer a1")
    #expect(request.value(forHTTPHeaderField: "X-Client") == "native")
    #expect(try http.body() == ["currentPassword": "old-pass", "newPassword": "new-pass-1"])
  }

  @Test(arguments: [
    #"{"result":{"data":{"ok":true}}}"#,
    #"{"result":{"data":{"ok":true,"tokens":{"accessToken":"","refreshToken":"r3"}}}}"#,
    "not json",
  ])
  func treatsAChangeWithoutTokensAsMalformed(body: String) async throws {
    http.reply = (200, body)
    await #expect(throws: AccountAPIError.malformed) {
      try await api.changePassword(accessToken: "a1", current: "old-pass", new: "new-pass-1")
    }
  }

  @Test func reportsARejectedChangeWithItsAppCode() async throws {
    http.reply = (422, Self.error(422, "UNPROCESSABLE_CONTENT", appCode: "PASSWORD_UNCHANGED"))
    await #expect(throws: AccountAPIError.rejected(status: 422, code: "PASSWORD_UNCHANGED")) {
      try await api.changePassword(accessToken: "a1", current: "same-pass", new: "same-pass")
    }
  }

  @Test func deletesTheAccountWithTheBearerTokenAndThePassword() async throws {
    http.reply = (200, #"{"result":{"data":{"ok":true}}}"#)
    try await api.deleteAccount(accessToken: "a1", password: "pass")
    let request = try #require(http.requests.first)
    #expect(request.url?.absoluteString == "https://bff.example.com/trpc/auth.deleteAccount")
    #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer a1")
    #expect(try http.body() == ["password": "pass"])
  }

  @Test func reportsARejectedDeletion() async throws {
    http.reply = (403, Self.error(403, "FORBIDDEN", appCode: "INVALID_PASSWORD"))
    await #expect(throws: AccountAPIError.rejected(status: 403, code: "INVALID_PASSWORD")) {
      try await api.deleteAccount(accessToken: "a1", password: "wrong")
    }
  }

  @Test func theSessionStoresNoCookies() {
    let configuration = URLSessionHTTPClient().session.configuration
    #expect(configuration.httpCookieStorage == nil)
    #expect(configuration.httpShouldSetCookies == false)
  }
}
