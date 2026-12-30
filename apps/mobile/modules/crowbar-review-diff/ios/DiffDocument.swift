import UIKit

enum DiffRowKind {
  case hunk, context, added, deleted, note

  /// A line of the file itself, which can be selected and copied.
  var isCode: Bool { self != .hunk && self != .note }
}

struct DiffRow {
  let kind: DiffRowKind
  /// The next piece of the very long line above.
  let continues: Bool
  let number: Int?
  /// In the document's `units`.
  let text: Range<Int>
  /// The changed words, in the row's own text.
  let word: Range<Int>?
  /// Each character is one column wide.
  let ascii: Bool
}

struct DiffSpan {
  let range: Range<Int>
  let kind: Int
}

/// One file's diff as JS laid it out, a row a line. See `encodeRows` in diffDocument.ts.
final class DiffDocument {
  let id = UUID().uuidString
  let rows: [DiffRow]
  /// How many digits its longest line number has.
  let digits: Int
  private let units: [UInt16]
  /// Colors by row, and the views that show them. Both are only used on the main thread.
  private(set) var spans: [Int: [DiffSpan]] = [:]
  let views = NSHashTable<CrowbarReviewDiffView>.weakObjects()

  init(_ encoded: String) {
    let units = Array(encoded.utf16)
    var rows: [DiffRow] = []
    var at = 0
    var largest = 0

    /// Reads a number up to the next tab, and passes it. Gives nil for anything but a few digits.
    func field() -> Int? {
      let start = at
      while at < units.count, units[at] != 9 { at += 1 }
      let digits = units[min(start, at)..<at]
      at += 1
      guard (1...9).contains(digits.count), digits.allSatisfy({ (48...57).contains($0) }) else {
        return nil
      }
      return digits.reduce(0) { $0 * 10 + Int($1) - 48 }
    }

    while at < units.count {
      let marker = units[at]
      at += 2
      let number = field()
      let from = field()
      let to = field()
      let start = min(at, units.count)
      at = start
      var ascii = true
      while at < units.count, units[at] != 10 {
        if units[at] < 32 || units[at] > 126 { ascii = false }
        at += 1
      }
      let continues = marker == UInt16(UInt8(ascii: "~"))
      let kind: DiffRowKind
      switch UInt8(truncatingIfNeeded: marker) {
      case UInt8(ascii: "@"): kind = .hunk
      case UInt8(ascii: "+"): kind = .added
      case UInt8(ascii: "-"): kind = .deleted
      case UInt8(ascii: "\\"): kind = .note
      case UInt8(ascii: "~"): kind = rows.last?.kind ?? .context
      default: kind = .context
      }
      var word: Range<Int>?
      if let from, let to, 0 <= from, from < to, to <= at - start { word = from..<to }
      rows.append(
        DiffRow(
          kind: kind, continues: continues, number: number, text: start..<at, word: word, ascii: ascii))
      largest = max(largest, number ?? 0)
      at += 1
    }
    self.units = units
    self.rows = rows
    self.digits = String(largest).count
  }

  func string(_ index: Int) -> NSString {
    let range = rows[index].text
    return units.withUnsafeBufferPointer { units in
      guard let base = units.baseAddress, !range.isEmpty else { return "" }
      return NSString(characters: base + range.lowerBound, length: range.count)
    }
  }

  func unit(_ index: Int, _ offset: Int) -> UInt16 { units[rows[index].text.lowerBound + offset] }

  /// Takes row, start, length and kind for each span, and says which rows got one.
  fileprivate func paint(_ flat: [Int]) -> Set<Int> {
    var painted: Set<Int> = []
    for at in stride(from: 0, to: flat.count - 3, by: 4) {
      let (row, start, length, kind) = (flat[at], flat[at + 1], flat[at + 2], flat[at + 3])
      guard rows.indices.contains(row), start >= 0, length > 0,
        start + length <= rows[row].text.count
      else { continue }
      spans[row, default: []].append(DiffSpan(range: start..<start + length, kind: kind))
      painted.insert(row)
    }
    return painted
  }
}

/// Holds documents for JS, which keeps only their ids and says when to let go. A view holds on to the ones it shows.
final class DiffStore {
  static let shared = DiffStore()

  private let lock = NSLock()
  private var documents: [String: DiffDocument] = [:]

  subscript(id: String) -> DiffDocument? { lock.withLock { documents[id] } }

  func open(_ rows: String) -> String {
    let document = DiffDocument(rows)
    lock.withLock { documents[document.id] = document }
    return document.id
  }

  func paint(_ id: String, _ spans: [Int]) {
    guard let document = self[id] else { return }
    DispatchQueue.main.async {
      let rows = document.paint(spans)
      for view in document.views.allObjects { view.redraw(document, rows) }
    }
  }

  func close(_ id: String) { lock.withLock { _ = documents.removeValue(forKey: id) } }

  func clear() { lock.withLock { documents.removeAll() } }
}
