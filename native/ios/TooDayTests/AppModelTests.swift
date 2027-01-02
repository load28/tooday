import Foundation
import Testing

@testable import TooDay

@MainActor
struct AppModelTests {
  init(probe: Probe = Probe()) {
    self.probe = probe
  }

  final class Probe {
    var signedIn = false
    var forgot = 0
    var ticket: WebTicketResult = .ticket("ticket")
    var opens: [String] = []
    var opened = true
    var forgetFails = false
    var signOuts = 0
    var ticketGate: CheckedContinuation<Void, Never>?
    var ticketGates: [CheckedContinuation<Void, Never>] = []
    var holdTicket = false
    var tickets = 0
    var openGate: CheckedContinuation<Void, Never>?
    var renewal: SessionRenewal?
    var renewals = 0
    var tooOld = false
    var holdSignedIn = false
    var signedInGate: CheckedContinuation<Void, Never>?
    var holdOpen = false
    var screens: [AppModel.Screen] = []
  }

  let probe: Probe

  func model(now: @escaping () -> Date = Date.init) -> AppModel {
    let probe = self.probe
    var made: AppModel?
    let model = AppModel(
      account: .init(
        forgetIfFreshInstall: {
          probe.forgot += 1
          if probe.forgetFails { throw KeychainError(status: -34018) }
        },
        isSignedIn: {
          if probe.holdSignedIn { await withCheckedContinuation { probe.signedInGate = $0 } }
          return probe.signedIn
        },
        signIn: { _, _ in probe.signedIn = true },
        signUp: { _ in probe.signedIn = true },
        webTicket: {
          if let made { probe.screens.append(made.screen) }
          probe.tickets += 1
          if probe.holdTicket {
            await withCheckedContinuation {
              probe.ticketGate = $0
              probe.ticketGates.append($0)
            }
          }
          return probe.ticket
        },
        openWebSession: { ticket in
          if let made { probe.screens.append(made.screen) }
          if probe.holdOpen { await withCheckedContinuation { probe.openGate = $0 } }
          probe.opens.append(ticket)
          return probe.opened
        },
        signOut: { probe.signOuts += 1 },
        renewIfExpiring: {
          probe.renewals += 1
          return probe.renewal
        },
        isTooOld: { probe.tooOld }
      ), now: now)
    made = model
    return model
  }

  @Test func showsTheWebRightAwayWhenSignedIn() async {
    probe.signedIn = true
    let model = model()
    await model.start(protectedDataAvailable: true)
    #expect(model.screen == .web)
    #expect(probe.opens.isEmpty)
  }

  @Test func asksToSignInWhenSignedOut() async {
    let model = model()
    await model.start(protectedDataAvailable: true)
    #expect(model.screen == .signIn)
  }

  @Test func waitsForProtectedDataBeforeTrustingTheTokens() async {
    probe.signedIn = true
    let model = model()
    await model.start(protectedDataAvailable: false)
    #expect(probe.forgot == 0)
    #expect(model.screen == .starting)
    await model.start(protectedDataAvailable: true)
    #expect(probe.forgot == 1)
    #expect(model.screen == .web)
  }

  @Test func asksToSignInWhenLeftoversCannotBeCleared() async {
    probe.signedIn = true
    probe.forgetFails = true
    let model = model()
    await model.start(protectedDataAvailable: true)
    #expect(model.screen == .signIn)
  }

  @Test func startsOnce() async {
    let model = model()
    await model.start(protectedDataAvailable: true)
    await model.start(protectedDataAvailable: true)
    #expect(probe.forgot == 1)
  }

  @Test func opensTheWebWithATicketAfterSigningIn() async {
    let model = model()
    await model.start(protectedDataAvailable: true)
    model.login.email = "one@example.com"
    model.login.password = "secret"
    #expect(await model.login.submit())
    await model.signedIn()
    #expect(probe.opens == ["ticket"])
    #expect(probe.screens == [.openingWeb, .openingWeb])
    #expect(model.screen == .web)
  }

