import Foundation
import Testing

@testable import TooDay

final class FakeAccountService: AccountService, @unchecked Sendable {
  private let lock = NSLock()
  private var _refreshes: [(String, String)] = []
  private var _tickets: [String] = []
  private var _logouts: [(String, String)] = []
  var loginResult: Result<AppTokens, AccountAPIError> = .success(AppTokens(accessToken: "a1", refreshToken: "r1"))
  var refreshAnswers: [RefreshOutcome] = []
  var ticketAnswers: [Result<String, AccountAPIError>] = []
  private var gates: [CheckedContinuation<Void, Never>] = []
  var holdRefresh = false
  var holdLogout = false
  var firstRefreshDelay: Duration?
  var onRefresh: (@Sendable (Int) -> Void)?
  var onLogout: (@Sendable () -> Void)?
  private var logoutGates: [CheckedContinuation<Void, Never>] = []

  var refreshes: [(String, String)] { lock.withLock { _refreshes } }
  var tickets: [String] { lock.withLock { _tickets } }
  var logouts: [(String, String)] { lock.withLock { _logouts } }
  var waiting: Int { lock.withLock { gates.count } }

  func releaseLogouts() {
    let held = lock.withLock {
      defer { logoutGates.removeAll() }
      return logoutGates
    }
    held.forEach { $0.resume() }
  }

  func release() {
    let held = lock.withLock {
      defer { gates.removeAll() }
      return gates
    }
    held.forEach { $0.resume() }
  }

  func login(email: String, password: String) async throws -> AppTokens { try loginResult.get() }

  var signUps: [SignUpRequest] = []
  func signUp(_ request: SignUpRequest) async throws -> AppTokens {
    lock.withLock { signUps.append(request) }
    return try loginResult.get()
  }

  func refresh(refreshToken: String, refreshKey: String) async -> RefreshOutcome {
    let count = lock.withLock {
      _refreshes.append((refreshToken, refreshKey))
      return _refreshes.count
    }
    onRefresh?(count)
    if count == 1, let firstRefreshDelay { try? await Task.sleep(for: firstRefreshDelay) }
    if holdRefresh { await withCheckedContinuation { gate in lock.withLock { gates.append(gate) } } }
    return lock.withLock { refreshAnswers.isEmpty ? .unavailable : refreshAnswers.removeFirst() }
  }

  var holdTicketAt: Int?
  private var ticketGates: [CheckedContinuation<Void, Never>] = []
  var ticketWaiting: Int { lock.withLock { ticketGates.count } }

  func releaseTickets() {
    let held = lock.withLock {
      defer { ticketGates.removeAll() }
      return ticketGates
    }
    held.forEach { $0.resume() }
  }

  func issueWebTicket(accessToken: String) async throws -> String {
    let count = lock.withLock {
      _tickets.append(accessToken)
      return _tickets.count
    }
    if count == holdTicketAt { await withCheckedContinuation { gate in lock.withLock { ticketGates.append(gate) } } }
    return try lock.withLock { ticketAnswers.isEmpty ? .failure(.unavailable) : ticketAnswers.removeFirst() }.get()
  }

  var changeAnswers: [Result<AppTokens, AccountAPIError>] = []
  var deleteAnswers: [Result<Void, AccountAPIError>] = []
  var holdChange = false
  private var changeGates: [CheckedContinuation<Void, Never>] = []
  private var _changes: [(String, String, String)] = []
  private var _deletions: [(String, String)] = []
  var changes: [(String, String, String)] { lock.withLock { _changes } }
  var deletions: [(String, String)] { lock.withLock { _deletions } }
  var changeWaiting: Int { lock.withLock { changeGates.count } }

  func releaseChanges() {
    let held = lock.withLock {
      defer { changeGates.removeAll() }
      return changeGates
    }
    held.forEach { $0.resume() }
  }

  func changePassword(accessToken: String, current: String, new: String) async throws -> AppTokens {
    lock.withLock { _changes.append((accessToken, current, new)) }
    if holdChange { await withCheckedContinuation { gate in lock.withLock { changeGates.append(gate) } } }
    return try lock.withLock { changeAnswers.isEmpty ? .failure(.unavailable) : changeAnswers.removeFirst() }.get()
  }

  var holdDelete = false
  private var deleteGates: [CheckedContinuation<Void, Never>] = []
  var deleteWaiting: Int { lock.withLock { deleteGates.count } }

