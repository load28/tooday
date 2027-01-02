import Foundation
import Testing

@testable import TooDay

@MainActor
struct AppModelTests {
  final class Probe {
    var signedIn = false
    var forgot = 0
    var ticket: WebTicketResult = .ticket("ticket")
    var opens: [String] = []
    var opened = true
    var forgetFails = false
    var screens: [AppModel.Screen] = []
  }

  let probe = Probe()

  func model() -> AppModel {
    let probe = self.probe
    var made: AppModel?
    let model = AppModel(
      account: .init(
        forgetIfFreshInstall: {
          probe.forgot += 1
          if probe.forgetFails { throw KeychainError(status: -34018) }
        },
        isSignedIn: { probe.signedIn },
        signIn: { _, _ in probe.signedIn = true },
        webTicket: {
          if let made { probe.screens.append(made.screen) }
          return probe.ticket
        },
        openWebSession: { ticket in
          if let made { probe.screens.append(made.screen) }
          probe.opens.append(ticket)
          return probe.opened
        }
      ))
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

  @Test func retriesOnlyAfterAFailure() async {
    let model = model()
    await model.start(protectedDataAvailable: true)
    await model.retry()
    #expect(model.screen == .signIn)
    #expect(probe.opens.isEmpty)
  }
}