  @Test func goesBackToSignInWhenTheTicketSaysSignedOut() async {
    probe.ticket = .signedOut
    let model = model()
    await model.signedIn()
    #expect(model.screen == .signIn)
    #expect(probe.opens.isEmpty)
  }

  @Test func offersARetryWhenTheTicketIsUnavailable() async {
    probe.ticket = .unavailable
    let model = model()
    await model.signedIn()
    #expect(model.screen == .failed)
    probe.ticket = .ticket("again")
    await model.retry()
    #expect(probe.opens == ["again"])
    #expect(model.screen == .web)
  }

  @Test func offersARetryWhenTheWebSessionIsNotMade() async {
    probe.opened = false
    let model = model()
    await model.signedIn()
    #expect(model.screen == .failed)
  }

  @Test func switchesBetweenSignInAndSignUp() async {
    let model = model()
    await model.start(protectedDataAvailable: true)
    model.showSignUp()
    #expect(model.screen == .signUp)
    model.showSignIn()
    #expect(model.screen == .signIn)
  }

  @Test func switchesOnlyFromTheMatchingScreen() async {
    probe.signedIn = true
    let model = model()
    await model.start(protectedDataAvailable: true)
    model.showSignUp()
    #expect(model.screen == .web)
    model.showSignIn()
    #expect(model.screen == .web)
  }

  @Test func opensTheWebAfterSigningUp() async {
    let model = model()
    await model.start(protectedDataAvailable: true)
    model.showSignUp()
    model.registration.name = "하나"
    model.registration.email = "one@example.com"
    model.registration.password = "password-1"
    #expect(await model.registration.submit())
    await model.signedIn()
    #expect(model.screen == .web)
  }

  @Test func retriesOnlyAfterAFailure() async {
    let model = model()
    await model.start(protectedDataAvailable: true)
    await model.retry()
    #expect(model.screen == .signIn)
    #expect(probe.opens.isEmpty)
  }
}

@MainActor
struct AppModelBridgeTests {
  final class Clock {
    var now = Date(timeIntervalSince1970: 1_000)
  }

  let probe = AppModelTests.Probe()
  let clock = Clock()

  func onWeb() async -> AppModel {
    probe.signedIn = true
    let model = AppModelTests(probe: probe).model { [clock] in clock.now }
    await model.start(protectedDataAvailable: true)
    return model
  }

  @Test func renewsTheWebSessionWithAFreshTicket() async throws {
    let model = await onWeb()
    #expect(try await model.renewWebSession() == .renewed)
    #expect(probe.opens == ["ticket"])
    #expect(model.screen == .web)
  }

  @Test func saysSignedOutAndShowsTheLoginWhenTheAppSessionIsGone() async throws {
    let model = await onWeb()
    probe.ticket = .signedOut
    #expect(try await model.renewWebSession() == .signedOut)
    #expect(model.screen == .signIn)
    #expect(probe.opens.isEmpty)
  }

  @Test func failsWhenNoTicketOrNoSession() async throws {
    let model = await onWeb()
    probe.ticket = .unavailable
    await #expect(throws: BridgeErrorCode.unavailable) { try await model.renewWebSession() }
    probe.ticket = .ticket("ticket")
    probe.opened = false
    await #expect(throws: BridgeErrorCode.unavailable) { try await model.renewWebSession() }
    #expect(model.screen == .web)
  }

  @Test func refusesToRenewAgainWithinAMinute() async throws {
    let model = await onWeb()
    #expect(try await model.renewWebSession() == .renewed)
    clock.now += 59
    await #expect(throws: BridgeErrorCode.unavailable) { try await model.renewWebSession() }
    clock.now += 2
    #expect(try await model.renewWebSession() == .renewed)
    #expect(probe.opens.count == 2)
  }

  @Test func refusesWhenTheWebIsNotShown() async throws {
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    await #expect(throws: BridgeErrorCode.unavailable) { try await model.renewWebSession() }
    #expect(probe.tickets == 0)
  }

