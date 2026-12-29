import ExpoModulesCore
import UIKit

/// The composer's text. It sizes itself to the text up to `maxHeight` and then scrolls.
///
/// The text here is always ahead of the app's copy, so every edit is counted and a value from the app
/// counts only once it has seen the latest edit. An echo of the text is never written back: that would
/// end dictation or an input method's composition and forget the undo history.
final class CrowbarComposerEditorView: ExpoView, UITextViewDelegate {
  let onEdit = EventDispatcher()
  let onEditorFocus = EventDispatcher()
  let onEditorBlur = EventDispatcher()
  let onEditorSubmit = EventDispatcher()
  let onNaturalHeight = EventDispatcher()

  private static let insets = UIEdgeInsets(top: 12, left: 8, bottom: 12, right: 8)
  private static let minHeight: CGFloat = 44

  private let textView = CrowbarComposerTextView()
  private let placeholderLabel = UILabel()
  private var edits = 0
  private var naturalHeight: CGFloat = 0
  private var height: CGFloat = 0

  var text = ""
  var editCount = 0
  var maxHeight: CGFloat = .infinity { didSet { if maxHeight != oldValue { setNeedsLayout() } } }
  var placeholder = "" { didSet { placeholderLabel.text = placeholder } }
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

  func focusEditor() { textView.becomeFirstResponder() }

  func blurEditor() { textView.resignFirstResponder() }

  func applyProps() {
    guard editCount >= edits else { return }
    // A view that was mounted again continues the count its predecessor reached.
    edits = editCount
    guard !(textView.text as NSString).isEqual(to: text) else { return }
    // Not an echo, so the app means it, such as an empty draft after sending.
    textView.unmarkText()
    textView.attributedText = NSAttributedString(string: text, attributes: attributes)
    textView.typingAttributes = attributes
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
    placeholderLabel.isHidden = textView.textStorage.length > 0
    fit()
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
    let natural = max(
      Self.minHeight,
      ceil(textView.sizeThatFits(CGSize(width: bounds.width, height: .infinity)).height))
    let next = min(natural, maxHeight)
    // Ahead of the layout that `setStyleSize` asks for, or the text would scroll up until it comes.
    textView.frame = CGRect(x: 0, y: 0, width: bounds.width, height: next)
    if natural <= next, textView.contentOffset != .zero { textView.contentOffset = .zero }
    if next != height {
      height = next
      setStyleSize(nil, height: NSNumber(value: Double(next)))
    }
    if natural != naturalHeight {
      naturalHeight = natural
      onNaturalHeight(["height": natural])
    }
  }

  func textViewDidChange(_ textView: UITextView) {
    edits += 1
    changed()
    onEdit(["text": textView.text ?? "", "count": edits])
  }

  func textViewDidBeginEditing(_ textView: UITextView) { onEditorFocus() }

  func textViewDidEndEditing(_ textView: UITextView) { onEditorBlur() }
}