  func releaseDeletions() {
    let held = lock.withLock {
      defer { deleteGates.removeAll() }
      return deleteGates
    }
    held.forEach { $0.resume() }
  }

  func deleteAccount(accessToken: String, password: String) async throws {
    lock.withLock { _deletions.append((accessToken, password)) }
    if holdDelete { await withCheckedContinuation { gate in lock.withLock { deleteGates.append(gate) } } }
    try lock.withLock { deleteAnswers.isEmpty ? .failure(.unavailable) : deleteAnswers.removeFirst() }.get()
  }

  func logout(accessToken: String, refreshToken: String) async throws {
    onLogout?()
    lock.withLock { _logouts.append((accessToken, refreshToken)) }
    if holdLogout { await withCheckedContinuation { gate in lock.withLock { logoutGates.append(gate) } } }
  }
}

struct AccountSessionTests {
  let api = FakeAccountService()
  let store = MemoryStore()
  let vault: TokenVault
  let old = AppTokens(accessToken: "a1", refreshToken: "r1")
  let new = AppTokens(accessToken: "a2", refreshToken: "r2")

  init() {
    vault = TokenVault(store: store, defaults: UserDefaults(suiteName: "AccountSessionTests.\(UUID().uuidString)")!)
  }

  func session(keys: [String] = ["key-1", "key-2"]) -> AccountSession {
    let supply = KeySupply(keys)
    return AccountSession(api: api, vault: vault, pause: { _ in }, newRefreshKey: { supply.next() })
  }

  @Test func signInSavesTheTokensAndDropsAnOldKey() async throws {
    try vault.savePendingRefreshKey("stale")
    let session = session()
    try await session.signIn(email: "e", password: "p")
    #expect(try vault.tokens() == old)
    #expect(try vault.pendingRefreshKey() == nil)
    #expect(await session.isSignedIn)
  }

  @Test func signUpSavesTheTokensAndDropsAnOldKey() async throws {
    try vault.savePendingRefreshKey("stale")
    let request = SignUpRequest(name: "하나", email: "e", password: "p", key: "k")
    try await session().signUp(request)
    #expect(try vault.tokens() == old)
    #expect(try vault.pendingRefreshKey() == nil)
    #expect(api.signUps == [request])
  }

  @Test func aFailedSignInKeepsNothing() async throws {
    api.loginResult = .failure(.rejected(status: 401, code: "INVALID_CREDENTIALS"))
    await #expect(throws: AccountAPIError.self) { try await session().signIn(email: "e", password: "p") }
    #expect(try vault.tokens() == nil)
  }

  @Test func renewWritesTheKeyBeforeSendingAndDropsItAfterSuccess() async throws {
    try vault.save(old)
    api.refreshAnswers = [.renewed(new)]
    api.holdRefresh = true
    let session = session()
    let renewing = Task { await session.renew() }
    try await waitFor { api.waiting == 1 }
    #expect(try vault.pendingRefreshKey() == "key-1")
    api.release()
    #expect(await renewing.value == .renewed)
    #expect(api.refreshes.map(\.0) == ["r1"])
    #expect(api.refreshes.map(\.1) == ["key-1"])
    #expect(try vault.tokens() == new)
    #expect(try vault.pendingRefreshKey() == nil)
  }

  @Test func renewKeepsTheKeyWhenTheAnswerIsLostAndSendsItAgain() async throws {
    try vault.save(old)
    api.refreshAnswers = [.unavailable, .renewed(new)]
    let session = session()
    #expect(await session.renew() == .unavailable)
    #expect(try vault.pendingRefreshKey() == "key-1")
    #expect(try vault.tokens() == old)
    #expect(await session.renew() == .renewed)
    #expect(api.refreshes.map(\.1) == ["key-1", "key-1"])
  }

  @Test func renewSignsOutAndClearsEverythingOn401() async throws {
    try vault.save(old)
    api.refreshAnswers = [.signedOut]
    #expect(await session().renew() == .signedOut)
    #expect(store.items.isEmpty)
  }

