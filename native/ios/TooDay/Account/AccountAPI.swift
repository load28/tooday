import Foundation

protocol HTTPClient: Sendable {
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

struct URLSessionHTTPClient: HTTPClient {
  let session: URLSession

  init() {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.timeoutIntervalForRequest = 30
    session = URLSession(configuration: configuration)
  }

  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    return (data, http)
  }
}

enum AccountAPIError: Error, Equatable {
  case rejected(status: Int, code: String?)
  case unavailable
  case malformed
}

struct SignUpRequest: Equatable, Sendable {
  let name: String
  let email: String
  let password: String
  let key: String
}

enum RefreshOutcome: Equatable {
  case renewed(AppTokens)
  case signedOut
  case superseded
  case unavailable
}

struct AccountAPI: AccountService {
  let bffOrigin: URL
  let http: HTTPClient

  func login(email: String, password: String) async throws -> AppTokens {
    let data = try await mutate("auth.login", input: ["email": email, "password": password])
    return try decode(AuthTokens.self, from: data).tokens()
  }

  func signUp(_ request: SignUpRequest) async throws -> AppTokens {
    let input = ["name": request.name, "email": request.email, "password": request.password, "signupKey": request.key]
    let data = try await mutate("auth.signup", input: input)
    return try decode(AuthTokens.self, from: data).tokens()
  }

  func minimumIOSVersion() async -> String? {
    var request = URLRequest(url: bffOrigin.appending(path: "trpc/pub.appConfig"))
    request.httpMethod = "GET"
    request.setValue("native", forHTTPHeaderField: "X-Client")
    guard
      let (data, response) = try? await http.send(request),
      (200..<300).contains(response.statusCode),
      let config = try? decode(AppConfig.self, from: data)
    else { return nil }
    return config.minSupportedAppVersion.ios
  }

  func refresh(refreshToken: String, refreshKey: String) async -> RefreshOutcome {
    do {
      let data = try await mutate("auth.refresh", input: ["refreshToken": refreshToken, "refreshKey": refreshKey])
      return .renewed(try decode(AuthTokens.self, from: data).tokens())
    } catch AccountAPIError.rejected(status: 401, _) {
      return .signedOut
    } catch AccountAPIError.rejected(status: 409, code: "REFRESH_SUPERSEDED") {
      return .superseded
    } catch {
      return .unavailable
    }
  }

  func issueWebTicket(accessToken: String) async throws -> String {
    let data = try await mutate("auth.issueWebTicket", input: nil, accessToken: accessToken)
    let ticket = try decode(WebTicket.self, from: data).ticket
    guard ticket.count == 64, ticket.allSatisfy({ $0.isHexDigit && !$0.isUppercase }) else {
      throw AccountAPIError.malformed
    }
    return ticket
  }

  func logout(accessToken: String, refreshToken: String) async throws {
    _ = try await mutate("auth.logout", input: ["refreshToken": refreshToken], accessToken: accessToken)
  }

  func changePassword(accessToken: String, current: String, new: String) async throws -> AppTokens {
    let input = ["currentPassword": current, "newPassword": new]
    let data = try await mutate("auth.changePassword", input: input, accessToken: accessToken)
    guard let tokens = try decode(ChangedPassword.self, from: data).tokens else { throw AccountAPIError.malformed }
    return try tokens.tokens()
  }

  func deleteAccount(accessToken: String, password: String) async throws {
    _ = try await mutate("auth.deleteAccount", input: ["password": password], accessToken: accessToken)
  }

  private func mutate(_ procedure: String, input: [String: String]?, accessToken: String? = nil) async throws -> Data {
    var request = URLRequest(url: bffOrigin.appending(path: "trpc/\(procedure)"))
    request.httpMethod = "POST"
    request.setValue("native", forHTTPHeaderField: "X-Client")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    if let input { request.httpBody = try JSONSerialization.data(withJSONObject: input) }
    if let accessToken { request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization") }
    let data: Data
    let response: HTTPURLResponse
    do {
      (data, response) = try await http.send(request)
    } catch {
      throw AccountAPIError.unavailable
    }
    if (200..<300).contains(response.statusCode) { return data }
    if response.statusCode >= 500 && response.statusCode != 503 { throw AccountAPIError.unavailable }
    let details = (try? JSONDecoder().decode(ErrorEnvelope.self, from: data))?.error.data
    let code = details?.appCode ?? details?.code
    throw AccountAPIError.rejected(status: response.statusCode, code: code)
  }

  private func decode<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
    guard let envelope = try? JSONDecoder().decode(ResultEnvelope<T>.self, from: data) else {
      throw AccountAPIError.malformed
    }
    return envelope.result.data
  }
}

private struct ResultEnvelope<T: Decodable>: Decodable {
  struct Result: Decodable { let data: T }
  let result: Result
}

private struct ErrorEnvelope: Decodable {
  struct Body: Decodable {
    struct Details: Decodable {
      let code: String?
      let appCode: String?
    }
    let data: Details?
  }
  let error: Body
}

private struct AuthTokens: Decodable {
  let accessToken: String?
  let refreshToken: String?

  func tokens() throws -> AppTokens {
    guard let accessToken, let refreshToken, !accessToken.isEmpty, !refreshToken.isEmpty else {
      throw AccountAPIError.malformed
    }
    return AppTokens(accessToken: accessToken, refreshToken: refreshToken)
  }
}

private struct AppConfig: Decodable {
  struct Minimum: Decodable { let ios: String }
  let minSupportedAppVersion: Minimum
}

private struct ChangedPassword: Decodable {
  let tokens: AuthTokens?
}

private struct WebTicket: Decodable {
  let ticket: String
}
