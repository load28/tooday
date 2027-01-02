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
  private let respond: @Sendable (Request) -> Reply?
  private var held: [NWConnection] = []

  var requests: [Request] { lock.withLock { _requests } }

  init(respond: @escaping @Sendable (Request) -> Reply?) throws {
    listener = try NWListener(using: .tcp, on: .any)
    self.respond = respond
  }

  func start() async throws -> URL {
    listener.newConnectionHandler = { [weak self] connection in self?.serve(connection) }
    let ready = ReadyOnce()
    let port: UInt16 = try await withCheckedThrowingContinuation { continuation in
      listener.stateUpdateHandler = { [listener] state in
        switch state {
        case .ready: ready.resume(continuation, with: .success(listener.port?.rawValue ?? 0))
        case .failed(let error): ready.resume(continuation, with: .failure(error))
        default: break
        }
      }
      listener.start(queue: queue)
    }
    return URL(string: "http://localhost:\(port)")!
  }

  func stop() {
    listener.cancel()
    lock.withLock { held }.forEach { $0.cancel() }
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
      guard let reply = respond(request) else {
        lock.withLock { held.append(connection) }
        return
      }
      Self.send(reply, on: connection)
    }
  }

  func answerHeld(with reply: Reply) {
    let waiting = lock.withLock {
      defer { held.removeAll() }
      return held
    }
    waiting.forEach { Self.send(reply, on: $0) }
  }

  private static func send(_ reply: Reply, on connection: NWConnection) {
    var head = "HTTP/1.1 \(reply.status) X\r\nContent-Length: 0\r\nConnection: close\r\n"
    for (name, value) in reply.headers { head += "\(name): \(value)\r\n" }
    head += "\r\n"
    connection.send(
      content: Data(head.utf8), contentContext: .finalMessage, isComplete: true,
      completion: .contentProcessed { _ in connection.cancel() })
  }
}

private final class ReadyOnce: @unchecked Sendable {
  private let lock = NSLock()
  private var done = false

  func resume(_ continuation: CheckedContinuation<UInt16, Error>, with result: Result<UInt16, Error>) {
    let first = lock.withLock {
      defer { done = true }
      return !done
    }
    if first { continuation.resume(with: result) }
  }
}
