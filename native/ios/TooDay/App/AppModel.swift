import Combine
import Foundation

@MainActor
final class AppModel: ObservableObject {
  enum Screen: Equatable {
    case starting
    case signIn
    case openingWeb
    case web
    case failed
  }

  struct Account {
    var forgetIfFreshInstall: () throws -> Void
    var isSignedIn: () async -> Bool
    var signIn: (String, String) async throws -> Void
    var webTicket: () async -> WebTicketResult
    var openWebSession: (String) async -> Bool
  }

  @Published private(set) var screen: Screen = .starting
  private var starting = false
  let login: LoginModel
  private let account: Account

  init(account: Account) {
    self.account = account
    login = LoginModel(signIn: account.signIn)
  }

  func start(protectedDataAvailable: Bool) async {
    guard screen == .starting, protectedDataAvailable, !starting else { return }
    starting = true
    defer { starting = false }
    do {
      try account.forgetIfFreshInstall()
    } catch {
      screen = .signIn
      return
    }
    screen = await account.isSignedIn() ? .web : .signIn
  }

  func signedIn() async {
    await openWeb()
  }

  func retry() async {
    guard screen == .failed else { return }
    await openWeb()
  }

  private func openWeb() async {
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
    let session = AccountSession(api: AccountAPI(bffOrigin: bffOrigin, http: URLSessionHTTPClient()), vault: vault)
    let opener = WebSessionOpener(bffOrigin: bffOrigin)
    return Self(
      forgetIfFreshInstall: { try vault.forgetIfFreshInstall() },
      isSignedIn: { await session.isSignedIn },
      signIn: { try await session.signIn(email: $0, password: $1) },
      webTicket: { await session.webTicket() },
      openWebSession: { ticket in await opener?.open(ticket: ticket) ?? false }
    )
  }
}
