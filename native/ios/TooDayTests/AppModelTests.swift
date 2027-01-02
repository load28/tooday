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
    var changes: [[String]] = []
    var changeError: Error?
    var deletions: [String] = []
    var deleteError: Error?
    var webDataCleared = 0
    var holdAction = false
    var actionGate: CheckedContinuation<Void, Never>?
    var holdClear = false
    var clearGate: CheckedContinuation<Void, Never>?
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
        isTooOld: { probe.tooOld },
        changePassword: { current, new in
          probe.changes.append([current, new])
          if probe.holdAction { await withCheckedContinuation { probe.actionGate = $0 } }
          if let error = probe.changeError { throw error }
        },
        deleteAccount: { password in
          probe.deletions.append(password)
          if probe.holdAction { await withCheckedContinuation { probe.actionGate = $0 } }
          if let error = probe.deleteError { throw error }
        },
        clearWebData: {
          if probe.holdClear { await withCheckedContinuation { probe.clearGate = $0 } }
          probe.webDataCleared += 1
        }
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
    #expect(try capabilities.text == #"["session.renew","session.end","account.open"]"#)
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

@MainActor
@Suite(.timeLimit(.minutes(1)))
struct AppModelAccountTests {
  let probe = AppModelTests.Probe()

  func onWeb() async -> AppModel {
    probe.signedIn = true
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    return model
  }

  func opened(_ model: AppModel, _ screen: AppModel.AccountScreen) async throws -> Task<AppModel.AccountOutcome, Error> {
    let answer = Task { try await model.openAccount(screen) }
    try await waitUntil { model.accountScreen == screen }
    return answer
  }

  @Test func changingThePasswordReopensTheWebSessionAndCompletes() async throws {
    let model = await onWeb()
    let answer = try await opened(model, .changePassword)
    model.changePassword?.current = "old-pass"
    model.changePassword?.new = "new-pass-1"
    await model.submitChangePassword()
    #expect(try await answer.value == .completed)
    #expect(probe.changes == [["old-pass", "new-pass-1"]])
    #expect(probe.opens == ["ticket"])
    #expect(model.accountScreen == nil)
    #expect(model.changePassword == nil)
    #expect(model.screen == .web)
  }

  @Test func aChangedPasswordCompletesEvenWhenTheWebSessionCannotBeReopened() async throws {
    let model = await onWeb()
    probe.ticket = .unavailable
    let answer = try await opened(model, .changePassword)
    model.changePassword?.current = "old-pass"
    model.changePassword?.new = "new-pass-1"
    await model.submitChangePassword()
    #expect(try await answer.value == .completed)
    #expect(model.screen == .web)
  }

  @Test func aRejectedChangeStaysOpenWithTheMessage() async throws {
    let model = await onWeb()
    probe.changeError = AccountAPIError.rejected(status: 403, code: "INVALID_PASSWORD")
    let answer = try await opened(model, .changePassword)
    model.changePassword?.current = "wrong"
    model.changePassword?.new = "new-pass-1"
    await model.submitChangePassword()
    #expect(model.accountScreen == .changePassword)
    #expect(model.changePassword?.message == .invalidPassword)
    #expect(probe.opens.isEmpty)
    model.cancelAccount()
    #expect(try await answer.value == .cancelled)
  }

  @Test func deletingTheAccountClearsTheWebDataAndShowsTheLogin() async throws {
    let model = await onWeb()
    let answer = try await opened(model, .deleteAccount)
    await model.submitDeleteAccount()
    #expect(probe.deletions.isEmpty)
    model.deleteAccount?.proceed()
    model.deleteAccount?.password = "pass"
    await model.submitDeleteAccount()
    #expect(try await answer.value == .completed)
    #expect(probe.deletions == ["pass"])
    #expect(probe.webDataCleared == 1)
    #expect(model.screen == .signIn)
  }

