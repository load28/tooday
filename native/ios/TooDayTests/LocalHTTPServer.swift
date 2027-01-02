import Foundation
import Network

final class LocalHTTPServer: @unchecked Sendable {
  struct Request {
    let path: String
    let headers: [String: String]
  }

  struct Reply {
    var status: Int
    var headers: [String: String] = [:]
  }

  private let listener: NWListener
  private let queue = DispatchQueue(label: "LocalHTTPServer")
  private let lock = NSLock()
  private var _requests: [Request] = []
  private var started = false
  private let respond: @Sendable (Request) -> Reply

  var requests: [Request] { lock.withLock { _requests } }

  init(respond: @escaping @Sendable (Request) -> Reply) throws {
    listener = try NWListener(using: .tcp, on: .any)
    self.respond = respond
  }

  func start() async throws -> URL {
    listener.newConnectionHandler = { [weak self] connection in self?.serve(connection) }
    let port: UInt16 = try await withCheckedThrowingContinuation { continuation in
      listener.stateUpdateHandler = { [weak self, listener] state in
        guard let self else { return }
        let first = self.lock.withLock {
          defer { self.started = true }
          return !self.started
        }
        switch state {
        case .ready where first: continuation.resume(returning: listener.port?.rawValue ?? 0)
        case .failed(let error) where first: continuation.resume(throwing: error)
        default: if first { self.lock.withLock { self.started = false } }
        }
      }
      listener.start(queue: queue)
    }
    return URL(string: "http://localhost:\(port)")!
  }

  func stop() {
    listener.cancel()
  }

  private func serve(_ connection: NWConnection) {
    connection.start(queue: queue)
    connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, _, _ in
      guard let self, let data, let text = String(data: data, encoding: .utf8) else {
        connection.cancel()
        return
      }
      let lines = text.components(separatedBy: "\r\n")
      let path = lines.first?.split(separator: " ").dropFirst().first.map(String.init) ?? ""
      var headers: [String: String] = [:]
      for line in lines.dropFirst() {
        guard let colon = line.firstIndex(of: ":") else { continue }
        headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
      }
      let request = Request(path: path, headers: headers)
      lock.withLock { _requests.append(request) }
      let reply = respond(request)
      var head = "HTTP/1.1 \(reply.status) X\r\nContent-Length: 0\r\nConnection: close\r\n"
      for (name, value) in reply.headers { head += "\(name): \(value)\r\n" }
      head += "\r\n"
      connection.send(content: Data(head.utf8), completion: .contentProcessed { _ in connection.cancel() })
    }
  }
}
