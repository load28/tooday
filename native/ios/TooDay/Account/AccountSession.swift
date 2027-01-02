import Foundation

protocol AccountService: Sendable {
  func login(email: String, password: String) async throws -> AppTokens
  func signUp(_ request: SignUpRequest) async throws -> AppTokens
  func refresh(refreshToken: String, refreshKey: String) async -> RefreshOutcome
  func issueWebTicket(accessToken: String) async throws -> String
  func logout(accessToken: String, refreshToken: String) async throws
  func changePassword(accessToken: String, current: String, new: String) async throws -> AppTokens
  func deleteAccount(accessToken: String, password: String) async throws
}

enum AccountActionError: Error, Equatable {
  case signedOut
}

enum SessionRenewal: Equatable {
  case renewed
  case signedOut
  case unavailable
}

enum WebTicketResult: Equatable {
  case ticket(String)
  case signedOut
  case unavailable
}

actor AccountSession {
  static let supersededRetryWindow: Duration = .seconds(5)
  static let supersededBaseDelay: Duration = .milliseconds(200)
  static let supersededMaxDelay: Duration = .seconds(2)

  private let api: AccountService
  private let vault: TokenVault
  private let pause: @Sendable (Duration) async -> Void
  private let newRefreshKey: @Sendable () -> String
  private let jitter: @Sendable () -> Double
  private var generation = 0
  private var renewing: (generation: Int, task: Task<SessionRenewal, Never>)?
  private(set) var renewCalls = 0

  init(
    api: AccountService,
    vault: TokenVault,
    pause: @escaping @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) },
    newRefreshKey: @escaping @Sendable () -> String = AccountSession.randomRefreshKey,
    jitter: @escaping @Sendable () -> Double = { Double.random(in: 0...1) }
  ) {
    self.api = api
    self.vault = vault
    self.pause = pause
    self.newRefreshKey = newRefreshKey
    self.jitter = jitter
  }

  static func randomRefreshKey() -> String {
    var generator = SystemRandomNumberGenerator()
    return (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255, using: &generator)) }.joined()
  }

  var isSignedIn: Bool { (try? vault.tokens()) != nil }

  func signIn(email: String, password: String) async throws {
    let tokens = try await api.login(email: email, password: password)
    startNewSession()
    try vault.discardPendingRefreshKey()
    try vault.save(tokens)
  }

  func signUp(_ request: SignUpRequest) async throws {
    let tokens = try await api.signUp(request)
    startNewSession()
    try vault.discardPendingRefreshKey()
    try vault.save(tokens)
  }

  func signOut() {
    startNewSession()
    let tokens = try? vault.tokens()
    try? vault.clear()
    guard let tokens else { return }
    let api = self.api
    Task { try? await api.logout(accessToken: tokens.accessToken, refreshToken: tokens.refreshToken) }
  }

  func changePassword(current: String, new: String) async throws {
    let started = generation
    let api = self.api
    let tokens = try await authorized(since: started) { try await api.changePassword(accessToken: $0, current: current, new: new) }
    guard started == generation else {
      Task { try? await api.logout(accessToken: tokens.accessToken, refreshToken: tokens.refreshToken) }
      throw AccountActionError.signedOut
    }
    startNewSession()
    try vault.discardPendingRefreshKey()
    try vault.save(tokens)
  }

  func deleteAccount(password: String) async throws {
    let started = generation
    let api = self.api
    try await authorized(since: started) { try await api.deleteAccount(accessToken: $0, password: password) }
    guard started == generation else { return }
    startNewSession()
    try? vault.clear()
  }

  private func authorized<T: Sendable>(
    since started: Int,
    _ operation: @Sendable (String) async throws -> T
  ) async throws -> T {
    guard let tokens = try? vault.tokens() else { throw AccountActionError.signedOut }
    do {
      return try await operation(tokens.accessToken)
    } catch AccountAPIError.rejected(status: 401, _) {
      guard started == generation else { throw AccountActionError.signedOut }
      switch await renew() {
      case .signedOut: throw AccountActionError.signedOut
      case .unavailable: throw AccountAPIError.unavailable
      case .renewed:
        guard started == generation, let renewed = try? vault.tokens() else { throw AccountActionError.signedOut }
        do {
          return try await operation(renewed.accessToken)
        } catch AccountAPIError.rejected(status: 401, _) {
          throw AccountAPIError.unavailable
        }
      }
    }
  }

  func renew() async -> SessionRenewal {
    renewCalls += 1
    if let renewing, renewing.generation == generation { return await renewing.task.value }
    let started = generation
    let task = Task { await self.renewOnce(in: started) }
    renewing = (started, task)
    let result = await task.value
    if renewing?.generation == started { renewing = nil }
    return result
  }

  static let renewalMargin: TimeInterval = 60

  func renewIfExpiring(now: Date) async -> SessionRenewal? {
    guard let tokens = try? vault.tokens() else { return nil }
    if let expiry = Self.expiry(ofAccessToken: tokens.accessToken), expiry.timeIntervalSince(now) > Self.renewalMargin {
      return nil
    }
    return await renew()
  }

  static func expiry(ofAccessToken token: String) -> Date? {
    let parts = token.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 3 else { return nil }
    var payload = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    payload += String(repeating: "=", count: (4 - payload.count % 4) % 4)
    guard
      let data = Data(base64Encoded: payload),
      let claims = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let exp = claims["exp"] as? NSNumber
    else { return nil }
    return Date(timeIntervalSince1970: exp.doubleValue)
  }

  func webTicket() async -> WebTicketResult {
    let started = generation
    guard let tokens = try? vault.tokens() else { return .signedOut }
    let first = await issue(with: tokens)
    guard started == generation else { return .signedOut }
    switch first {
    case .ticket(let ticket): return .ticket(ticket)
    case .failed: return .unavailable
    case .unauthorized:
      switch await renew() {
      case .signedOut: return .signedOut
      case .unavailable: return .unavailable
      case .renewed:
        guard started == generation, let renewed = try? vault.tokens() else { return .signedOut }
        let second = await issue(with: renewed)
        guard started == generation else { return .signedOut }
        guard case .ticket(let ticket) = second else { return .unavailable }
        return .ticket(ticket)
      }
    }
  }

  private func startNewSession() {
    generation += 1
    renewing = nil
  }

  private enum Issued {
    case ticket(String)
    case unauthorized
    case failed
  }

  private func issue(with tokens: AppTokens) async -> Issued {
    do {
      return .ticket(try await api.issueWebTicket(accessToken: tokens.accessToken))
    } catch AccountAPIError.rejected(status: 401, _) {
      return .unauthorized
    } catch {
      return .failed
    }
  }

  private func renewOnce(in started: Int) async -> SessionRenewal {
    let clock = ContinuousClock()
    var giveUpAt: ContinuousClock.Instant?
    var superseded = 0
    while true {
      guard started == generation else { return isSignedIn ? .renewed : .signedOut }
      guard let tokens = try? vault.tokens() else { return .signedOut }
      let key: String
      do {
        if let pending = try vault.pendingRefreshKey() {
          key = pending
        } else {
          key = newRefreshKey()
          try vault.savePendingRefreshKey(key)
        }
      } catch {
        return .unavailable
      }
      let outcome = await api.refresh(refreshToken: tokens.refreshToken, refreshKey: key)
      guard started == generation else { return isSignedIn ? .renewed : .signedOut }
      switch outcome {
      case .renewed(let renewed):
        do {
          try vault.save(renewed)
          try vault.discardPendingRefreshKey()
        } catch {
          return .unavailable
        }
        return .renewed
      case .signedOut:
        try? vault.clear()
        return .signedOut
      case .unavailable:
        return .unavailable
      case .superseded:
        let deadline = giveUpAt ?? clock.now + Self.supersededRetryWindow
        giveUpAt = deadline
        guard clock.now < deadline else { return .unavailable }
        let ceiling = min(Self.supersededMaxDelay, Self.supersededBaseDelay * (1 << min(superseded, 4)))
        superseded += 1
        await pause(ceiling * jitter())
      }
    }
  }
}