  @Test func renewRetriesASupersededAnswerWithTheLatestTokensAndTheSameKey() async throws {
    try vault.save(old)
    api.refreshAnswers = [.superseded, .renewed(new)]
    let vault = self.vault
    let latest = AppTokens(accessToken: "a9", refreshToken: "r9")
    api.onRefresh = { count in if count == 1 { try? vault.save(latest) } }
    #expect(await session().renew() == .renewed)
    #expect(api.refreshes.map(\.0) == ["r1", "r9"])
    #expect(api.refreshes.map(\.1) == ["key-1", "key-1"])
    #expect(try vault.tokens() == new)
  }

  @Test func theSupersededWindowStartsAtTheFirstConflict() async throws {
    try vault.save(old)
    api.refreshAnswers = Array(repeating: .superseded, count: 100)
    api.firstRefreshDelay = .seconds(2)
    let session = AccountSession(api: api, vault: vault, newRefreshKey: { "key" }, jitter: { 0.5 })
    let clock = ContinuousClock()
    let started = clock.now
    #expect(await session.renew() == .unavailable)
    #expect(clock.now - started >= .seconds(6))
  }

  @Test func aSupersededRenewalGivesUpAfterTheWindowWithJitteredPauses() async throws {
    try vault.save(old)
    api.refreshAnswers = Array(repeating: .superseded, count: 100)
    let pauses = Pauses()
    let session = AccountSession(
      api: api, vault: vault, pause: { await pauses.wait($0) }, newRefreshKey: { "key" }, jitter: { 0.5 })
    let clock = ContinuousClock()
    let started = clock.now
    #expect(await session.renew() == .unavailable)
    #expect(clock.now - started < .seconds(7))
    #expect(await pauses.first == .milliseconds(100))
    #expect(try vault.pendingRefreshKey() == "key")
  }

  @Test func renewWithoutTokensIsSignedOut() async throws {
    #expect(await session().renew() == .signedOut)
    #expect(api.refreshes.isEmpty)
  }

  @Test(.timeLimit(.minutes(1))) func concurrentRenewsSendOneRefresh() async throws {
    try vault.save(old)
    api.refreshAnswers = [.renewed(new), .renewed(new)]
    api.holdRefresh = true
    let session = session()
    let first = Task { await session.renew() }
    try await waitFor { api.waiting == 1 }
    let second = Task { await session.renew() }
    while await session.renewCalls < 2 { await Task.yield() }
    api.holdRefresh = false
    api.release()
    #expect(await first.value == .renewed)
    #expect(await second.value == .renewed)
    #expect(api.refreshes.count == 1)
  }

  @Test func webTicketUsesTheAccessToken() async throws {
    try vault.save(old)
    api.ticketAnswers = [.success("ticket")]
    #expect(await session().webTicket() == .ticket("ticket"))
    #expect(api.tickets == ["a1"])
  }

  @Test func webTicketRenewsOnceAfterA401() async throws {
    try vault.save(old)
    api.ticketAnswers = [.failure(.rejected(status: 401, code: "UNAUTHORIZED")), .success("ticket")]
    api.refreshAnswers = [.renewed(new)]
    #expect(await session().webTicket() == .ticket("ticket"))
    #expect(api.tickets == ["a1", "a2"])
  }

  @Test func webTicketIsSignedOutWhenRenewalIsRejected() async throws {
    try vault.save(old)
    api.ticketAnswers = [.failure(.rejected(status: 401, code: "UNAUTHORIZED"))]
    api.refreshAnswers = [.signedOut]
    #expect(await session().webTicket() == .signedOut)
  }

  @Test func webTicketIsUnavailableOnOtherFailures() async throws {
    try vault.save(old)
    api.ticketAnswers = [.failure(.rejected(status: 429, code: "TOO_MANY_REQUESTS"))]
    #expect(await session().webTicket() == .unavailable)
    #expect(api.refreshes.isEmpty)
  }

  @Test func aSignOutWhileTheTicketIsIssuedMakesItSignedOut() async throws {
    try vault.save(old)
    api.ticketAnswers = [.success("ticket")]
    api.holdTicketAt = 1
    let session = session()
    let issuing = Task { await session.webTicket() }
    try await waitFor { api.ticketWaiting == 1 }
    await session.signOut()
    api.releaseTickets()
    #expect(await issuing.value == .signedOut)
  }

