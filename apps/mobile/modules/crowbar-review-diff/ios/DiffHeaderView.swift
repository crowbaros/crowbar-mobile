import UIKit

struct DiffFile: Equatable {
  let key: String
  let name: String
  let folder: String
  let icon: String
  let kind: String
  let tone: String
  let document: String?
  /// The host kept only the start of this diff.
  let partial: Bool
  let added: Int?
  let deleted: Int?
  /// Stands in for the numbers.
  let counts: String?
  let note: String?
  let action: String?
  let folded: Bool

  init(_ record: DiffFileRecord) {
    key = record.key
    name = record.name
    folder = record.folder
    icon = record.icon
    kind = record.kind
    tone = record.tone
    document = record.document
    partial = record.partial
    added = record.added
    deleted = record.deleted
    counts = record.counts
    note = record.note
    action = record.action
    folded = record.folded
  }
}

/// A file's name, kind and counts. It stays at the top while its diff scrolls, and folds the diff away.
final class DiffHeaderView: UITableViewHeaderFooterView {
  static let reuse = "header"

  let control = DiffHeaderControl()

  override init(reuseIdentifier: String?) {
    super.init(reuseIdentifier: reuseIdentifier)
    backgroundConfiguration = .clear()
    contentView.addSubview(control)
  }

  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    contentView.frame = bounds
    control.frame = bounds
  }
}

final class DiffHeaderControl: UIControl {
  var onToggle: (() -> Void)?
  var onCopyPath: (() -> Void)?
  var onCopyDiff: (() -> Void)?

