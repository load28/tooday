import Combine
import Foundation
import WebKit

@MainActor
final class AppModel: ObservableObject {
  enum Screen: Equatable {
    case starting
    case signIn
    case signUp
    case openingWeb
    case web
    case failed
    case updateRequired
  }

  struct Account {
    var forgetIfFreshInstall: () throws -> Void
    var isSignedIn: () async -> Bool
    var signIn: (String, String) async throws -> Void
    var signUp: (SignUpRequest) async throws -> Void
    var webTicket: () async -> WebTicketResult
    var openWebSession: (String) async -> Bool
    var signOut: () async -> Void
    var renewIfExpiring: () async -> SessionRenewal?
    var isTooOld: () async -> Bool
    var changePassword: (String, String) async throws -> Void
    var deleteAccount: (String) async throws -> Void
    var clearWebData: () async -> Void
  }

  enum AccountScreen: String, Decodable, Identifiable {
    case changePassword = "change-password"
    case deleteAccount = "delete-account"

    var id: Self { self }
  }

  enum AccountOutcome: String {
    case completed
    case cancelled
  }

  struct AccountParams: Decodable {
    let screen: AccountScreen
  }

  enum Renewal: String, Encodable {
    case renewed
    case signedOut = "signed-out"
  }

  static let renewCooldown: TimeInterval = 60
  static let crashWindow: TimeInterval = 60

  @Published private(set) var screen: Screen = .starting {
    didSet {
      if blocked, screen != .updateRequired { screen = .updateRequired }
      if screen != .web, accountAnswer != nil { finishAccount(.cancelled) }
      if screen == .web || screen == .openingWeb, oldValue != screen { webOpens += 1 }
    }
  }
  private var blocked = false
  private var starting = false
  let login: LoginModel
  let registration: SignUpModel
  private let account: Account
  private let now: () -> Date
  private var renewing: Task<Renewal, Error>?
  private var lastRenewal: Date?
  @Published private(set) var accountScreen: AccountScreen?
  @Published private(set) var accountBusy = false
  private(set) var changePassword: ChangePasswordModel?
  private(set) var deleteAccount: DeleteAccountModel?
  private var accountAnswer: CheckedContinuation<AccountOutcome, Never>?
  private var accountRun = 0
  private var webOpens = 0
  private var lastCrash: Date?

  init(account: Account, now: @escaping () -> Date = Date.init) {
    self.account = account
    self.now = now
    login = LoginModel(signIn: account.signIn)
    registration = SignUpModel(signUp: account.signUp)
  }

  var bridgeHandlers: [BridgeHandler] {
    [
      BridgeHandler("session.renew") { [weak self] (_: EmptyParams) in
        guard let self else { throw BridgeErrorCode.unavailable }
        return StatusResult(status: try await self.renewWebSession().rawValue)
      },
      BridgeHandler("session.end") { [weak self] (_: EmptyParams) in
        await self?.endSession()
        return StatusResult(status: "ended")
      },
      BridgeHandler("account.open") { [weak self] (params: AccountParams) in
        guard let self else { throw BridgeErrorCode.unavailable }
        return StatusResult(status: try await self.openAccount(params.screen).rawValue)
      },
    ]
  }

  func cameToForeground() async {
    guard screen == .web || screen == .failed else { return }
    if await account.renewIfExpiring() == .signedOut, screen == .web || screen == .failed {
      screen = .signIn
    }
  }

  func renewWebSession() async throws -> Renewal {
    if let renewing { return try await renewing.value }
    let task = Task { try await self.renewOnce() }
    renewing = task
    defer { renewing = nil }
    return try await task.value
  }

  func openAccount(_ screen: AccountScreen) async throws -> AccountOutcome {
    guard self.screen == .web else { throw BridgeErrorCode.unavailable }
    guard accountAnswer == nil else { throw BridgeErrorCode.busy }
    let account = self.account
    switch screen {
    case .changePassword: changePassword = ChangePasswordModel(change: account.changePassword)
    case .deleteAccount: deleteAccount = DeleteAccountModel(delete: account.deleteAccount)
    }
    accountRun += 1
    accountScreen = screen
    return await withCheckedContinuation { accountAnswer = $0 }
  }

  func cancelAccount() {
    guard !accountBusy else { return }
    finishAccount(.cancelled)
  }

  func submitChangePassword() async {
    guard accountScreen == .changePassword, !accountBusy, let form = changePassword else { return }
    let run = accountRun
    accountBusy = true
    let result = await form.submit()
    guard run == accountRun else { return }
    switch result {
    case .stay:
      accountBusy = false
    case .signedOut:
      finishAccount(.cancelled)
      screen = .signIn
    case .done:
      guard screen == .web else { return finishAccount(.cancelled) }
      let ticket = await account.webTicket()
      guard run == accountRun else { return }
      switch ticket {
      case .signedOut:
        finishAccount(.cancelled)
        screen = .signIn
        return
      case .unavailable:
        break
      case .ticket(let ticket):
        let opened = await account.openWebSession(ticket)
        guard run == accountRun else { return }
        if opened { lastRenewal = now() }
      }
      finishAccount(.completed)
    }
  }

