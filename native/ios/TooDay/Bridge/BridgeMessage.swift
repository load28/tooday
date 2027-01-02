import Foundation

struct BridgeRequest: Decodable {
  let jsonrpc: String
  let id: String?
  let hasId: Bool
  let method: String
  let params: JSONValue

  private enum CodingKeys: String, CodingKey {
    case jsonrpc, id, method, params
  }

  init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    jsonrpc = try container.decode(String.self, forKey: .jsonrpc)
    hasId = container.contains(.id)
    id = try container.decodeIfPresent(String.self, forKey: .id)
    method = try container.decode(String.self, forKey: .method)
    params = try container.decodeIfPresent(JSONValue.self, forKey: .params) ?? .null
  }
}

struct BridgeAnswer: Encodable {
  enum Outcome {
    case result(JSONValue)
    case error(BridgeErrorCode)
  }

  let id: String
  let outcome: Outcome

  private enum CodingKeys: String, CodingKey {
    case jsonrpc, id, result, error
  }

  private struct ErrorBody: Encodable {
    let code: Int
    let message: String
  }

  func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode("2.0", forKey: .jsonrpc)
    try container.encode(id, forKey: .id)
    switch outcome {
    case .result(let value):
      try container.encode(value, forKey: .result)
    case .error(let code):
      try container.encode(ErrorBody(code: code.rawValue, message: code.message), forKey: .error)
    }
  }
}

enum BridgeErrorCode: Error, Equatable, RawRepresentable {
  case methodNotFound
  case invalidParams
  case `internal`
  case unavailable
  case denied
  case busy
  case unknown(Int)

  init(rawValue: Int) {
    switch rawValue {
    case -32601: self = .methodNotFound
    case -32602: self = .invalidParams
    case -32603: self = .internal
    case 1: self = .unavailable
    case 2: self = .denied
    case 3: self = .busy
    default: self = .unknown(rawValue)
    }
  }

  var rawValue: Int {
    switch self {
    case .methodNotFound: -32601
    case .invalidParams: -32602
    case .internal: -32603
    case .unavailable: 1
    case .denied: 2
    case .busy: 3
    case .unknown(let value): value
    }
  }

  var message: String {
    switch self {
    case .methodNotFound: "Method not found"
    case .invalidParams: "Invalid params"
    case .internal: "Internal error"
    case .unavailable: "Not available on this device"
    case .denied: "Permission denied"
    case .busy: "Already open"
    case .unknown: "Unknown error"
    }
  }
}
