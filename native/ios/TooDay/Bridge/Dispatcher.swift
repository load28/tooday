import Foundation

struct BridgeHandler {
  let method: String
  let handle: @MainActor (JSONValue) async throws -> JSONValue

  init<Params: Decodable, Result: Encodable>(
    _ method: String,
    handle: @escaping @MainActor (Params) async throws -> Result
  ) {
    self.method = method
    self.handle = { params in
      guard let decoded = try? params.decode(as: Params.self) else { throw BridgeErrorCode.invalidParams }
      return try JSONValue(encoding: await handle(decoded))
    }
  }
}

@MainActor
struct Dispatcher {
  static let protocolVersion = 1
  static let maxMessageBytes = 65_536

  private struct InitializeParams: Decodable {
    let `protocol`: Int
  }

  private struct InitializeResult: Encodable {
    let `protocol`: Int
    let capabilities: [String]
    let tabBarHeight: Double?
  }

  private let handlers: [String: BridgeHandler]
  private let events: [String: @MainActor (JSONValue) -> Void]

  init(
    handlers: [BridgeHandler],
    events: [String: @MainActor (JSONValue) -> Void] = [:],
    initializing: @escaping @MainActor () -> Double? = { nil }
  ) {
    let capabilities = handlers.map(\.method)
    let conflict = Self.conflictingMethod(in: capabilities)
    precondition(conflict == nil, "Bridge handler method is initialize or registered twice: \(conflict ?? "")")
    let initialize = BridgeHandler("initialize") { (_: InitializeParams) in
      InitializeResult(protocol: Self.protocolVersion, capabilities: capabilities, tabBarHeight: initializing())
    }
    self.handlers = Dictionary(uniqueKeysWithValues: ([initialize] + handlers).map { ($0.method, $0) })
    self.events = events
  }

  static func conflictingMethod(in methods: [String]) -> String? {
    methods.enumerated().first { index, method in
      method == "initialize" || methods[..<index].contains(method)
    }?.element
  }

  func receive(_ text: String) async -> String? {
    guard
      text.utf8.count <= Self.maxMessageBytes,
      let request = try? JSONDecoder().decode(BridgeRequest.self, from: Data(text.utf8)),
      request.jsonrpc == "2.0"
    else { return nil }
    guard let id = request.id else {
      if !request.hasId { events[request.method]?(request.params) }
      return nil
    }

    let answer = BridgeAnswer(id: id, outcome: await outcome(of: request))
    guard let data = try? JSONEncoder().encode(answer) else { return nil }
    return String(decoding: data, as: UTF8.self)
  }

  private func outcome(of request: BridgeRequest) async -> BridgeAnswer.Outcome {
    guard let handler = handlers[request.method] else { return .error(.methodNotFound) }
    do {
      return .result(try await handler.handle(request.params))
    } catch let code as BridgeErrorCode {
      return .error(code)
    } catch {
      return .error(.internal)
    }
  }
}