  @Test func aSignedOutActionCancelsAndShowsTheLogin() async throws {
    let model = await onWeb()
    probe.deleteError = AccountActionError.signedOut
    let answer = try await opened(model, .deleteAccount)
    model.deleteAccount?.proceed()
    model.deleteAccount?.password = "pass"
    await model.submitDeleteAccount()
    #expect(try await answer.value == .cancelled)
    #expect(probe.webDataCleared == 0)
    #expect(model.screen == .signIn)
  }

  @Test func opensOneScreenAtATimeAndOnlyOverTheWeb() async throws {
    let model = await onWeb()
    let answer = try await opened(model, .changePassword)
    await #expect(throws: BridgeErrorCode.busy) { try await model.openAccount(.deleteAccount) }
    #expect(model.accountScreen == .changePassword)
    model.cancelAccount()
    #expect(try await answer.value == .cancelled)
    await model.endSession()
    await #expect(throws: BridgeErrorCode.unavailable) { try await model.openAccount(.changePassword) }
  }

  @Test func leavingTheWebCancelsTheOpenScreen() async throws {
    let model = await onWeb()
    let answer = try await opened(model, .changePassword)
    await model.endSession()
    #expect(try await answer.value == .cancelled)
    #expect(model.accountScreen == nil)
  }

  @Test func anEndedAppSessionOrABlockCancelsTheOpenScreen() async throws {
    let model = await onWeb()
    let answer = try await opened(model, .changePassword)
    probe.renewal = .signedOut
    await model.cameToForeground()
    #expect(model.screen == .signIn)
    #expect(try await answer.value == .cancelled)
    probe.renewal = nil
    let blocked = await onWeb()
    let held = try await opened(blocked, .deleteAccount)
    probe.tooOld = true
    await blocked.checkVersion()
    #expect(blocked.screen == .updateRequired)
    #expect(try await held.value == .cancelled)
    #expect(blocked.accountScreen == nil)
  }

  @Test func cannotCancelWhileTheActionRuns() async throws {
    let model = await onWeb()
    probe.holdTicket = true
    let answer = try await opened(model, .changePassword)
    model.changePassword?.current = "old-pass"
    model.changePassword?.new = "new-pass-1"
    let submitting = Task { await model.submitChangePassword() }
    try await waitUntil { probe.ticketGate != nil }
    #expect(model.accountBusy)
    model.cancelAccount()
    #expect(model.accountScreen == .changePassword)
    probe.ticketGate?.resume()
    await submitting.value
    #expect(try await answer.value == .completed)
    #expect(!model.accountBusy)
  }

  func heldThenSignedInAgain(_ screen: AppModel.AccountScreen) async throws -> (AppModel, Task<Void, Never>) {
    let model = await onWeb()
    probe.holdAction = true
    let answer = try await opened(model, screen)
    let submitting = Task {
      switch screen {
      case .changePassword:
        model.changePassword?.current = "old-pass"
        model.changePassword?.new = "new-pass-1"
        await model.submitChangePassword()
      case .deleteAccount:
        model.deleteAccount?.proceed()
        model.deleteAccount?.password = "pass"
        await model.submitDeleteAccount()
      }
    }
    try await waitUntil { probe.actionGate != nil }
    await model.endSession()
    #expect(try await answer.value == .cancelled)
    await model.signedIn()
    #expect(model.screen == .web)
    return (model, submitting)
  }

  @Test func aChangeThatEndsAfterAnotherSignInLeavesTheNewSessionAlone() async throws {
    let (model, submitting) = try await heldThenSignedInAgain(.changePassword)
    let opens = probe.opens
    let reopened = try await opened(model, .deleteAccount)
    #expect(!model.accountBusy)
    probe.actionGate?.resume()
    await submitting.value
    #expect(model.screen == .web)
    #expect(probe.opens == opens)
    #expect(model.accountScreen == .deleteAccount)
    model.cancelAccount()
    #expect(try await reopened.value == .cancelled)
  }

  @Test func aDeletionThatEndsAfterAnotherSignInLeavesTheNewSessionAlone() async throws {
    let (model, submitting) = try await heldThenSignedInAgain(.deleteAccount)
    probe.actionGate?.resume()
    await submitting.value
    #expect(model.screen == .web)
    #expect(probe.webDataCleared == 0)
  }

