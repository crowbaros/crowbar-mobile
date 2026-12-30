import CoreText
import UIKit

/// One row, drawn in one go. Text views or labels for each part would cost several times as much while scrolling.
final class DiffRowCell: UITableViewCell {
  static let reuse = "row"

  private(set) var document: DiffDocument?
  private(set) var index = 0
  var onCopy: (() -> Void)? {
    get { canvas.onCopy }
    set { canvas.onCopy = newValue }
  }
  private let canvas = DiffRowCanvas()

  override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
    super.init(style: style, reuseIdentifier: reuseIdentifier)
    backgroundConfiguration = .clear()
    // For the layout audit, which takes any other cell for something to press.
    accessibilityIdentifier = "diff-line"
    contentView.addSubview(canvas)
  }

  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    contentView.frame = bounds
    canvas.frame = bounds
  }

  func show(
    _ document: DiffDocument, _ index: Int, _ layout: DiffLayout, _ colors: DiffColors, selected: Bool
  ) {
    self.document = document
    self.index = index
    canvas.content = .init(document: document, index: index, layout: layout, colors: colors)
    canvas.isPicked = selected
    canvas.update()
  }

  func pick(_ selected: Bool) {
    guard canvas.isPicked != selected else { return }
    canvas.isPicked = selected
    canvas.update()
  }

  func redraw() { canvas.setNeedsDisplay() }

  /// UIKit prepares cells ahead of time, and colors can arrive before they come on screen.
  func redrawIfPainted() {
    if !canvas.isPainted, document?.spans[index] != nil { canvas.setNeedsDisplay() }
  }
}

private final class DiffRowCanvas: UIView {
  struct Content {
    let document: DiffDocument
    let index: Int
    let layout: DiffLayout
    let colors: DiffColors
  }

  var content: Content?
  var onCopy: (() -> Void)?
  var isPicked = false
  private(set) var isPainted = false

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = true
    contentMode = .redraw
    isUserInteractionEnabled = false
    // It is text, though VoiceOver can copy it. Or Voice Control would number every line of the code.
    isAccessibilityElement = true
    accessibilityTraits = .staticText
    accessibilityRespondsToUserInteraction = false
  }

  required init?(coder: NSCoder) { nil }

  private var spoken: (lead: String, code: String)? {
    guard let content else { return nil }
    let document = content.document
    let index = content.index
    let row = document.rows[index]
    let text = document.string(index) as String
    guard row.kind.isCode else { return (text, "") }
    var first = index
    while document.rows[first].continues, first > 0 { first -= 1 }
    var lead = document.rows[first].number.map { "Line \($0)" } ?? "Line"
    if row.kind == .added { lead = "Added, " + lead.lowercased() }
    if row.kind == .deleted { lead = "Deleted, " + lead.lowercased() }
    if row.continues { lead += " continued" }
    let blank = text.allSatisfy(\.isWhitespace)
    return (lead + ", ", blank ? "blank" : text)
  }

  override var accessibilityLabel: String? {
    get { spoken.map { $0.lead + $0.code } }
    set {}
  }

  override var accessibilityAttributedLabel: NSAttributedString? {
    get {
      guard let spoken else { return nil }
      let label = NSMutableAttributedString(string: spoken.lead)
      label.append(
        NSAttributedString(string: spoken.code, attributes: [.accessibilitySpeechPunctuation: true]))
      return label
    }
    set {}
  }

  override var accessibilityCustomActions: [UIAccessibilityCustomAction]? {
    get {
      guard let content, content.document.rows[content.index].kind.isCode else { return nil }
      return [
        UIAccessibilityCustomAction(name: "Copy line") { [weak self] _ in
          self?.onCopy?()
          return true
        }
      ]
    }
    set {}
  }

  func update() {
    guard let content else { return }
    let kind = content.document.rows[content.index].kind
    backgroundColor = isPicked ? content.colors.selected : content.colors.fill(kind)
    setNeedsDisplay()
  }

  override func draw(_ rect: CGRect) {
    guard let content, let context = UIGraphicsGetCurrentContext() else { return }
    let document = content.document
    let layout = content.layout
    let colors = content.colors
    let metrics = layout.metrics
    let row = document.rows[content.index]
    let starts = layout.lineCount(document, content.index) == 1 ? [0] : layout.breaks(document, content.index)
    context.textMatrix = .identity

    guard row.kind.isCode else {
      let text = attributed(document.string(content.index), metrics.label, colors.muted)
      let top = (bounds.height - CGFloat(starts.count) * metrics.labelLine) / 2
      for (line, start) in starts.enumerated() {
        let end = line + 1 < starts.count ? starts[line + 1] : text.length
        draw(
          piece(text, start, end), at: layout.text,
          baseline: top + CGFloat(line) * metrics.labelLine + 1 + metrics.label.ascender, in: context)
      }
      return
    }

    let base = 1.5 + metrics.code.ascender
    if !row.continues {
      let ink = row.kind == .added ? colors.added : colors.deleted
      if row.kind != .context {
        let marker = attributed(row.kind == .added ? "+" : "\u{2212}", metrics.marker, ink)
        draw(CTLineCreateWithAttributedString(marker), at: layout.marker, baseline: base, in: context)
      }
      if !metrics.large, let number = row.number {
        let text = attributed(String(number) as NSString, metrics.number, colors.muted)
        let line = CTLineCreateWithAttributedString(text)
        let width = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
        draw(line, at: layout.numberEnd - width, baseline: base, in: context)
      }
    }

    let text = attributed(document.string(content.index), metrics.code, colors.primary)
    let spans = document.spans[content.index]
    isPainted = spans != nil
    for span in spans ?? [] where colors.syntax.indices.contains(span.kind) {
      text.addAttribute(Self.ink, value: colors.syntax[span.kind].cgColor, range: NSRange(span.range))
    }
    if let word = row.word {
      text.addAttribute(Self.ink, value: colors.primary.cgColor, range: NSRange(word))
    }
    let fill = row.kind == .added ? colors.addedWord : colors.deletedWord
    for (index, start) in starts.enumerated() {
      let end = index + 1 < starts.count ? starts[index + 1] : text.length
      let line = piece(text, start, end)
      let top = CGFloat(index) * metrics.line
      if let word = row.word?.clamped(to: start..<max(start, end)), !word.isEmpty {
        let from = CTLineGetOffsetForStringIndex(line, word.lowerBound - start, nil)
        let to = CTLineGetOffsetForStringIndex(line, word.upperBound - start, nil)
        let box = CGRect(
          x: layout.text + min(from, to) - 1, y: top + 1, width: abs(to - from) + 2,
          height: metrics.line - 2)
        fill.setFill()
        UIBezierPath(roundedRect: box, cornerRadius: 3).fill()
      }
      draw(line, at: layout.text, baseline: top + base, in: context)
    }
  }

  private static let ink = NSAttributedString.Key(kCTForegroundColorAttributeName as String)
  /// Code reads from left to right, whatever its strings say.
  private static let direction: NSParagraphStyle = {
    let style = NSMutableParagraphStyle()
    style.baseWritingDirection = .leftToRight
    return style
  }()

  private func attributed(_ text: NSString, _ font: UIFont, _ color: UIColor) -> NSMutableAttributedString {
    NSMutableAttributedString(
      string: text as String,
      attributes: [.font: font, Self.ink: color.cgColor, .paragraphStyle: Self.direction])
  }

  private func piece(_ text: NSAttributedString, _ start: Int, _ end: Int) -> CTLine {
    let whole = start == 0 && end == text.length
    return CTLineCreateWithAttributedString(
      whole ? text : text.attributedSubstring(from: NSRange(start..<end)))
  }

  private func draw(_ line: CTLine, at x: CGFloat, baseline: CGFloat, in context: CGContext) {
    context.saveGState()
    context.translateBy(x: x, y: baseline)
    context.scaleBy(x: 1, y: -1)
    context.textPosition = .zero
    CTLineDraw(line, context)
    context.restoreGState()
  }
}

