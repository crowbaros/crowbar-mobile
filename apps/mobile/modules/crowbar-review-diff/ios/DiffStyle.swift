import CoreText
import UIKit

struct DiffColors: Equatable {
  var canvas = UIColor.systemBackground
  var surface = UIColor.secondarySystemBackground
  var pressed = UIColor.secondarySystemBackground
  var primary = UIColor.label
  var muted = UIColor.secondaryLabel
  var border = UIColor.separator
  var accent = UIColor.tintColor
  var selected = UIColor.secondarySystemBackground
  var added = UIColor.label
  var deleted = UIColor.label
  var addedLine = UIColor.systemBackground
  var deletedLine = UIColor.systemBackground
  var addedWord = UIColor.systemBackground
  var deletedWord = UIColor.systemBackground
  var syntax: [UIColor] = []

  init() {}

  init(_ record: DiffColorsRecord) {
    canvas = record.canvas ?? canvas
    surface = record.surface ?? surface
    pressed = record.pressed ?? pressed
    primary = record.primary ?? primary
    muted = record.muted ?? muted
    border = record.border ?? border
    accent = record.accent ?? accent
    selected = record.selected ?? selected
    added = record.added ?? added
    deleted = record.deleted ?? deleted
    addedLine = record.addedLine ?? addedLine
    deletedLine = record.deletedLine ?? deletedLine
    addedWord = record.addedWord ?? addedWord
    deletedWord = record.deletedWord ?? deletedWord
    syntax = record.syntax
  }

  func ink(_ tone: String) -> UIColor {
    switch tone {
    case "added": return added
    case "deleted": return deleted
    default: return muted
    }
  }

  func fill(_ kind: DiffRowKind) -> UIColor {
    switch kind {
    case .hunk: return surface
    case .added: return addedLine
    case .deleted: return deletedLine
    case .context, .note: return canvas
    }
  }
}

/// Every size that the width and the text size decide. All rows are measured with these, never estimated: one
/// estimate would move the text under the reader when it is corrected.
struct DiffMetrics: Equatable {
  let width: CGFloat
  let left: CGFloat
  let right: CGFloat
  let code: UIFont
  let marker: UIFont
  let number: UIFont
  let label: UIFont
  let name: UIFont
  let folder: UIFont
  let counts: UIFont
  let large: Bool
  let column: CGFloat
  let digit: CGFloat
  let line: CGFloat
  let labelLine: CGFloat

  init(width: CGFloat, insets: UIEdgeInsets, traits: UITraitCollection) {
    func scaled(_ font: UIFont) -> UIFont {
      UIFontMetrics.default.scaledFont(for: font, compatibleWith: traits)
    }
    self.width = width
    left = insets.left
    right = insets.right
    code = scaled(.monospacedSystemFont(ofSize: 13, weight: .regular))
    marker = scaled(.monospacedSystemFont(ofSize: 13, weight: .semibold))
    number = scaled(.monospacedDigitSystemFont(ofSize: 11, weight: .regular))
    label = scaled(.systemFont(ofSize: 13, weight: .medium))
    name = scaled(.systemFont(ofSize: 15, weight: .semibold))
    folder = scaled(.systemFont(ofSize: 12, weight: .regular))
    counts = scaled(.monospacedDigitSystemFont(ofSize: 13, weight: .medium))
    large = traits.preferredContentSizeCategory.isAccessibilityCategory
    column = ("0" as NSString).size(withAttributes: [.font: code]).width
    digit = ("0" as NSString).size(withAttributes: [.font: number]).width
    line = ceil(code.lineHeight) + 3
    labelLine = ceil(label.lineHeight) + 2
  }
}

/// Where the columns of one document stand, and how its rows break.
struct DiffLayout {
  let metrics: DiffMetrics
  let numberEnd: CGFloat
  let marker: CGFloat
  let text: CGFloat
  let columns: Int
  let labelWidth: CGFloat

  init(_ metrics: DiffMetrics, digits: Int) {
    self.metrics = metrics
    let start = metrics.left + 8
    // At these sizes the code needs the width. Hunk labels and VoiceOver still give the numbers.
    numberEnd = metrics.large ? start : start + CGFloat(digits) * metrics.digit
    marker = metrics.large ? start : ceil(numberEnd) + 8
    text = marker + ceil(metrics.column) + 6
    let room = metrics.width - metrics.right - 12 - text
    columns = max(8, Int((room / metrics.column + 0.001).rounded(.down)))
    labelWidth = max(80, room)
  }

  private var textWidth: CGFloat { CGFloat(columns) * metrics.column + 0.5 }

  func height(_ kind: DiffRowKind, lines: Int) -> CGFloat {
    switch kind {
    case .hunk: return CGFloat(lines) * metrics.labelLine + 14
    case .note: return CGFloat(lines) * metrics.labelLine + 4
    default: return CGFloat(lines) * metrics.line
    }
  }

  func lineCount(_ document: DiffDocument, _ index: Int) -> Int {
    let row = document.rows[index]
    if row.kind.isCode, row.ascii, row.text.count <= columns { return 1 }
    // No character of the label's font is wider than this.
    if !row.kind.isCode, CGFloat(row.text.count) * metrics.label.pointSize < labelWidth { return 1 }
    return breaks(document, index).count
  }

  /// Where each visual line of a row starts. Heights and drawing both use this, so they can't disagree.
  func breaks(_ document: DiffDocument, _ index: Int) -> [Int] {
    let row = document.rows[index]
    let length = row.text.count
    var starts = [0]
    if row.kind.isCode, row.ascii {
      var start = 0
      while length - start > columns {
        var cut = start + columns
        let earliest = start + columns / 2
        while cut > earliest, !Self.parts(document.unit(index, cut - 1), document.unit(index, cut)) {
          cut -= 1
        }
        start = cut > earliest ? cut : start + columns
        // A space right after the last column is not seen there, and would indent the next line.
        if start < length - 1, document.unit(index, start) == 32, document.unit(index, start - 1) != 32 {
          start += 1
        }
        starts.append(start)
      }
      return starts
    }
    let font = row.kind.isCode ? metrics.code : metrics.label
    let width = row.kind.isCode ? textWidth : labelWidth
    let typesetter = CTTypesetterCreateWithAttributedString(
      NSAttributedString(string: document.string(index) as String, attributes: [.font: font]))
    var start = 0
    while true {
      start += max(1, CTTypesetterSuggestLineBreak(typesetter, start, Double(width)))
      if start >= length { return starts }
      starts.append(start)
    }
  }

  private static let enders: Set<UInt16> = Set(" ,;:(){}[]<>/|&=.-".utf16)

  /// What closes something belongs to the line it closes.
  private static let closers: Set<UInt16> = Set(")]}>;,".utf16)

  private static func parts(_ unit: UInt16, _ next: UInt16) -> Bool {
    enders.contains(unit) && !closers.contains(next)
  }
}