  @Test func aSignInDuringTheTicketRenewalMakesItSignedOut() async throws {
    try vault.save(old)
    api.ticketAnswers = [.failure(.rejected(status: 401, code: nil)), .success("ticket")]
    api.refreshAnswers = [.renewed(new)]
    api.holdRefresh = true
    api.loginResult = .success(AppTokens(accessToken: "b1", refreshToken: "s1"))
    let session = session()
    let issuing = Task { await session.webTicket() }
    try await waitFor { api.waiting == 1 }
    try await session.signIn(email: "other@example.com", password: "p")
    api.release()
    #expect(await issuing.value == .signedOut)
    #expect(api.tickets == ["a1"])
  }

  @Test func aSignOutWhileTheSecondTicketIsIssuedMakesItSignedOut() async throws {
    try vault.save(old)
    api.ticketAnswers = [.failure(.rejected(status: 401, code: nil)), .success("ticket")]
    api.refreshAnswers = [.renewed(new)]
    api.holdTicketAt = 2
    let session = session()
    let issuing = Task { await session.webTicket() }
    try await waitFor { api.ticketWaiting == 1 }
    await session.signOut()
    api.releaseTickets()
    #expect(await issuing.value == .signedOut)
    #expect(api.tickets == ["a1", "a2"])
  }

  @Test func aSignInBetweenSupersededRetriesStopsTheRenewal() async throws {
    try vault.save(old)
    api.refreshAnswers = [.superseded, .renewed(new)]
    api.loginResult = .success(AppTokens(accessToken: "b1", refreshToken: "s1"))
    let box = SessionBox()
    let supply = KeySupply(["key-1", "key-2"])
    let session = AccountSession(
      api: api, vault: vault,
      pause: { _ in try? await box.session?.signIn(email: "other@example.com", password: "p") },
      newRefreshKey: { supply.next() })
    box.session = session
    #expect(await session.renew() == .renewed)
    #expect(api.refreshes.map(\.0) == ["r1"])
    #expect(try vault.tokens() == AppTokens(accessToken: "b1", refreshToken: "s1"))
  }

  @Test func webTicketWithoutTokensIsSignedOut() async throws {
    #expect(await session().webTicket() == .signedOut)
  }

  @Test func signOutClearsFirstAndRevokesWithTheOldTokens() async throws {
    try vault.save(old)
    try vault.savePendingRefreshKey("key")
    let vault = self.vault
    let emptyAtLogout = Flag()
    api.onLogout = { emptyAtLogout.set((try? vault.tokens()) == nil) }
    await session().signOut()
    #expect(store.items.isEmpty)
    try await waitFor { api.logouts.count == 1 }
    #expect(emptyAtLogout.value)
    #expect(api.logouts.map(\.0) == ["a1"])
    #expect(api.logouts.map(\.1) == ["r1"])
  }

  @Test(.timeLimit(.minutes(1)))
  func signOutDoesNotWaitForTheRevocation() async throws {
    try vault.save(old)
    api.holdLogout = true
    let session = session()
    await session.signOut()
    #expect(store.items.isEmpty)
    #expect(await session.isSignedIn == false)
    try await waitFor { api.logouts.count == 1 }
    api.releaseLogouts()
  }

  @Test func signingOutDuringARenewalKeepsTheVaultEmpty() async throws {
    try vault.save(old)
    api.refreshAnswers = [.renewed(new)]
    api.holdRefresh = true
    let session = session()
    let renewing = Task { await session.renew() }
    try await waitFor { api.waiting == 1 }
    await session.signOut()
    api.release()
    #expect(await renewing.value == .signedOut)
    #expect(try vault.tokens() == nil)
    #expect(try vault.pendingRefreshKey() == nil)
  }

  @Test func signingInDuringARenewalKeepsTheNewAccount() async throws {
    try vault.save(old)
    api.refreshAnswers = [.renewed(new)]
    api.loginResult = .success(AppTokens(accessToken: "b1", refreshToken: "s1"))
    api.holdRefresh = true
    let session = session()
    let renewing = Task { await session.renew() }
    try await waitFor { api.waiting == 1 }
    try await session.signIn(email: "other", password: "p")
    api.release()
    _ = await renewing.value
    #expect(try vault.tokens() == AppTokens(accessToken: "b1", refreshToken: "s1"))
  }

  @Test func aTicketFromBeforeASignOutIsNotHandedOut() async throws {
    try vault.save(old)
    api.ticketAnswers = [.failure(.rejected(status: 401, code: "UNAUTHORIZED"))]
    api.refreshAnswers = [.renewed(new)]
    api.holdRefresh = true
    let session = session()
    let ticket = Task { await session.webTicket() }
    try await waitFor { api.waiting == 1 }
    await session.signOut()
    api.release()
    #expect(await ticket.value == .signedOut)
    #expect(api.tickets == ["a1"])
  }

