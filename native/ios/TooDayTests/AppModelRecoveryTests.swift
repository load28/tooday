import Foundation
import Testing

@testable import TooDay

@MainActor
@Suite(.timeLimit(.minutes(1)))
struct AppModelRecoveryTests {
  let probe = AppModelTests.Probe()
  final class Clock {
    var time = Date(timeIntervalSince1970: 1_000_000)
  }
  let clock = Clock()

  func onWeb() async -> AppModel {
    probe.signedIn = true
    let clock = self.clock
    let model = AppModelTests(probe: probe).model(now: { clock.time })
    await model.start(protectedDataAvailable: true)
    return model
  }

  @Test func aFirstCrashReloadsWithoutANewTicket() async {
    let model = await onWeb()
    #expect(model.webCrashed())
    #expect(model.screen == .web)
    #expect(probe.tickets == 0)
  }

  @Test func aSecondCrashWithinAMinuteShowsTheFailureScreen() async {
    let model = await onWeb()
    #expect(model.webCrashed())
    clock.time += AppModel.crashWindow - 1
    #expect(!model.webCrashed())
    #expect(model.screen == .failed)
    await model.retry()
    #expect(model.screen == .web)
    #expect(probe.tickets == 1)
  }

  @Test func aCrashAMinuteAfterTheLastOneReloadsAgain() async {
    let model = await onWeb()
    #expect(model.webCrashed())
    clock.time += AppModel.crashWindow
    #expect(model.webCrashed())
    #expect(model.screen == .web)
  }

  @Test func theFirstCrashAfterRetryingReloads() async {
    let model = await onWeb()
    #expect(model.webCrashed())
    #expect(!model.webCrashed())
    await model.retry()
    #expect(model.webCrashed())
    #expect(model.screen == .web)
  }

  @Test func aCrashCancelsTheOpenAccountScreen() async throws {
    let model = await onWeb()
    let answer = Task { try await model.openAccount(.changePassword) }
    try await waitUntil { model.accountScreen == .changePassword }
    #expect(model.webCrashed())
    #expect(try await answer.value == .cancelled)
    #expect(model.accountScreen == nil)
  }

  @Test func aDeletionThatSucceedsAfterACrashClearsTheWebDataAndAsksToSignIn() async throws {
    let model = await onWeb()
    probe.holdAction = true
    let answer = Task { try await model.openAccount(.deleteAccount) }
    try await waitUntil { model.accountScreen == .deleteAccount }
    model.deleteAccount?.proceed()
    model.deleteAccount?.password = "password"
    let submit = Task { await model.submitDeleteAccount() }
    try await waitUntil { probe.actionGate != nil }
    #expect(model.webCrashed())
    #expect(model.accountScreen == .deleteAccount)
    probe.actionGate?.resume()
    await submit.value
    #expect(try await answer.value == .completed)
    #expect(probe.webDataCleared == 1)
    #expect(model.screen == .signIn)
  }

  @Test func aRejectedDeletionAfterACrashKeepsTheScreenOpenWithTheMessage() async throws {
    let model = await onWeb()
    probe.holdAction = true
    probe.deleteError = AccountAPIError.rejected(status: 403, code: "INVALID_PASSWORD")
    let answer = Task { try await model.openAccount(.deleteAccount) }
    try await waitUntil { model.accountScreen == .deleteAccount }
    model.deleteAccount?.proceed()
    model.deleteAccount?.password = "password"
    let submit = Task { await model.submitDeleteAccount() }
    try await waitUntil { probe.actionGate != nil }
    #expect(model.webCrashed())
    probe.actionGate?.resume()
    await submit.value
    #expect(model.deleteAccount?.message == .invalidPassword)
    #expect(model.accountScreen == .deleteAccount)
    #expect(!model.accountBusy)
    #expect(model.screen == .web)
    model.cancelAccount()
    #expect(try await answer.value == .cancelled)
  }

  @Test func crashesAndLoadFailuresOutsideTheWebChangeNothing() async {
    let model = AppModelTests(probe: probe).model()
    await model.start(protectedDataAvailable: true)
    #expect(!model.webCrashed())
    model.webFailedToLoad()
    #expect(model.screen == .signIn)
  }

  @Test func aMainDocumentThatFailsToLoadShowsTheFailureScreen() async {
    let model = await onWeb()
    model.webFailedToLoad()
    #expect(model.screen == .failed)
    await model.retry()
    #expect(model.screen == .web)
  }
}