/// Says why a file shows no diff, or not all of it.
final class DiffNoteCell: UITableViewCell {
  static let reuse = "note"

  var onAction: (() -> Void)?
  private let label = UILabel()
  private let button = UIButton(type: .system)
  private var metrics: DiffMetrics?

  override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
    super.init(style: style, reuseIdentifier: reuseIdentifier)
    backgroundConfiguration = .clear()
    label.numberOfLines = 0
    button.contentHorizontalAlignment = .leading
    button.addAction(UIAction { [weak self] _ in self?.onAction?() }, for: .touchUpInside)
    contentView.addSubview(label)
    contentView.addSubview(button)
  }

  required init?(coder: NSCoder) { nil }

  private static func frame(_ metrics: DiffMetrics) -> (x: CGFloat, width: CGFloat) {
    let x = metrics.left + 16
    return (x, max(80, metrics.width - x - metrics.right - 16))
  }

  private static func textHeight(_ text: String, _ metrics: DiffMetrics) -> CGFloat {
    let size = CGSize(width: frame(metrics).width, height: .greatestFiniteMagnitude)
    let box = (text as NSString).boundingRect(
      with: size, options: [.usesLineFragmentOrigin, .usesFontLeading],
      attributes: [.font: metrics.label], context: nil)
    return ceil(box.height)
  }

  private static func buttonHeight(_ metrics: DiffMetrics) -> CGFloat {
    max(44, ceil(metrics.label.lineHeight) + 16)
  }

  static func height(_ text: String, action: Bool, _ metrics: DiffMetrics) -> CGFloat {
    textHeight(text, metrics) + 14 + (action ? buttonHeight(metrics) : 14)
  }

  func show(_ text: String, action: String?, _ metrics: DiffMetrics, _ colors: DiffColors) {
    self.metrics = metrics
    contentView.backgroundColor = colors.canvas
    label.font = metrics.label
    label.textColor = colors.muted
    label.text = text
    button.isHidden = action == nil
    button.titleLabel?.font = metrics.label
    button.setTitle(action, for: .normal)
    button.tintColor = colors.accent
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    contentView.frame = bounds
    guard let metrics else { return }
    let (x, width) = Self.frame(metrics)
    let height = Self.textHeight(label.text ?? "", metrics)
    label.frame = CGRect(x: x, y: 14, width: width, height: height)
    let size = Self.buttonHeight(metrics)
    let fits = button.sizeThatFits(CGSize(width: width, height: size)).width
    button.frame = CGRect(x: x, y: label.frame.maxY, width: min(width, max(fits, 88)), height: size)
  }
}
