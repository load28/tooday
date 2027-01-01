import Testing
import UIKit

@Suite(.serialized)
enum WebKitTests {}

@MainActor
func waitUntil(_ condition: () -> Bool) async throws {
  let deadline = ContinuousClock.now + .seconds(20)
  while !condition() {
    try #require(ContinuousClock.now < deadline)
    try await Task.sleep(for: .milliseconds(20))
  }
}

extension UIView {
  func firstDescendant<T: UIView>(of type: T.Type) -> T? {
    for subview in subviews {
      if let match = subview as? T ?? subview.firstDescendant(of: type) { return match }
    }
    return nil
  }
}