  @Test func aSignedOutChangeThatEndsAfterAnotherSignInLeavesTheNewSessionAlone() async throws {
    let (model, submitting) = try await heldThenSignedInAgain(.changePassword)
    let reopened = try await opened(model, .deleteAccount)
    probe.changeError = AccountActionError.signedOut
    probe.actionGate?.resume()
    await submitting.value
    #expect(model.screen == .web)
    #expect(model.accountScreen == .deleteAccount)
    model.cancelAccount()
    #expect(try await reopened.value == .cancelled)
  }

  func lateStepAfterAnotherSignIn(
    hold: () -> Void, held: () -> CheckedContinuation<Void, Never>?, release: () -> Void,
    _ screen: AppModel.AccountScreen
  ) async throws -> (AppModel, Task<AppModel.AccountOutcome, Error>) {
    let model = await onWeb()
    let answer = try await opened(model, screen)
    hold()
    let submitting = Task {
      switch screen {
      case .changePassword:
        model.changePassword?.current = "old-pass"
        model.changePassword?.new = "new-pass-1"
        await model.submitChangePassword()
      case .deleteAccount:
        model.deleteAccount?.proceed()
        model.deleteAccount?.password = "pass"
        await model.submitDeleteAccount()
      }
    }
    try await waitUntil { held() != nil }
    let gate = held()
    release()
    await model.endSession()
    #expect(try await answer.value == .cancelled)
    await model.signedIn()
    #expect(model.screen == .web)
    let reopened = try await opened(model, screen == .changePassword ? .deleteAccount : .changePassword)
    gate?.resume()
    await submitting.value
    #expect(model.screen == .web)
    #expect(model.accountScreen != nil)
    return (model, reopened)
  }

  @Test func aTicketThatArrivesAfterAnotherSignInOpensNothing() async throws {
    let (model, reopened) = try await lateStepAfterAnotherSignIn(
      hold: { probe.holdTicket = true }, held: { probe.ticketGate },
      release: { probe.holdTicket = false }, .changePassword)
    #expect(probe.opens.count == 1)
    model.cancelAccount()
    #expect(try await reopened.value == .cancelled)
  }

  @Test func aWebSessionThatOpensAfterAnotherSignInCompletesNothing() async throws {
    let (model, reopened) = try await lateStepAfterAnotherSignIn(
      hold: { probe.holdOpen = true }, held: { probe.openGate },
      release: { probe.holdOpen = false }, .changePassword)
    #expect(try await model.renewWebSession() == .renewed)
    model.cancelAccount()
    #expect(try await reopened.value == .cancelled)
  }

  @Test func webDataClearedAfterAnotherSignInCompletesNothing() async throws {
    let (model, reopened) = try await lateStepAfterAnotherSignIn(
      hold: { probe.holdClear = true }, held: { probe.clearGate },
      release: { probe.holdClear = false }, .deleteAccount)
    model.cancelAccount()
    #expect(try await reopened.value == .cancelled)
  }

  @Test func aDeletionThatEndsAfterTheSessionEndedStillClearsTheWebData() async throws {
    let model = await onWeb()
    probe.holdAction = true
    let answer = try await opened(model, .deleteAccount)
    model.deleteAccount?.proceed()
    model.deleteAccount?.password = "pass"
    let submitting = Task { await model.submitDeleteAccount() }
    try await waitUntil { probe.actionGate != nil }
    await model.endSession()
    #expect(try await answer.value == .cancelled)
    probe.actionGate?.resume()
    await submitting.value
    #expect(probe.webDataCleared == 1)
    #expect(model.screen == .signIn)
  }

  @Test func aDeletionThatEndsWhileAnotherSignInOpensTheWebLeavesItsCookies() async throws {
    let model = await onWeb()
    probe.holdAction = true
    let answer = try await opened(model, .deleteAccount)
    model.deleteAccount?.proceed()
    model.deleteAccount?.password = "pass"
    let submitting = Task { await model.submitDeleteAccount() }
    try await waitUntil { probe.actionGate != nil }
    await model.endSession()
    #expect(try await answer.value == .cancelled)
    probe.holdTicket = true
    let signingIn = Task { await model.signedIn() }
    try await waitUntil { probe.ticketGate != nil }
    #expect(model.screen == .openingWeb)
    probe.actionGate?.resume()
    await submitting.value
    #expect(probe.webDataCleared == 0)
    probe.ticketGate?.resume()
    await signingIn.value
    #expect(model.screen == .web)
  }