  static func token(exp: Double?) -> String {
    let claims = exp.map { #"{"sub":"u","exp":\#(Int($0))}"# } ?? #"{"sub":"u"}"#
    let payload = Data(claims.utf8).base64EncodedString()
      .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    return "header.\(payload).signature"
  }

  @Test func readsTheAccessTokenExpiry() {
    #expect(AccountSession.expiry(ofAccessToken: Self.token(exp: 1_700_000_000)) == Date(timeIntervalSince1970: 1_700_000_000))
    #expect(AccountSession.expiry(ofAccessToken: Self.token(exp: nil)) == nil)
    #expect(AccountSession.expiry(ofAccessToken: "not-a-jwt") == nil)
    #expect(AccountSession.expiry(ofAccessToken: "a.%%%.c") == nil)
  }

  @Test func leavesAFreshAccessTokenAlone() async throws {
    let now = Date(timeIntervalSince1970: 1_000_000)
    try vault.save(AppTokens(accessToken: Self.token(exp: 1_000_000 + 61), refreshToken: "r1"))
    #expect(await session().renewIfExpiring(now: now) == nil)
    #expect(api.refreshes.isEmpty)
  }

  @Test(arguments: [1_000_000.0 + 60, 1_000_000.0 - 1, nil])
  func renewsAnAccessTokenThatIsEndingOrUnreadable(exp: Double?) async throws {
    let now = Date(timeIntervalSince1970: 1_000_000)
    try vault.save(AppTokens(accessToken: Self.token(exp: exp), refreshToken: "r1"))
    api.refreshAnswers = [.renewed(new)]
    #expect(await session().renewIfExpiring(now: now) == .renewed)
    #expect(api.refreshes.count == 1)
  }

  @Test func doesNotRenewWithoutTokens() async {
    #expect(await session().renewIfExpiring(now: Date()) == nil)
    #expect(api.refreshes.isEmpty)
  }

  @Test func aRandomKeyHasTheRefreshKeyShape() {
    let key = AccountSession.randomRefreshKey()
    #expect(key.count == 64)
    #expect(key.allSatisfy { $0.isHexDigit && !$0.isUppercase })
    #expect(key != AccountSession.randomRefreshKey())
  }
}

final class Flag: @unchecked Sendable {
  private let lock = NSLock()
  private var stored = false
  var value: Bool { lock.withLock { stored } }
  func set(_ value: Bool) { lock.withLock { stored = value } }
}

actor Pauses {
  private(set) var first: Duration?
  func wait(_ duration: Duration) async {
    if first == nil { first = duration }
    try? await Task.sleep(for: duration)
  }
}

final class KeySupply: @unchecked Sendable {
  private var keys: [String]
  private let lock = NSLock()
  init(_ keys: [String]) { self.keys = keys }
  func next() -> String { lock.withLock { keys.removeFirst() } }
}

func waitFor(_ condition: () -> Bool) async throws {
  let deadline = ContinuousClock.now + .seconds(5)
  while !condition() {
    try #require(ContinuousClock.now < deadline)
    try await Task.sleep(for: .milliseconds(5))
  }
}

struct AccountActionTests {
  let api = FakeAccountService()
  let store = MemoryStore()
  let vault: TokenVault
  let old = AppTokens(accessToken: "a1", refreshToken: "r1")
  let renewed = AppTokens(accessToken: "a2", refreshToken: "r2")
  let changed = AppTokens(accessToken: "a3", refreshToken: "r3")

  init() {
    vault = TokenVault(store: store, defaults: UserDefaults(suiteName: "AccountActionTests.\(UUID().uuidString)")!)
  }

  func session() -> AccountSession {
    let supply = KeySupply(["key-1", "key-2"])
    return AccountSession(api: api, vault: vault, pause: { _ in }, newRefreshKey: { supply.next() })
  }