  func submitDeleteAccount() async {
    guard accountScreen == .deleteAccount, !accountBusy, let form = deleteAccount else { return }
    let run = accountRun
    let opens = webOpens
    accountBusy = true
    let result = await form.submit()
    guard run == accountRun else {
      if result == .done, webOpens == opens { await account.clearWebData() }
      return
    }
    switch result {
    case .stay:
      accountBusy = false
    case .signedOut:
      finishAccount(.cancelled)
      screen = .signIn
    case .done:
      await account.clearWebData()
      guard run == accountRun else { return }
      finishAccount(.completed)
      lastRenewal = nil
      screen = .signIn
    }
  }

  private func finishAccount(_ outcome: AccountOutcome) {
    accountRun += 1
    accountBusy = false
    accountScreen = nil
    changePassword = nil
    deleteAccount = nil
    let answer = accountAnswer
    accountAnswer = nil
    answer?.resume(returning: outcome)
  }

  func endSession() async {
    finishAccount(.cancelled)
    renewing?.cancel()
    await account.signOut()
    lastRenewal = nil
    screen = .signIn
  }

  private func renewOnce() async throws -> Renewal {
    guard screen == .web else { throw BridgeErrorCode.unavailable }
    if let lastRenewal, now().timeIntervalSince(lastRenewal) < Self.renewCooldown { throw BridgeErrorCode.unavailable }
    switch await account.webTicket() {
    case .signedOut:
      screen = .signIn
      return .signedOut
    case .unavailable:
      throw BridgeErrorCode.unavailable
    case .ticket(let ticket):
      guard screen == .web else { return .signedOut }
      guard await account.openWebSession(ticket), screen == .web else {
        if screen != .web { return .signedOut }
        throw BridgeErrorCode.unavailable
      }
      lastRenewal = now()
      return .renewed
    }
  }

  func checkVersion() async {
    guard !blocked, await account.isTooOld() else { return }
    blocked = true
    screen = .updateRequired
  }

  func start(protectedDataAvailable: Bool) async {
    guard !blocked, screen == .starting, protectedDataAvailable, !starting else { return }
    starting = true
    defer { starting = false }
    do {
      try account.forgetIfFreshInstall()
    } catch {
      screen = .signIn
      return
    }
    screen = await account.isSignedIn() ? .web : .signIn
    await cameToForeground()
  }

  func showSignUp() {
    if screen == .signIn { screen = .signUp }
  }

  func showSignIn() {
    if screen == .signUp { screen = .signIn }
  }

  func signedIn() async {
    await openWeb()
  }

  func webCrashed() -> Bool {
    guard screen == .web else { return false }
    let time = now()
    if let lastCrash, time.timeIntervalSince(lastCrash) < Self.crashWindow {
      self.lastCrash = nil
      screen = .failed
      return false
    }
    lastCrash = time
    if accountAnswer != nil, !accountBusy { finishAccount(.cancelled) }
    return true
  }

  func webFailedToLoad() {
    if screen == .web { screen = .failed }
  }

  func retry() async {
    guard screen == .failed else { return }
    await openWeb()
  }

  private func openWeb() async {
    guard !blocked else { return }
    screen = .openingWeb
    switch await account.webTicket() {
    case .signedOut:
      screen = .signIn
    case .unavailable:
      screen = .failed
    case .ticket(let ticket):
      screen = await account.openWebSession(ticket) ? .web : .failed
    }
  }
}

extension AppModel.Account {
  @MainActor
  static func live(bffOrigin: URL) -> Self {
    let vault = TokenVault(store: KeychainStore(service: "com.example.tooday.account"), defaults: .standard)
    let api = AccountAPI(bffOrigin: bffOrigin, http: URLSessionHTTPClient())
    let session = AccountSession(api: api, vault: vault)
    let opener = WebSessionOpener(bffOrigin: bffOrigin)
    return Self(
      forgetIfFreshInstall: { try vault.forgetIfFreshInstall() },
      isSignedIn: { await session.isSignedIn },
      signIn: { try await session.signIn(email: $0, password: $1) },
      signUp: { try await session.signUp($0) },
      webTicket: { await session.webTicket() },
      openWebSession: { ticket in await opener?.open(ticket: ticket) ?? false },
      signOut: { await session.signOut() },
      renewIfExpiring: { await session.renewIfExpiring(now: Date()) },
      isTooOld: {
        let running = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        return AppVersion.isTooOld(running: running, minimum: await api.minimumIOSVersion())
      },
      changePassword: { try await session.changePassword(current: $0, new: $1) },
      deleteAccount: { try await session.deleteAccount(password: $0) },
      clearWebData: {
        let store = WKWebsiteDataStore.default()
        await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
      }
    )
  }
}

struct EmptyParams: Decodable {}

struct StatusResult: Encodable {
  let status: String
}