  @Test(.timeLimit(.minutes(1))) func concurrentRenewalsShareOneTicket() async throws {
    let model = await onWeb()
    probe.holdTicket = true
    async let first = model.renewWebSession()
    async let second = model.renewWebSession()
    try await waitUntil { probe.ticketGate != nil }
    for _ in 0..<10 { await Task.yield() }
    probe.holdTicket = false
    probe.ticketGates.forEach { $0.resume() }
    #expect(try await first == .renewed)
    #expect(try await second == .renewed)
    #expect(probe.tickets == 1)
  }

  @Test func endingTheSessionSignsOutAndShowsTheLogin() async throws {
    let model = await onWeb()
    await model.endSession()
    #expect(probe.signOuts == 1)
    #expect(model.screen == .signIn)
  }

  @Test func anEndDuringARenewalWinsOverTheRenewal() async throws {
    let model = await onWeb()
    probe.holdTicket = true
    async let renewal = model.renewWebSession()
    try await waitUntil { probe.ticketGate != nil }
    await model.endSession()
    probe.ticketGate?.resume()
    #expect(try await renewal == .signedOut)
    #expect(probe.opens.isEmpty)
    #expect(model.screen == .signIn)
  }

  @Test func anEndWhileTheWebSessionOpensWinsOverTheRenewal() async throws {
    let model = await onWeb()
    probe.holdOpen = true
    async let renewal = model.renewWebSession()
    try await waitUntil { probe.openGate != nil }
    await model.endSession()
    probe.openGate?.resume()
    #expect(try await renewal == .signedOut)
    #expect(model.screen == .signIn)
  }

  @Test func aFailedRenewalDoesNotStartTheCooldown() async throws {
    let model = await onWeb()
    probe.opened = false
    await #expect(throws: BridgeErrorCode.unavailable) { try await model.renewWebSession() }
    probe.opened = true
    #expect(try await model.renewWebSession() == .renewed)
  }

  @Test func theBridgeAdvertisesAndAnswersBothMethods() async throws {
    let model = await onWeb()
    let dispatcher = Dispatcher(handlers: model.bridgeHandlers)
    let initialize = try #require(try await dispatcher.answer(to: try JSONValue(text: BridgeText.initialize(id: "1"))))
    let capabilities = try #require(initialize.object?["result"]?.object?["capabilities"])
    #expect(try capabilities.text == #"["session.renew","session.end"]"#)
    let renewed = try #require(try await dispatcher.answer(to: try JSONValue(text: BridgeText.request("session.renew", id: "2"))))
    #expect(try renewed.object?["result"]?.text == #"{"status":"renewed"}"#)
    let ended = try #require(try await dispatcher.answer(to: try JSONValue(text: BridgeText.request("session.end", id: "3"))))
    #expect(try ended.object?["result"]?.text == #"{"status":"ended"}"#)
    #expect(model.screen == .signIn)
  }
}

@MainActor
struct AppModelForegroundTests {
  let probe = AppModelTests.Probe()

  @Test func checksTheAppSessionRightAfterALaunchIntoTheWeb() async {
    probe.signedIn = true
    probe.renewal = .renewed
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    #expect(probe.renewals == 1)
    #expect(model.screen == .web)
  }

  @Test func showsTheLoginWhenTheAppSessionEndedBeforeTheLaunch() async {
    probe.signedIn = true
    probe.renewal = .signedOut
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    #expect(model.screen == .signIn)
  }

  @Test func renewsTheAppSessionWhenComingBackToTheWeb() async {
    probe.signedIn = true
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    probe.renewal = .renewed
    await model.cameToForeground()
    #expect(probe.renewals == 2)
    #expect(model.screen == .web)
  }

  @Test func showsTheLoginFromTheFailureScreenWhenTheAppSessionHasEnded() async {
    probe.ticket = .unavailable
    let model = AppModelTests(probe: probe).model()
    await model.signedIn()
    #expect(model.screen == .failed)
    probe.renewal = .signedOut
    await model.cameToForeground()
    #expect(model.screen == .signIn)
  }

