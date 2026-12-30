import Foundation

/// Files that wait with a draft, readable only while the device is unlocked and never backed up. Their
/// names say nothing: what the person called a file is kept with the draft.
enum AttachmentStore {
  struct Unavailable: Error {}

  private static let files = FileManager.default
  private static let protection: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.complete]

  private static func root() throws -> URL {
    try files.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
    ).appendingPathComponent("attachments", isDirectory: true)
  }

  /// Both names come back from the database through JavaScript, so neither may lead anywhere else.
  private static func folder(_ machine: String) throws -> URL {
    guard machine.wholeMatch(of: /[a-f0-9]{32}/) != nil else { throw Unavailable() }
    return try root().appendingPathComponent(machine, isDirectory: true)
  }

  private static func file(_ machine: String, _ id: String) throws -> URL {
    guard let uuid = UUID(uuidString: id) else { throw Unavailable() }
    return try folder(machine).appendingPathComponent(uuid.uuidString)
  }

  private static func newFile(_ machine: String) throws -> (id: String, url: URL) {
    let folder = try folder(machine)
    try files.createDirectory(at: folder, withIntermediateDirectories: true, attributes: protection)
    var root = try root()
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try root.setResourceValues(values)
    let id = UUID().uuidString
    return (id, folder.appendingPathComponent(id))
  }

  static func write(_ data: Data, for machine: String) throws -> String {
    let (id, url) = try newFile(machine)
    try data.write(to: url, options: [.completeFileProtection, .withoutOverwriting])
    return id
  }

  static func adopt(_ source: URL, for machine: String) throws -> String {
    let (id, url) = try newFile(machine)
    try files.moveItem(at: source, to: url)
    do {
      try files.setAttributes(protection, ofItemAtPath: url.path)
    } catch {
      try? files.removeItem(at: url)
      throw error
    }
    return id
  }

  static func read(_ machine: String, _ id: String, offset: Int, length: Int) throws -> Data {
    guard offset >= 0, length > 0 else { throw Unavailable() }
    let handle = try FileHandle(forReadingFrom: file(machine, id))
    defer { try? handle.close() }
    try handle.seek(toOffset: UInt64(offset))
    guard let data = try handle.read(upToCount: length), data.count == length else {
      throw Unavailable()
    }
    return data
  }

  static func url(_ machine: String, _ id: String) -> URL? {
    guard let url = try? file(machine, id), files.fileExists(atPath: url.path) else { return nil }
    return url
  }

  static func remove(_ machine: String, _ ids: [String]) {
    for id in ids {
      if let url = try? file(machine, id) { try? files.removeItem(at: url) }
    }
  }

  static func keepOnly(_ machine: String, _ ids: [String]) -> [String] {
    guard let folder = try? folder(machine) else { return [] }
    prune(folder, keeping: Set(ids))
    return ids.filter { url(machine, $0) != nil }
  }

  static func keepMachines(_ ids: [String]) {
    guard let root = try? root() else { return }
    prune(root, keeping: Set(ids))
  }

  private static func prune(_ folder: URL, keeping names: Set<String>) {
    for name in (try? files.contentsOfDirectory(atPath: folder.path)) ?? []
    where !names.contains(name) {
      try? files.removeItem(at: folder.appendingPathComponent(name))
    }
  }
}
