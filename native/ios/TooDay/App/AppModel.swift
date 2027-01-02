import Combine
import Foundation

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
  }

  enum Renewal: String, Encodable {
    case renewed
    case signedOut = "signed-out"
  }

  static let renewCooldown: TimeInterval = 60

  @Published private(set) var screen: Screen = .starting {
    didSet { if blocked, screen != .updateRequired { screen = .updateRequired } }
  }
  private var blocked = false
  private var starting = false
  let login: LoginModel
  let registration: SignUpModel
  private let account: Account
  private let now: () -> Date
  private var renewing: Task<Renewal, Error>?
  private var lastRenewal: Date?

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

  func endSession() async {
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
      }
    )
  }
}

struct EmptyParams: Decodable {}

struct StatusResult: Encodable {
  let status: String
}
