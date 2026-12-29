import ExpoModulesCore
import UIKit

/// The composer's text. It sizes itself to the text, from one line up to `heightLimit`, and then scrolls.
///
/// The text here is always ahead of the app's copy, so every edit is counted and a value from the app
/// counts only once it has seen the latest edit. An echo of the text is never written back: that would
/// end dictation or an input method's composition and forget the undo history.
final class CrowbarComposerEditorView: ExpoView, UITextViewDelegate {
  let onEdit = EventDispatcher()
  let onEditorFocus = EventDispatcher()
  let onEditorBlur = EventDispatcher()
  let onEditorSubmit = EventDispatcher()

  private static let insets = UIEdgeInsets(top: 12, left: 8, bottom: 12, right: 8)
  private static let minHeight: CGFloat = 44

  private let textView = CrowbarComposerTextView()
  private let placeholderLabel = UILabel()
  private var edits = 0
  private var height: CGFloat = 0

  var text = ""
  var editCount = 0
  /// Not `maxHeight`, which React Native would also apply to the view itself, even below one line.
  var heightLimit: CGFloat = .infinity { didSet { if heightLimit != oldValue { setNeedsLayout() } } }
  var placeholder = "" { didSet { showPlaceholder() } }
  var label = "" { didSet { textView.accessibilityLabel = label } }
  var placeholderColor: UIColor = .placeholderText {
    didSet { placeholderLabel.textColor = placeholderColor }
  }
  var caretColor: UIColor = .tintColor { didSet { textView.tintColor = caretColor } }
  var textColor: UIColor = .label { didSet { if textColor != oldValue { restyle() } } }
  var editable = true { didSet { textView.isEditable = editable } }
  var returnSubmits = false { didSet { textView.returnSubmits = returnSubmits } }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    textView.delegate = self
    textView.backgroundColor = .clear
    textView.textContainerInset = Self.insets
    textView.textContainer.lineFragmentPadding = 0
    textView.contentInsetAdjustmentBehavior = .never
    textView.onSubmit = { [weak self] in self?.onEditorSubmit() }
    // A nearby bar's scroll edge effect would draw over the text.
    for edge in [
      textView.topEdgeEffect, textView.leftEdgeEffect, textView.bottomEdgeEffect,
      textView.rightEdgeEffect,
    ] { edge.isHidden = true }
    addSubview(textView)
    placeholderLabel.numberOfLines = 1
    placeholderLabel.isAccessibilityElement = false
    addSubview(placeholderLabel)
    registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) {
      (view: CrowbarComposerEditorView, _: UITraitCollection) in view.restyle()
    }
    restyle()
  }

  /// How React Native takes focus from a text input, such as for a tap beside it.
  @objc(handleCommand:args:) func handleCommand(_ name: NSString, args: NSArray) {
    if name == "blur" { textView.resignFirstResponder() }
  }

  func applyProps() {
    guard editCount >= edits else { return }
    // A view that was mounted again continues the count its predecessor reached.
    edits = editCount
    guard !(textView.text as NSString).isEqual(to: text) else { return }
    // Not an echo, so the app means it, such as an empty draft after sending.
    textView.unmarkText()
    textView.attributedText = NSAttributedString(string: text, attributes: attributes)
    textView.typingAttributes = attributes
    // Until then UIKit measures the text without the empty line after a final line break.
    textView.layoutIfNeeded()
    changed()
  }

  private var attributes: [NSAttributedString.Key: Any] {
    let metrics = UIFontMetrics(forTextStyle: .body)
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing = metrics.scaledValue(for: 3, compatibleWith: traitCollection)
    return [
      .font: metrics.scaledFont(for: .systemFont(ofSize: 16), compatibleWith: traitCollection),
      .foregroundColor: textColor,
      .paragraphStyle: paragraph,
    ]
  }

  private func restyle() {
    let storage = textView.textStorage
    storage.addAttributes(attributes, range: NSRange(location: 0, length: storage.length))
    textView.typingAttributes = attributes
    placeholderLabel.font = attributes[.font] as? UIFont
    setNeedsLayout()
  }

  private func changed() {
    showPlaceholder()
    fit()
  }

  private func showPlaceholder() {
    let empty = textView.textStorage.length == 0
    placeholderLabel.text = placeholder
    placeholderLabel.isHidden = !empty
    textView.accessibilityHint = empty ? placeholder : nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    fit()
    let insets = Self.insets
    placeholderLabel.frame = CGRect(
      x: insets.left, y: insets.top, width: max(0, bounds.width - insets.left - insets.right),
      height: placeholderLabel.font.lineHeight)
  }

  private func fit() {
    guard bounds.width > 0 else { return }
    if textView.frame.width != bounds.width { textView.frame.size.width = bounds.width }
    let room = max(heightLimit, Self.minHeight, oneLine)
    let natural = max(Self.minHeight, textHeight(upTo: room))
    let next = min(natural, room)
    // Ahead of the layout that `setStyleSize` asks for, or the text would scroll up until it comes.
    textView.frame = CGRect(x: 0, y: 0, width: bounds.width, height: next)
    if natural <= next, textView.contentOffset != .zero { textView.contentOffset = .zero }
    if next != height {
      height = next
      setStyleSize(nil, height: NSNumber(value: Double(next)))
    }
  }

  private var oneLine: CGFloat {
    ceil(placeholderLabel.font.lineHeight + Self.insets.top + Self.insets.bottom)
  }

  /// Without an end when the line breaks alone need more than `room`, because measuring every
  /// paragraph of a long draft would take too long for each key.
  private func textHeight(upTo room: CGFloat) -> CGFloat {
    var breaks: CGFloat = 0
    for unit in textView.textStorage.string.utf16 where unit == 10 {
      breaks += 1
      if breaks * placeholderLabel.font.lineHeight > room { return .infinity }
    }
    return ceil(textView.sizeThatFits(CGSize(width: bounds.width, height: .infinity)).height)
  }

  func textViewDidChange(_ textView: UITextView) {
    edits += 1
    changed()
    onEdit(["text": textView.text ?? "", "count": edits])
  }

  func textViewDidBeginEditing(_ textView: UITextView) { onEditorFocus() }

  func textViewDidEndEditing(_ textView: UITextView) { onEditorBlur() }
}