  @Test func changingThePasswordKeepsTheNewTokensAndDropsAnOldKey() async throws {
    try vault.save(old)
    try vault.savePendingRefreshKey("stale")
    api.changeAnswers = [.success(changed)]
    try await session().changePassword(current: "old-pass", new: "new-pass-1")
    #expect(api.changes.map(\.0) == ["a1"])
    #expect(api.changes.map(\.1) == ["old-pass"])
    #expect(api.changes.map(\.2) == ["new-pass-1"])
    #expect(try vault.tokens() == changed)
    #expect(try vault.pendingRefreshKey() == nil)
  }

  @Test func aRejectedChangeKeepsTheTokens() async throws {
    try vault.save(old)
    api.changeAnswers = [.failure(.rejected(status: 403, code: "INVALID_PASSWORD"))]
    await #expect(throws: AccountAPIError.rejected(status: 403, code: "INVALID_PASSWORD")) {
      try await session().changePassword(current: "wrong", new: "new-pass-1")
    }
    #expect(try vault.tokens() == old)
  }

  @Test func anExpiredAccessTokenIsRenewedAndTheChangeIsSentOnceMore() async throws {
    try vault.save(old)
    api.refreshAnswers = [.renewed(renewed)]
    api.changeAnswers = [.failure(.rejected(status: 401, code: "UNAUTHORIZED")), .success(changed)]
    try await session().changePassword(current: "old-pass", new: "new-pass-1")
    #expect(api.changes.map(\.0) == ["a1", "a2"])
    #expect(try vault.tokens() == changed)
  }

