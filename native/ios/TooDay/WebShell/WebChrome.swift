import Foundation

enum AppTab: String, CaseIterable, Codable {
  case today
  case projects
  case insights
}

struct WebChrome: Equatable, Decodable {
  let tab: AppTab?
  let sheetOpen: Bool
  let canGoBack: Bool

  static let initial = WebChrome(tab: nil, sheetOpen: false, canGoBack: false)

  init(tab: AppTab?, sheetOpen: Bool, canGoBack: Bool) {
    self.tab = tab
    self.sheetOpen = sheetOpen
    self.canGoBack = canGoBack
  }

  private enum CodingKeys: String, CodingKey {
    case tab, sheetOpen, canGoBack
  }

  init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    guard container.contains(.tab) else {
      throw DecodingError.keyNotFound(CodingKeys.tab, .init(codingPath: [], debugDescription: "tab is required"))
    }
    tab = try container.decodeIfPresent(AppTab.self, forKey: .tab)
    sheetOpen = try container.decode(Bool.self, forKey: .sheetOpen)
    canGoBack = try container.decode(Bool.self, forKey: .canGoBack)
  }
}

@MainActor
final class WebChromeModel: ObservableObject {
  @Published private(set) var chrome = WebChrome.initial
  @Published private(set) var ready = false

  var showsTabBar: Bool { ready && chrome.tab != nil && !chrome.sheetOpen }
  var allowsSwipeBack: Bool { !chrome.sheetOpen }

  func documentStarted() {
    ready = false
    chrome = .initial
  }

  func webInitialized() {
    ready = true
  }

  func receive(_ params: JSONValue) {
    guard ready, let next = try? params.decode(as: WebChrome.self) else { return }
    chrome = next
  }
}