  @Test func aRejectedDeletionThatEndsAfterAnotherSignInLeavesTheNewCommandRunning() async throws {
    probe.deleteError = AccountAPIError.rejected(status: 403, code: "INVALID_PASSWORD")
    let (model, submitting) = try await heldThenSignedInAgain(.deleteAccount)
    let first = probe.actionGate
    probe.actionGate = nil
    let reopened = try await opened(model, .deleteAccount)
    model.deleteAccount?.proceed()
    model.deleteAccount?.password = "other-pass"
    let again = Task { await model.submitDeleteAccount() }
    try await waitUntil { probe.actionGate != nil }
    #expect(model.accountBusy)
    first?.resume()
    await submitting.value
    #expect(model.accountBusy)
    #expect(model.deleteAccount?.message == nil)
    probe.actionGate?.resume()
    await again.value
    #expect(!model.accountBusy)
    model.cancelAccount()
    #expect(try await reopened.value == .cancelled)
  }

  @Test func aSignedOutTicketAfterTheChangeCancelsAndShowsTheLogin() async throws {
    let model = await onWeb()
    probe.ticket = .signedOut
    let answer = try await opened(model, .changePassword)
    model.changePassword?.current = "old-pass"
    model.changePassword?.new = "new-pass-1"
    await model.submitChangePassword()
    #expect(try await answer.value == .cancelled)
    #expect(model.screen == .signIn)
    #expect(probe.opens.isEmpty)
  }

  @Test func aSignedOutChangeCancelsAndShowsTheLogin() async throws {
    let model = await onWeb()
    probe.changeError = AccountActionError.signedOut
    let answer = try await opened(model, .changePassword)
    model.changePassword?.current = "old-pass"
    model.changePassword?.new = "new-pass-1"
    await model.submitChangePassword()
    #expect(try await answer.value == .cancelled)
    #expect(model.screen == .signIn)
  }

  @Test func theReopenedWebSessionCountsAsARenewalUntilTheAccountIsDeleted() async throws {
    let model = await onWeb()
    let changed = try await opened(model, .changePassword)
    model.changePassword?.current = "old-pass"
    model.changePassword?.new = "new-pass-1"
    await model.submitChangePassword()
    #expect(try await changed.value == .completed)
    await #expect(throws: BridgeErrorCode.unavailable) { try await model.renewWebSession() }
    let deleted = try await opened(model, .deleteAccount)
    model.deleteAccount?.proceed()
    model.deleteAccount?.password = "pass"
    await model.submitDeleteAccount()
    #expect(try await deleted.value == .completed)
    await model.signedIn()
    #expect(try await model.renewWebSession() == .renewed)
  }

  @Test func answersTheDeletionOnlyAfterTheWebDataIsGone() async throws {
    let model = await onWeb()
    probe.holdClear = true
    let answer = try await opened(model, .deleteAccount)
    model.deleteAccount?.proceed()
    model.deleteAccount?.password = "pass"
    let submitting = Task { await model.submitDeleteAccount() }
    try await waitUntil { probe.clearGate != nil }
    #expect(model.accountScreen == .deleteAccount)
    #expect(model.screen == .web)
    probe.clearGate?.resume()
    await submitting.value
    #expect(try await answer.value == .completed)
    #expect(model.screen == .signIn)
  }

