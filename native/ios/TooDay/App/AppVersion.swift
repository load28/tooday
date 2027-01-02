import Foundation

struct AppVersion: Comparable, Equatable {
  let parts: [Int]

  init?(_ text: String) {
    let pieces = text.split(separator: ".", omittingEmptySubsequences: false)
    guard pieces.count == 3 else { return nil }
    var parts: [Int] = []
    for piece in pieces {
      guard (1...5).contains(piece.count), piece.allSatisfy({ $0.isASCII && $0.isNumber }), let value = Int(piece) else {
        return nil
      }
      parts.append(value)
    }
    self.parts = parts
  }

  static func < (lhs: AppVersion, rhs: AppVersion) -> Bool {
    lhs.parts.lexicographicallyPrecedes(rhs.parts)
  }

  static func isTooOld(running: String?, minimum: String?) -> Bool {
    guard let running = running.flatMap(AppVersion.init), let minimum = minimum.flatMap(AppVersion.init) else { return false }
    return running < minimum
  }
}