  private let chevron = UIImageView()
  private let icon = UIImageView()
  private let name = UILabel()
  private let folder = UILabel()
  private let counts = UILabel()
  private let top = UIView()
  private let bottom = UIView()
  private var colors = DiffColors()
  private var metrics: DiffMetrics?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = true
    name.numberOfLines = 2
    name.lineBreakMode = .byCharWrapping
    folder.lineBreakMode = .byTruncatingHead
    for view in [chevron, icon] { view.contentMode = .center }
    for view in [chevron, icon, name, folder, counts, top, bottom] {
      view.isUserInteractionEnabled = false
      addSubview(view)
    }
    addAction(UIAction { [weak self] _ in self?.onToggle?() }, for: .touchUpInside)
    isContextMenuInteractionEnabled = true
    isAccessibilityElement = true
    accessibilityTraits = [.header, .button]
  }

  required init?(coder: NSCoder) { nil }

  override var isHighlighted: Bool {
    didSet { backgroundColor = isHighlighted ? colors.pressed : colors.canvas }
  }

  func show(_ file: DiffFile, _ metrics: DiffMetrics, _ colors: DiffColors) {
    self.metrics = metrics
    self.colors = colors
    backgroundColor = isHighlighted ? colors.pressed : colors.canvas
    chevron.image = UIImage(
      systemName: file.folded ? "chevron.right" : "chevron.down",
      withConfiguration: UIImage.SymbolConfiguration(font: metrics.folder, scale: .small))
    chevron.tintColor = colors.muted
    icon.image = UIImage(
      systemName: file.icon,
      withConfiguration: UIImage.SymbolConfiguration(font: metrics.folder, scale: .medium)
        .applying(UIImage.SymbolConfiguration(weight: .semibold)))
    icon.tintColor = colors.ink(file.tone)
    name.font = metrics.name
    name.textColor = colors.primary
    name.text = file.name
    folder.font = metrics.folder
    folder.textColor = colors.muted
    folder.text = file.folder
    counts.attributedText = Self.counts(file, metrics, colors)
    top.backgroundColor = colors.border
    bottom.backgroundColor = colors.border

    let numbers = file.added.map { "\($0) added, \(file.deleted ?? 0) deleted" }
    accessibilityLabel = [file.name, file.kind, file.counts ?? numbers, file.folder]
      .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
    accessibilityValue = file.folded ? "Collapsed" : "Expanded"
    var actions = [
      UIAccessibilityCustomAction(name: "Copy path") { [weak self] _ in
        self?.onCopyPath?()
        return true
      }
    ]
    copyDiff = file.document == nil ? nil : file.partial ? "Copy partial diff" : "Copy diff"
    if let copyDiff {
      actions.append(
        UIAccessibilityCustomAction(name: copyDiff) { [weak self] _ in
          self?.onCopyDiff?()
          return true
        })
    }
    accessibilityCustomActions = actions
    setNeedsLayout()
  }

  /// What the action that copies the diff is called, if there is one.
  private var copyDiff: String?

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
      guard let self else { return nil }
      var actions = [
        UIAction(title: "Copy path", image: UIImage(systemName: "link")) { [weak self] _ in
          self?.onCopyPath?()
        }
      ]
      if let copyDiff {
        actions.append(
          UIAction(title: copyDiff, image: UIImage(systemName: "doc.on.doc")) { [weak self] _ in
            self?.onCopyDiff?()
          })
      }
      return UIMenu(children: actions)
    }
  }

  private static func counts(
    _ file: DiffFile, _ metrics: DiffMetrics, _ colors: DiffColors
  ) -> NSAttributedString {
    func part(_ text: String, _ color: UIColor) -> NSAttributedString {
      NSAttributedString(string: text, attributes: [.font: metrics.counts, .foregroundColor: color])
    }
    if let words = file.counts { return part(words, colors.muted) }
    let text = NSMutableAttributedString()
    if let added = file.added, added > 0 { text.append(part("+\(added)", colors.added)) }
    if let deleted = file.deleted, deleted > 0 {
      if text.length > 0 { text.append(part("\u{2009} ", colors.muted)) }
      text.append(part("\u{2212}\(deleted)", colors.deleted))
    }
    return text
  }

  private struct Frames {
    var chevron = CGRect.zero
    var icon = CGRect.zero
    var name = CGRect.zero
    var folder = CGRect.zero
    var counts = CGRect.zero
    var height: CGFloat = 0
  }

  /// The one place that decides sizes, for the table's height and for the layout.
  private static func frames(_ file: (name: String, folder: String), _ counts: NSAttributedString, _ metrics: DiffMetrics)
    -> Frames
  {
    var frames = Frames()
    let symbol = ceil(metrics.folder.lineHeight)
    let first = ceil(metrics.name.lineHeight)
    let left = metrics.left + 12
    let right = metrics.width - metrics.right - 16
    let size = counts.length > 0 ? counts.size() : .zero
    let countsWidth = ceil(size.width)
    let x = left + symbol + 6 + symbol + 8
    let width = max(60, (metrics.large || countsWidth == 0 ? right : right - countsWidth - 12) - x)
    let wrapping = NSMutableParagraphStyle()
    wrapping.lineBreakMode = .byCharWrapping
    let name = (file.name as NSString).boundingRect(
      with: CGSize(width: width, height: .greatestFiniteMagnitude),
      options: [.usesLineFragmentOrigin, .usesFontLeading],
      attributes: [.font: metrics.name, .paragraphStyle: wrapping], context: nil)
    let nameHeight = min(ceil(name.height), ceil(metrics.name.lineHeight * 2) + 1)
    let folderHeight = file.folder.isEmpty ? 0 : ceil(metrics.folder.lineHeight)
    let below = metrics.large && countsWidth > 0 ? ceil(size.height) + 2 : 0
    let content = nameHeight + folderHeight + below
    frames.height = max(48, content + 16)
    let top = (frames.height - content) / 2
    let middle = top + first / 2
    frames.chevron = CGRect(x: left, y: middle - symbol / 2, width: symbol, height: symbol)
    frames.icon = CGRect(x: left + symbol + 6, y: middle - symbol / 2, width: symbol, height: symbol)
    frames.name = CGRect(x: x, y: top, width: width, height: nameHeight)
    frames.folder = CGRect(x: x, y: top + nameHeight, width: width, height: folderHeight)
    frames.counts =
      metrics.large
      ? CGRect(x: x, y: top + nameHeight + folderHeight + 2, width: width, height: ceil(size.height))
      : CGRect(
        x: right - countsWidth, y: middle - size.height / 2, width: countsWidth, height: ceil(size.height))
    return frames
  }

  static func height(_ file: DiffFile, _ metrics: DiffMetrics) -> CGFloat {
    let counts = counts(file, metrics, DiffColors())
    return frames((file.name, file.folder), counts, metrics).height
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let metrics else { return }
    let frames = Self.frames(
      (name.text ?? "", folder.text ?? ""), counts.attributedText ?? NSAttributedString(), metrics)
    chevron.frame = frames.chevron
    icon.frame = frames.icon
    name.frame = frames.name
    folder.frame = frames.folder
    counts.frame = frames.counts
    let hairline = 1 / max(1, traitCollection.displayScale)
    top.frame = CGRect(x: 0, y: 0, width: bounds.width, height: hairline)
    bottom.frame = CGRect(x: 0, y: bounds.height - hairline, width: bounds.width, height: hairline)
  }
}