  @Test func answersAccountOpenOverTheBridge() async throws {
    let model = await onWeb()
    let dispatcher = Dispatcher(handlers: model.bridgeHandlers)
    let asking = Task {
      try await dispatcher.answer(
        to: try JSONValue(text: BridgeText.request("account.open", id: "1", params: #"{"screen":"change-password"}"#)))
    }
    try await waitUntil { model.accountScreen == .changePassword }
    model.changePassword?.current = "old-pass"
    model.changePassword?.new = "new-pass-1"
    await model.submitChangePassword()
    let answer = try #require(try await asking.value)
    #expect(try answer.object?["result"]?.text == #"{"status":"completed"}"#)
    let unknown = try #require(
      try await dispatcher.answer(
        to: try JSONValue(text: BridgeText.request("account.open", id: "2", params: #"{"screen":"settings"}"#))))
    #expect(unknown.object?["error"]?.object?["code"] == .number(-32602))
  }

  @Test func theBridgeOffersAccountOpen() async throws {
    let model = await onWeb()
    #expect(model.bridgeHandlers.map(\.method).contains("account.open"))
  }
}

@MainActor
struct AccountFormModelTests {
  @Test(arguments: [
    ("", "new-pass-1", AccountFormMessage.currentRequired),
    (String(repeating: "a", count: 1025), "new-pass-1", .passwordTooLong),
    ("old-pass", String(repeating: "a", count: 7), .newTooShort),
    ("old-pass", String(repeating: "😀", count: 65), .newTooLong),
  ])
  func checksThePasswordsBeforeSending(current: String, new: String, message: AccountFormMessage) async {
    var sent = 0
    let model = ChangePasswordModel { _, _ in sent += 1 }
    model.current = current
    model.new = new
    #expect(await model.submit() == .stay)
    #expect(model.message == message)
    #expect(sent == 0)
  }

  @Test func sendsTheLimitsAsIs() async {
    var sent: [[String]] = []
    let model = ChangePasswordModel { sent.append([$0, $1]) }
    model.current = " " + String(repeating: "a", count: 1023)
    model.new = String(repeating: "b", count: 128)
    #expect(await model.submit() == .done)
    model.current = "old-pass"
    model.new = String(repeating: "c", count: 8)
    #expect(await model.submit() == .done)
    #expect(sent.first?.first?.utf16.count == 1024)
    #expect(model.current.isEmpty)
    #expect(model.new.isEmpty)
  }

  @Test(arguments: [
    (AccountAPIError.rejected(status: 403, code: "INVALID_PASSWORD"), AccountFormMessage.invalidPassword),
    (.rejected(status: 403, code: nil), .invalidPassword),
    (.rejected(status: 429, code: nil), .rateLimited),
    (.rejected(status: 422, code: "PASSWORD_TOO_COMMON"), .passwordTooCommon),
    (.rejected(status: 422, code: "PASSWORD_UNCHANGED"), .passwordUnchanged),
    (.rejected(status: 422, code: nil), .passwordUnchanged),
    (.rejected(status: 503, code: nil), .serverBusy),
    (.rejected(status: 401, code: nil), .unexpected),
    (.unavailable, .unexpected),
  ])
  func showsTheWebsMessageForEachError(error: AccountAPIError, message: AccountFormMessage) async {
    let model = ChangePasswordModel { _, _ in throw error }
    model.current = "old-pass"
    model.new = "new-pass-1"
    #expect(await model.submit() == .stay)
    #expect(model.message == message)
    #expect(model.current == "old-pass")
  }

  @Test func reportsASignedOutAction() async {
    let model = ChangePasswordModel { _, _ in throw AccountActionError.signedOut }
    model.current = "old-pass"
    model.new = "new-pass-1"
    #expect(await model.submit() == .signedOut)
  }

  @Test func deletesOnlyAfterTheWarningAndWithAPassword() async {
    var sent: [String] = []
    let model = DeleteAccountModel { sent.append($0) }
    model.password = "pass"
    #expect(await model.submit() == .stay)
    model.proceed()
    model.password = ""
    #expect(await model.submit() == .stay)
    #expect(model.message == .passwordRequired)
    model.password = String(repeating: "a", count: 1025)
    #expect(await model.submit() == .stay)
    #expect(model.message == .passwordTooLong)
    model.password = String(repeating: "a", count: 1024)
    #expect(await model.submit() == .done)
    #expect(sent == [String(repeating: "a", count: 1024)])
    #expect(model.message == nil)
  }
}