  @Test func aRenewalThatSignsOutEndsTheChange() async throws {
    try vault.save(old)
    api.refreshAnswers = [.signedOut]
    api.changeAnswers = [.failure(.rejected(status: 401, code: "UNAUTHORIZED"))]
    await #expect(throws: AccountActionError.signedOut) {
      try await session().changePassword(current: "old-pass", new: "new-pass-1")
    }
    #expect(try vault.tokens() == nil)
    #expect(api.changes.count == 1)
  }

  @Test func aRenewalThatSignsOutEndsTheDeletion() async throws {
    try vault.save(old)
    api.refreshAnswers = [.signedOut]
    api.deleteAnswers = [.failure(.rejected(status: 401, code: "UNAUTHORIZED"))]
    await #expect(throws: AccountActionError.signedOut) { try await session().deleteAccount(password: "pass") }
    #expect(try vault.tokens() == nil)
    #expect(api.deletions.count == 1)
  }

  @Test func aSecond401AfterTheRenewalIsUnavailable() async throws {
    try vault.save(old)
    api.refreshAnswers = [.renewed(renewed)]
    api.changeAnswers = [.failure(.rejected(status: 401, code: "UNAUTHORIZED")), .failure(.rejected(status: 401, code: "UNAUTHORIZED"))]
    await #expect(throws: AccountAPIError.unavailable) {
      try await session().changePassword(current: "old-pass", new: "new-pass-1")
    }
    #expect(api.changes.map(\.0) == ["a1", "a2"])
    #expect(try vault.tokens() == renewed)
  }

  @Test func aSignInDuringTheFirstRequestSkipsTheRenewal() async throws {
    try vault.save(old)
    api.holdChange = true
    api.changeAnswers = [.failure(.rejected(status: 401, code: "UNAUTHORIZED"))]
    api.loginResult = .success(AppTokens(accessToken: "b1", refreshToken: "s1"))
    let session = session()
    let changing = Task { try await session.changePassword(current: "old-pass", new: "new-pass-1") }
    try await waitFor { api.changeWaiting == 1 }
    try await session.signIn(email: "other@example.com", password: "p")
    api.releaseChanges()
    await #expect(throws: AccountActionError.signedOut) { try await changing.value }
    #expect(api.refreshes.isEmpty)
    #expect(try vault.tokens() == AppTokens(accessToken: "b1", refreshToken: "s1"))
  }

  @Test func aSignInDuringTheRenewalStopsTheRetry() async throws {
    try vault.save(old)
    api.holdRefresh = true
    api.refreshAnswers = [.renewed(renewed)]
    api.changeAnswers = [.failure(.rejected(status: 401, code: "UNAUTHORIZED")), .success(changed)]
    api.loginResult = .success(AppTokens(accessToken: "b1", refreshToken: "s1"))
    let session = session()
    let changing = Task { try await session.changePassword(current: "old-pass", new: "new-pass-1") }
    try await waitFor { api.waiting == 1 }
    try await session.signIn(email: "other@example.com", password: "p")
    api.release()
    await #expect(throws: AccountActionError.signedOut) { try await changing.value }
    #expect(api.changes.map(\.0) == ["a1"])
    #expect(try vault.tokens() == AppTokens(accessToken: "b1", refreshToken: "s1"))
  }

  @Test func aRenewalThatEndsAfterTheDeletionCannotBringTheTokensBack() async throws {
    try vault.save(old)
    api.holdRefresh = true
    api.refreshAnswers = [.renewed(renewed)]
    api.deleteAnswers = [.success(())]
    let session = session()
    let renewing = Task { await session.renew() }
    try await waitFor { api.waiting == 1 }
    try await session.deleteAccount(password: "pass")
    api.release()
    _ = await renewing.value
    #expect(try vault.tokens() == nil)
    #expect(await !session.isSignedIn)
  }

  @Test func aSignInDuringTheDeletionKeepsTheNewAccount() async throws {
    try vault.save(old)
    api.holdDelete = true
    api.deleteAnswers = [.success(())]
    api.loginResult = .success(AppTokens(accessToken: "b1", refreshToken: "s1"))
    let session = session()
    let deleting = Task { try await session.deleteAccount(password: "pass") }
    try await waitFor { api.deleteWaiting == 1 }
    try await session.signIn(email: "other@example.com", password: "p")
    api.releaseDeletions()
    try await deleting.value
    #expect(try vault.tokens() == AppTokens(accessToken: "b1", refreshToken: "s1"))
  }

  @Test func aRenewalThatCannotReachTheServerIsUnavailable() async throws {
    try vault.save(old)
    api.refreshAnswers = [.unavailable]
    api.deleteAnswers = [.failure(.rejected(status: 401, code: "UNAUTHORIZED"))]
    await #expect(throws: AccountAPIError.unavailable) { try await session().deleteAccount(password: "pass") }
    #expect(try vault.tokens() == old)
  }

  @Test func aSignOutDuringTheChangeDropsTheNewTokens() async throws {
    try vault.save(old)
    api.holdChange = true
    api.changeAnswers = [.success(changed)]
    let session = session()
    let changing = Task { try await session.changePassword(current: "old-pass", new: "new-pass-1") }
    try await waitFor { api.changeWaiting == 1 }
    await session.signOut()
    api.releaseChanges()
    await #expect(throws: AccountActionError.signedOut) { try await changing.value }
    #expect(try vault.tokens() == nil)
    try await waitFor { api.logouts.count == 2 }
    #expect(Set(api.logouts.map { "\($0.0) \($0.1)" }) == ["a1 r1", "a3 r3"])
  }

  @Test func aRenewalThatEndsAfterTheChangeCannotUndoIt() async throws {
    try vault.save(old)
    api.holdRefresh = true
    api.refreshAnswers = [.signedOut]
    api.changeAnswers = [.success(changed)]
    let session = session()
    let renewing = Task { await session.renew() }
    try await waitFor { api.waiting == 1 }
    try await session.changePassword(current: "old-pass", new: "new-pass-1")
    api.release()
    #expect(await renewing.value == .renewed)
    #expect(try vault.tokens() == changed)
  }

  @Test func deletingTheAccountForgetsTheTokensWithoutALogout() async throws {
    try vault.save(old)
    try vault.savePendingRefreshKey("stale")
    api.deleteAnswers = [.success(())]
    let session = session()
    try await session.deleteAccount(password: "pass")
    #expect(api.deletions.map(\.0) == ["a1"])
    #expect(api.deletions.map(\.1) == ["pass"])
    #expect(store.items.isEmpty)
    #expect(api.logouts.isEmpty)
    #expect(await !session.isSignedIn)
  }

  @Test func aRejectedDeletionKeepsTheTokens() async throws {
    try vault.save(old)
    api.deleteAnswers = [.failure(.rejected(status: 429, code: "RATE_LIMITED"))]
    await #expect(throws: AccountAPIError.rejected(status: 429, code: "RATE_LIMITED")) {
      try await session().deleteAccount(password: "pass")
    }
    #expect(try vault.tokens() == old)
  }

  @Test func anActionWithoutTokensIsSignedOut() async throws {
    await #expect(throws: AccountActionError.signedOut) { try await session().deleteAccount(password: "pass") }
    #expect(api.deletions.isEmpty)
  }
}

final class SessionBox: @unchecked Sendable {
  var session: AccountSession?
}
