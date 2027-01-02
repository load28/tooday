import Foundation
import Security
import Testing

@testable import TooDay

final class MemoryStore: SecureStore, @unchecked Sendable {
  var items: [String: Data] = [:]
  func read(_ key: String) throws -> Data? { items[key] }
  func write(_ data: Data, for key: String) throws { items[key] = data }
  func delete(_ key: String) throws { items[key] = nil }
}

struct TokenVaultTests {
  let store = MemoryStore()
  let defaults = UserDefaults(suiteName: "TokenVaultTests.\(UUID().uuidString)")!
  let tokens = AppTokens(accessToken: "access", refreshToken: "refresh")

  var vault: TokenVault { TokenVault(store: store, defaults: defaults) }

  @Test func savesAndReadsTokens() throws {
    try vault.save(tokens)
    #expect(try vault.tokens() == tokens)
  }

  @Test func readsNothingBeforeSaving() throws {
    #expect(try vault.tokens() == nil)
    #expect(try vault.pendingRefreshKey() == nil)
  }

  @Test func treatsUnreadableTokensAsNone() throws {
    store.items[TokenVault.tokensKey] = Data("not json".utf8)
    #expect(try vault.tokens() == nil)
  }

  @Test func keepsThePendingRefreshKeyUntilDiscarded() throws {
    try vault.savePendingRefreshKey("key-1")
    #expect(try vault.pendingRefreshKey() == "key-1")
    try vault.discardPendingRefreshKey()
    #expect(try vault.pendingRefreshKey() == nil)
  }

  @Test func clearRemovesTokensAndRefreshKey() throws {
    try vault.save(tokens)
    try vault.savePendingRefreshKey("key-1")
    try vault.clear()
    #expect(store.items.isEmpty)
  }

  @Test func wipesKeychainLeftoversOnFreshInstall() throws {
    try vault.save(tokens)
    try vault.savePendingRefreshKey("key-1")
    try vault.forgetIfFreshInstall()
    #expect(store.items.isEmpty)
    #expect(defaults.bool(forKey: TokenVault.installedMarker))
  }

  @Test func keepsTokensOnLaterLaunches() throws {
    try vault.forgetIfFreshInstall()
    try vault.save(tokens)
    try vault.forgetIfFreshInstall()
    #expect(try vault.tokens() == tokens)
  }
}

@Suite(.serialized)
struct KeychainStoreTests {
  let store = KeychainStore(service: "com.example.tooday.tests.\(UUID().uuidString)")

  func accessibility(of key: String) throws -> String? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: store.service,
      kSecAttrAccount as String: key,
      kSecReturnAttributes as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
    return (result as? [String: Any])?[kSecAttrAccessible as String] as? String
  }

  @Test func keepsItemsOnThisDeviceAfterFirstUnlock() throws {
    defer { try? store.delete("item") }
    let expected = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String
    try store.write(Data("one".utf8), for: "item")
    #expect(try accessibility(of: "item") == expected)
    try store.write(Data("two".utf8), for: "item")
    #expect(try accessibility(of: "item") == expected)
  }

  @Test func writesReadsOverwritesAndDeletes() throws {
    defer { try? store.delete("item") }
    #expect(try store.read("item") == nil)
    try store.write(Data("one".utf8), for: "item")
    try store.write(Data("two".utf8), for: "item")
    #expect(try store.read("item") == Data("two".utf8))
    try store.delete("item")
    #expect(try store.read("item") == nil)
    try store.delete("item")
  }
}
