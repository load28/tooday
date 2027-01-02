import Foundation

struct AppTokens: Codable, Equatable {
  let accessToken: String
  let refreshToken: String
}

final class TokenVault: @unchecked Sendable {
  static let tokensKey = "app-tokens"
  static let refreshKeyKey = "pending-refresh-key"
  static let installedMarker = "tooday.account.installed"

  private let store: SecureStore
  private let defaults: UserDefaults

  init(store: SecureStore, defaults: UserDefaults) {
    self.store = store
    self.defaults = defaults
  }

  func forgetIfFreshInstall() throws {
    guard !defaults.bool(forKey: Self.installedMarker) else { return }
    try clear()
    defaults.set(true, forKey: Self.installedMarker)
  }

  func tokens() throws -> AppTokens? {
    guard let data = try store.read(Self.tokensKey) else { return nil }
    return try? JSONDecoder().decode(AppTokens.self, from: data)
  }

  func save(_ tokens: AppTokens) throws {
    try store.write(try JSONEncoder().encode(tokens), for: Self.tokensKey)
  }

  func pendingRefreshKey() throws -> String? {
    try store.read(Self.refreshKeyKey).flatMap { String(data: $0, encoding: .utf8) }
  }

  func savePendingRefreshKey(_ key: String) throws {
    try store.write(Data(key.utf8), for: Self.refreshKeyKey)
  }

  func discardPendingRefreshKey() throws {
    try store.delete(Self.refreshKeyKey)
  }

  func clear() throws {
    try store.delete(Self.tokensKey)
    try store.delete(Self.refreshKeyKey)
  }
}
