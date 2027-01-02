import Foundation

protocol AccountService: Sendable {
  func login(email: String, password: String) async throws -> AppTokens
  func refresh(refreshToken: String, refreshKey: String) async -> RefreshOutcome
  func issueWebTicket(accessToken: String) async throws -> String
  func logout(accessToken: String, refreshToken: String) async throws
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

  private let api: AccountService
  private let vault: TokenVault
  private let pause: @Sendable (Duration) async -> Void
  private let newRefreshKey: @Sendable () -> String
  private var renewing: Task<SessionRenewal, Never>?

  init(
    api: AccountService,
    vault: TokenVault,
    pause: @escaping @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) },
    newRefreshKey: @escaping @Sendable () -> String = AccountSession.randomRefreshKey
  ) {
    self.api = api
    self.vault = vault
    self.pause = pause
    self.newRefreshKey = newRefreshKey
  }

  static func randomRefreshKey() -> String {
    var generator = SystemRandomNumberGenerator()
    return (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255, using: &generator)) }.joined()
  }

  var isSignedIn: Bool { (try? vault.tokens()) != nil }

  func signIn(email: String, password: String) async throws {
    let tokens = try await api.login(email: email, password: password)
    try vault.discardPendingRefreshKey()
    try vault.save(tokens)
  }

  func renew() async -> SessionRenewal {
    if let renewing { return await renewing.value }
    let task = Task { await self.renewOnce() }
    renewing = task
    let result = await task.value
    renewing = nil
    return result
  }

  func webTicket() async -> WebTicketResult {
    guard let tokens = try? vault.tokens() else { return .signedOut }
    switch await issue(with: tokens) {
    case .ticket(let ticket): return .ticket(ticket)
    case .unauthorized:
      switch await renew() {
      case .signedOut: return .signedOut
      case .unavailable: return .unavailable
      case .renewed:
        guard let renewed = try? vault.tokens(), case .ticket(let ticket) = await issue(with: renewed) else {
          return .unavailable
        }
        return .ticket(ticket)
      }
    case .failed: return .unavailable
    }
  }

  func signOut() async {
    let tokens = try? vault.tokens()
    try? vault.clear()
    guard let tokens else { return }
    try? await api.logout(accessToken: tokens.accessToken, refreshToken: tokens.refreshToken)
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

  private func renewOnce() async -> SessionRenewal {
    let clock = ContinuousClock()
    let giveUpAt = clock.now + Self.supersededRetryWindow
    var attempt = 0
    while true {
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
      switch await api.refresh(refreshToken: tokens.refreshToken, refreshKey: key) {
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
        guard clock.now < giveUpAt else { return .unavailable }
        attempt += 1
        await pause(.milliseconds(min(2_000, 200 << min(attempt, 4))))
      }
    }
  }
}