  @Test func showsTheLoginWhenTheAppSessionHasEnded() async {
    probe.signedIn = true
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    probe.renewal = .signedOut
    await model.cameToForeground()
    #expect(model.screen == .signIn)
  }

  @Test func keepsTheWebWhenTheRenewalCannotBeDecided() async {
    probe.signedIn = true
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    probe.renewal = .unavailable
    await model.cameToForeground()
    #expect(model.screen == .web)
  }

  @Test func doesNothingBeforeTheWebIsShown() async {
    let model = AppModelTests(probe: probe).model()
    await model.cameToForeground()
    await model.start(protectedDataAvailable: true)
    await model.cameToForeground()
    #expect(probe.renewals == 0)
    #expect(model.screen == .signIn)
  }
}

@MainActor
struct AppModelVersionTests {
  let probe = AppModelTests.Probe()

  @Test func blocksATooOldAppWhateverItWasShowing() async {
    probe.signedIn = true
    probe.tooOld = true
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    await model.checkVersion()
    #expect(model.screen == .updateRequired)
  }

  @Test(arguments: [false, true])
  func staysBlockedWhenTheStartFinishesAfterTheCheck(signedIn: Bool) async throws {
    probe.signedIn = signedIn
    probe.holdSignedIn = true
    probe.tooOld = true
    let model = AppModelTests(probe: probe).model()
    async let starting: Void = model.start(protectedDataAvailable: true)
    try await waitUntil { probe.signedInGate != nil }
    await model.checkVersion()
    probe.signedInGate?.resume()
    await starting
    #expect(model.screen == .updateRequired)
  }

  @Test func staysBlockedWhenAWebOpeningInFlightFails() async throws {
    probe.ticket = .unavailable
    probe.holdTicket = true
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    async let opening: Void = model.signedIn()
    try await waitUntil { probe.ticketGate != nil }
    probe.tooOld = true
    await model.checkVersion()
    probe.ticketGate?.resume()
    await opening
    #expect(probe.tickets == 1)
    #expect(model.screen == .updateRequired)
  }

  @Test func asksForNoTicketOnceBlocked() async {
    probe.tooOld = true
    let model = AppModelTests(probe: probe).model()
    await model.checkVersion()
    await model.signedIn()
    #expect(probe.opens.isEmpty)
    #expect(probe.screens.isEmpty)
    #expect(model.screen == .updateRequired)
  }

  @Test func theScreenCannotLeaveTheUpdateEvenFromAnUnguardedPath() async throws {
    probe.signedIn = true
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    probe.tooOld = true
    await model.checkVersion()
    await model.endSession()
    #expect(model.screen == .updateRequired)
  }

  @Test func letsACurrentAppThrough() async {
    let model = AppModelTests(probe: probe).model()
    await model.checkVersion()
    await model.start(protectedDataAvailable: true)
    #expect(model.screen == .signIn)
  }
}

struct AppVersionTests {
  @Test(arguments: [
    ("0.1.0", "0.2.0", true),
    ("0.1.0", "0.1.0", false),
    ("0.2.0", "0.1.0", false),
    ("9.0.0", "10.0.0", true),
    ("10.0.0", "9.99.99", false),
    ("1.2.3", "1.10.0", true),
    ("1.0.0", "10000.0.0", true),
    ("99999.0.0", "10000.0.0", false),
  ])
  func comparesEachPartAsANumber(running: String, minimum: String, tooOld: Bool) {
    #expect(AppVersion.isTooOld(running: running, minimum: minimum) == tooOld)
  }

  @Test(arguments: [
    (Optional<String>.none, Optional("1.0.0")),
    (Optional("1.0.0"), Optional<String>.none),
    (Optional("1.0"), Optional("2.0.0")),
    (Optional("1.0.0"), Optional("2.0.x")),
    (Optional("1.0.0"), Optional("123456.0.0")),
    (Optional("1.0.0"), Optional("2..0")),
  ])
  func neverBlocksWhenAVersionCannotBeRead(running: String?, minimum: String?) {
    #expect(AppVersion.isTooOld(running: running, minimum: minimum) == false)
  }
}
